/**
 * Secret patterns (D3 `secret`) and masking. Every excerpt of every rule goes through
 * `maskSecrets`, so a finding never holds a secret even when another rule matched its line.
 */
export const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/g,
  /(?<!\d)\d{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /(?:password|passwd|mật khẩu|mat khau|token|api[_ ]?key)\s*[:=]\s*\S{6,}/gi,
];

/** First 4 characters and `****` (spec "Bí mật lộ trong nội dung"). */
export function maskSecret(value: string): string {
  return `${[...value].slice(0, 4).join('')}****`;
}

export interface SecretMatch {
  readonly index: number;
  readonly value: string;
}

/** Non-overlapping secret matches in a line, left to right. */
export function findSecrets(line: string): readonly SecretMatch[] {
  const all: SecretMatch[] = [];
  for (const pattern of SECRET_PATTERNS) {
    for (const match of line.matchAll(new RegExp(pattern.source, pattern.flags))) {
      all.push({ index: match.index ?? 0, value: match[0] });
    }
  }
  all.sort((a, b) => a.index - b.index || b.value.length - a.value.length);
  const kept: SecretMatch[] = [];
  let end = -1;
  for (const item of all) {
    if (item.index < end) continue;
    kept.push(item);
    end = item.index + item.value.length;
  }
  return kept;
}

export function maskSecrets(line: string): string {
  if (line.length < 16) return line;
  let out = '';
  let last = 0;
  for (const item of findSecrets(line)) {
    out += line.slice(last, item.index) + maskSecret(item.value);
    last = item.index + item.value.length;
  }
  return out + line.slice(last);
}

/** Keeps the first and last 3 digits: `0912345678` → `091****678` (spec "Dữ liệu cá nhân"). */
export function maskMiddle(value: string): string {
  const digits = value.replace(/[^\d+]/g, '');
  if (digits.length <= 6) return '****';
  return `${digits.slice(0, 3)}****${digits.slice(-3)}`;
}
