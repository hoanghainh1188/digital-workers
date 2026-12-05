/**
 * HTML mail as plain text for the model (change add-connector-email D6): scripts, styles,
 * head, comments and images go; block tags become line breaks; links keep their address as
 * "text (url)". Only readable text is needed, not a faithful layout.
 */

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  copy: '©',
  reg: '®',
};

/** Decodes `&amp;`, `&#39;`, `&#x1EA1;`… Unknown names stay as they are. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED[body.toLowerCase()] ?? match;
  });
}

const BLOCK = /<\/?(?:br|p|div|li|tr|h[1-6]|table|ul|ol|blockquote|section|article|hr)\b[^>]*>/gi;

export function htmlToText(html: string): string {
  let text = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(
      /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi,
      (_m, _q, href, inner) => {
        const label = String(inner)
          .replace(/<[^>]*>/g, '')
          .trim();
        const url = String(href).trim();
        if (!label || label === url || /^(mailto:|#|javascript:)/i.test(url)) return label || '';
        return `${label} (${url})`;
      },
    )
    .replace(/<td\b[^>]*>/gi, ' ')
    .replace(BLOCK, '\n')
    .replace(/<[^>]*>/g, '');
  text = decodeEntities(text);
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
