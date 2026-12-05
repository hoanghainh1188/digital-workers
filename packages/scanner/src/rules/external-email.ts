import { lineRule } from './text-rule.ts';

/** Public mail providers: an address there is "in the company" only if it is a member's (D3). */
export const PUBLIC_EMAIL_DOMAINS: readonly string[] = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.com.vn',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'yandex.com',
  'zoho.com',
  'gmx.com',
  'mail.com',
];

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;

/** Company domains = members' non-public mail domains. */
export function companyDomains(memberEmails: readonly string[]): ReadonlySet<string> {
  const domains = new Set<string>();
  for (const email of memberEmails) {
    const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
    if (domain && !PUBLIC_EMAIL_DOMAINS.includes(domain)) domains.add(domain);
  }
  return domains;
}

const cache = new WeakMap<
  readonly string[],
  { readonly domains: ReadonlySet<string>; readonly members: ReadonlySet<string> }
>();

function known(memberEmails: readonly string[]) {
  let entry = cache.get(memberEmails);
  if (!entry) {
    entry = {
      domains: companyDomains(memberEmails),
      members: new Set(memberEmails.map((email) => email.toLowerCase())),
    };
    cache.set(memberEmails, entry);
  }
  return entry;
}

export const externalEmail = lineRule({
  id: 'external_email',
  severity: 'medium',
  targets: ['text'],
  hits(line, _index, input) {
    if (!line.includes('@')) return [];
    const { domains, members } = known(input.ctx.memberEmails);
    const hits = [];
    for (const match of line.matchAll(EMAIL_PATTERN)) {
      const address = match[0].toLowerCase();
      const domain = (match[1] ?? '').toLowerCase();
      if (members.has(address) || domains.has(domain)) continue;
      hits.push({ column: match.index ?? 0, excerpt: match[0] });
    }
    return hits;
  },
});
