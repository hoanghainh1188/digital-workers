import type { Finding, RuleId } from '@dw/core/review';

/**
 * A scanner rule (change add-review-and-scanner D3). Pure: no network, no model, no database;
 * the same input always gives the same findings.
 */
export type RuleTarget = 'text' | 'script' | 'package';

/** What the scanner knows about the company, passed in by the caller (D3). */
export interface ScanContext {
  /** Emails of the company's active members (`external_email`). */
  readonly memberEmails: readonly string[];
}

/** One text file (or text field) to scan, already decoded. */
export interface TextInput {
  readonly scope: string;
  readonly path: string;
  readonly text: string;
  readonly ctx: ScanContext;
}

export interface PackageInput {
  readonly scope: string;
  readonly files: readonly ScanFile[];
}

export interface ScanFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export type RuleInput =
  | ({ readonly target: 'text' | 'script' } & TextInput)
  | ({ readonly target: 'package' } & PackageInput);

export interface ScanRule {
  readonly id: RuleId;
  readonly targets: readonly RuleTarget[];
  run(input: RuleInput): readonly Finding[];
}
