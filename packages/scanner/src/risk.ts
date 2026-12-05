import type { GrantLevel } from '@dw/core/approvals';
import { type Finding, maxRisk } from '@dw/core/review';
import type { RiskLevel } from '@dw/core/skills';
import { normalizeText } from './normalize.ts';

/** Word rules kept from #056 (D5): writing words → high, reading words → medium. */
export const WRITE_WORDS = [
  'gửi cho khách',
  'gửi email',
  'gửi mail',
  'gửi tin',
  'ghi vào',
  'cập nhật sheet',
  'cập nhật bảng',
  'xoá',
  'xóa',
  'chuyển khoản',
  'thanh toán cho',
  'đăng lên',
] as const;

export const READ_WORDS = [
  'google sheets',
  'bảng tính',
  'email',
  'đọc file',
  'tồn kho',
  'bảng giá',
  'tra bảng',
  'tra cứu',
  'số liệu',
] as const;

export function wordRisk(text: string): RiskLevel {
  const form = normalizeText(text).normalize('NFC');
  if (WRITE_WORDS.some((word) => form.includes(word))) return 'high';
  if (READ_WORDS.some((word) => form.includes(word))) return 'medium';
  return 'low';
}

export interface RiskInput {
  readonly findings: readonly Finding[];
  /** Grant levels in scope: held, or the level asked for. */
  readonly grantLevels?: readonly GrantLevel[];
  readonly hasScripts?: boolean;
  /** Skill bodies in scope (word rules). */
  readonly skillTexts?: readonly string[];
  /** `final_risk` of effective skill versions in scope. */
  readonly skillRisks?: readonly RiskLevel[];
}

/** The system risk of a review: the highest of every source in D5 (0.2 #231). */
export function computeRisk(input: RiskInput): RiskLevel {
  const fromFindings = input.findings.map((item) =>
    item.severity === 'high' ? 'high' : item.severity === 'medium' ? 'medium' : 'low',
  ) as RiskLevel[];
  const fromGrants = (input.grantLevels ?? []).map(
    (level): RiskLevel => (level === 'write' ? 'high' : 'medium'),
  );
  return maxRisk(
    ...fromFindings,
    ...fromGrants,
    input.hasScripts ? 'high' : null,
    ...(input.skillTexts ?? []).map(wordRisk),
    ...(input.skillRisks ?? []),
  );
}
