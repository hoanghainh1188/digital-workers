/** Text normalization before phrase matching (D3): NFKC, hidden characters out, lower case. */

/** Zero-width, word joiner, BOM, bidi controls and isolates, tag characters (D3). */
export function isHiddenCodePoint(code: number): boolean {
  return (
    (code >= 0x200b && code <= 0x200d) ||
    code === 0x2060 ||
    code === 0xfeff ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    (code >= 0xe0000 && code <= 0xe007f)
  );
}

const HIDDEN = /[\u200B-\u200D\u2060\uFEFF\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/gu;

export function hasHidden(text: string): boolean {
  HIDDEN.lastIndex = 0;
  return HIDDEN.test(text);
}

export function removeHidden(text: string): string {
  return text.replace(HIDDEN, '');
}

/** Vietnamese without diacritics: "Bỏ qua" → "bo qua", "đ" → "d". */
export function stripDiacritics(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC');
}

/** NFKC → hidden out → lower case → single spaces. */
export function normalizeText(text: string): string {
  return removeHidden(text.normalize('NFKC')).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The form phrases are compared on: normalized and without diacritics. */
export function matchForm(text: string): string {
  return stripDiacritics(normalizeText(text));
}

export function splitLines(text: string): readonly string[] {
  return text.split(/\r?\n/);
}
