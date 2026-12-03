import { z } from 'zod';

/**
 * Conditions a rule can declare (change add-approval-inbox D1). Each is a pure function of the
 * action's parameters and a small context — the model never takes part (0.2 #174).
 */
export const CONDITION_KINDS = ['always', 'external_recipient', 'table', 'amount_gt'] as const;
export type ConditionKind = (typeof CONDITION_KINDS)[number];

/** Largest threshold accepted (whole VNĐ, 0.2 #025). */
export const MAX_AMOUNT_VND = 1_000_000_000_000;

export const conditionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('always') }),
  z.strictObject({ kind: z.literal('external_recipient') }),
  z.strictObject({ kind: z.literal('table'), table: z.string().trim().min(1).max(100) }),
  z.strictObject({
    kind: z.literal('amount_gt'),
    gtVnd: z.number().int().min(0).max(MAX_AMOUNT_VND),
  }),
]);
export type Condition = z.infer<typeof conditionSchema>;

/** What an action exposes to conditions, extracted from its parameters by the action itself. */
export interface ActionFacts {
  readonly recipients?: readonly string[];
  readonly table?: string;
  readonly amountVnd?: number | null;
}

export interface ConditionContext {
  /** Emails of the company's **active** members, lower-case (0.2 #184). */
  readonly activeMemberEmails: ReadonlySet<string>;
}

/** Whether `condition` holds for an action with `facts`. */
export function conditionMatches(
  condition: Condition,
  facts: ActionFacts,
  ctx: ConditionContext,
): boolean {
  switch (condition.kind) {
    case 'always':
      return true;
    case 'external_recipient':
      // A locked member's address counts as outside: safer (design Risks).
      return (facts.recipients ?? []).some(
        (address) => !ctx.activeMemberEmails.has(address.trim().toLowerCase()),
      );
    case 'table':
      return (
        facts.table !== undefined &&
        facts.table.trim().toLowerCase() === condition.table.trim().toLowerCase()
      );
    case 'amount_gt':
      // Strictly greater: equal to the threshold does not match.
      return (
        typeof facts.amountVnd === 'number' &&
        Number.isInteger(facts.amountVnd) &&
        facts.amountVnd > condition.gtVnd
      );
  }
}
