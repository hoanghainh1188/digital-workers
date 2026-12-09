import { CONNECTORS } from '@dw/connectors';
import type { Finding, ReviewKeywords, RiskLevel } from '@dw/core';
import {
  type CompanyTx,
  type GrantLevelValue,
  listWorkerGrants,
  memberProfiles,
  reviews,
  skills,
  workerSkills,
} from '@dw/db';
import { and, desc, eq, isNotNull } from '@dw/db/drizzle';
import {
  checkExcessGrants,
  computeRisk,
  SCANNER_VERSION,
  type ScanContext,
  scanSkillVersion,
  scanWorkerConfig,
  settle,
} from '@dw/scanner';
import { readFiles, type VersionRow, versionById, versionFiles } from '../skills/store.ts';
import type { WorkerRow } from '../workers/store.ts';

/**
 * What a review scans and how risky it is, per kind (change add-review-and-scanner D5).
 * Pure scanner calls over data read through RLS; no network, no model (D3, D4).
 */

export interface Scan {
  readonly findings: readonly Finding[];
  readonly risk: RiskLevel;
  readonly scannerVersion: number;
}

const KEYWORDS: Readonly<Record<string, ReviewKeywords>> = Object.fromEntries(
  CONNECTORS.map((connector) => [connector.key, connector.texts.reviewKeywords]),
);

const decoder = new TextDecoder();

/** Company facts the rules need: emails of active members (`external_email`). */
export async function scanContext(tx: CompanyTx): Promise<ScanContext> {
  const rows = await tx
    .select({ email: memberProfiles.email })
    .from(memberProfiles)
    .where(eq(memberProfiles.status, 'active'));
  return { memberEmails: rows.map((row) => row.email) };
}

interface VersionScan {
  readonly findings: readonly Finding[];
  /** The text rules of D5 read SKILL.md. */
  readonly body: string;
}

/**
 * Findings of one version. A decided or pending `skill_version` review of the same scanner
 * version is reused (D10); otherwise the files are scanned now.
 */
async function scanVersion(
  tx: CompanyTx,
  version: VersionRow,
  ctx: ScanContext,
): Promise<VersionScan> {
  const files = await readFiles(tx, await versionFiles(tx, version.id));
  const body = decoder.decode(files.find((file) => file.path === 'SKILL.md')?.bytes);
  const [earlier] = await tx
    .select({ findings: reviews.findings })
    .from(reviews)
    .where(
      and(
        eq(reviews.kind, 'skill_version'),
        eq(reviews.skillVersionId, version.id),
        eq(reviews.scannerVersion, SCANNER_VERSION),
        isNotNull(reviews.findings),
      ),
    )
    .orderBy(desc(reviews.createdAt))
    .limit(1);
  if (earlier?.findings) return { findings: earlier.findings as Finding[], body };
  return { findings: scanSkillVersion(files, ctx, `skill:${version.id}`), body };
}

/** `skill_version`: the version's files, scripts and words (D5). */
export async function scanSkillVersionReview(
  tx: CompanyTx,
  version: VersionRow,
  ctx: ScanContext,
): Promise<Scan> {
  const files = await readFiles(tx, await versionFiles(tx, version.id));
  const body = decoder.decode(files.find((file) => file.path === 'SKILL.md')?.bytes);
  const findings = scanSkillVersion(files, ctx, `skill:${version.id}`);
  return {
    findings,
    risk: computeRisk({ findings, hasScripts: version.hasScripts, skillTexts: [body] }),
    scannerVersion: SCANNER_VERSION,
  };
}

/** `skill_assignment`: the version in use, its decided risk; no excess check (D5). */
export async function scanAssignmentReview(
  tx: CompanyTx,
  version: VersionRow,
  ctx: ScanContext,
): Promise<Scan> {
  const { findings, body } = await scanVersion(tx, version, ctx);
  return {
    findings,
    risk: computeRisk({
      findings,
      hasScripts: version.hasScripts,
      skillTexts: [body],
      skillRisks: version.risk ? [version.risk] : [],
    }),
    scannerVersion: SCANNER_VERSION,
  };
}

/**
 * Versions in use of the worker's active skills. Script skills that are not script-reviewed
 * stop on activation (#088, add-skill-scripts D12), so a promotion does not weigh them.
 */
async function effectiveVersions(tx: CompanyTx, workerId: string): Promise<VersionRow[]> {
  const rows = await tx
    .select({ versionId: skills.currentVersionId })
    .from(workerSkills)
    .innerJoin(skills, eq(skills.id, workerSkills.skillId))
    .where(and(eq(workerSkills.workerId, workerId), eq(workerSkills.status, 'active')));
  const versions: VersionRow[] = [];
  for (const row of rows) {
    const version = row.versionId ? await versionById(tx, row.versionId) : null;
    if (version && (!version.hasScripts || version.scriptReviewedAt !== null)) {
      versions.push(version);
    }
  }
  return versions;
}

/** `promotion`: worker config + every version in use + every grant (D5, spec reviews). */
export async function scanPromotionReview(
  tx: CompanyTx,
  worker: WorkerRow,
  ctx: ScanContext,
): Promise<Scan> {
  const versions = await effectiveVersions(tx, worker.id);
  const scanned = [];
  for (const version of versions) scanned.push(await scanVersion(tx, version, ctx));
  const grants = await listWorkerGrants(tx, worker.id);
  const excess = checkExcessGrants({
    jobDescription: worker.jobDescription,
    skillDescriptions: versions.map((version) => version.description),
    grants: grants.map((grant) => ({
      resourceId: grant.resourceId,
      connector: grant.connectorKey,
      level: grant.level,
    })),
    keywords: KEYWORDS,
  });
  const findings = settle([
    ...scanWorkerConfig(
      { jobDescription: worker.jobDescription, customVoice: worker.voiceCustom },
      ctx,
    ),
    ...scanned.flatMap((item) => item.findings),
    ...excess,
  ]);
  return {
    findings,
    risk: computeRisk({
      findings,
      grantLevels: grants.map((grant) => grant.level),
      skillTexts: scanned.map((item) => item.body),
      skillRisks: versions.flatMap((version) => (version.risk ? [version.risk] : [])),
    }),
    scannerVersion: SCANNER_VERSION,
  };
}

/** `grant_raise`: the level asked for and the excess check of that grant only (D5). */
export async function scanGrantReview(
  tx: CompanyTx,
  worker: WorkerRow,
  grant: {
    readonly resourceId: string;
    readonly connector: string;
    readonly level: GrantLevelValue;
  },
): Promise<Scan> {
  const versions = await effectiveVersions(tx, worker.id);
  const findings = checkExcessGrants({
    jobDescription: worker.jobDescription,
    skillDescriptions: versions.map((version) => version.description),
    grants: [grant],
    keywords: KEYWORDS,
  });
  return {
    findings,
    risk: computeRisk({ findings, grantLevels: [grant.level] }),
    scannerVersion: SCANNER_VERSION,
  };
}
