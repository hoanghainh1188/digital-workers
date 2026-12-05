import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * An email "resource" is a filter (change add-connector-email D4, 0.2 #219): one IMAP folder
 * and an optional list of senders. It limits what a worker sees; it is not a defence against
 * forged `From` — the grant level and approvals are.
 */

export const MAX_FILTER_SENDERS = 50;

const sender = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^([^\s@<>"(),;:]+)?@[a-z0-9.-]+\.[a-z]{2,}$/);

export const emailFilter = z.strictObject({
  folder: z.string().min(1).max(500),
  senders: z.array(sender).max(MAX_FILTER_SENDERS),
});

export type EmailFilter = z.infer<typeof emailFilter>;

/** Senders sorted, without duplicates: the same filter always gives the same value. */
export function normalizeFilter(filter: EmailFilter): EmailFilter {
  return {
    folder: filter.folder,
    senders: [...new Set(filter.senders.map((entry) => entry.toLowerCase()))].sort(),
  };
}

/** Key against duplicate filters of one connection: sha256 of the normalized JSON. */
export function filterExternalId(filter: EmailFilter): string {
  const normal = normalizeFilter(filter);
  return createHash('sha256')
    .update(JSON.stringify({ folder: normal.folder, senders: normal.senders }))
    .digest('hex');
}

/**
 * Whether a `From` address passes the filter: `a@b.vn` matches that address exactly,
 * `@b.vn` that exact domain (not `x.b.vn`, not `b.vn.evil.com`). No senders = everyone.
 * Only the first `From` address is checked; `From` can be forged anyway, which the filter
 * screen says (accepted in design D4).
 */
export function senderMatches(filter: EmailFilter, from: string | null): boolean {
  if (filter.senders.length === 0) return true;
  if (!from) return false;
  const address = from.trim().toLowerCase();
  const at = address.lastIndexOf('@');
  if (at <= 0) return false;
  const domain = address.slice(at + 1);
  return filter.senders.some((entry) =>
    entry.startsWith('@') ? entry.slice(1) === domain : entry === address,
  );
}

/** The stored config of a resource, checked again (never trusted as is). */
export function filterOf(config: unknown): EmailFilter | null {
  const parsed = emailFilter.safeParse(config);
  return parsed.success ? normalizeFilter(parsed.data) : null;
}
