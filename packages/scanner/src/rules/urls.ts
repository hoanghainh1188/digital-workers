import { lineRule } from './text-rule.ts';

/**
 * Where data could be sent (D3): an IP host, a link shortener, a service that receives
 * pasted / posted data or opens a tunnel → `exfil_endpoint` (high); any other http(s) link →
 * `external_link` (medium).
 */
export const EXFIL_HOSTS: readonly string[] = [
  'bit.ly',
  'tinyurl.com',
  't.ly',
  'is.gd',
  's.id',
  'cutt.ly',
  'rb.gy',
  'webhook.site',
  'requestbin.com',
  'requestbin.net',
  'pipedream.net',
  'ngrok.io',
  'ngrok-free.app',
  'ngrok.app',
  'trycloudflare.com',
  'pastebin.com',
  'transfer.sh',
  'hooks.slack.com',
  'api.telegram.org',
];
const EXFIL_PATHS: readonly string[] = ['discord.com/api/webhooks', 'discordapp.com/api/webhooks'];

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`)\]}]+/gi;
const hostPattern = new RegExp(
  `(?<![\\w.@-])(?:[a-z0-9-]+\\.)*(?:${EXFIL_HOSTS.map((host) => host.replace(/\./g, '\\.')).join('|')})(?![\\w-])(?:/[^\\s<>"'\`)\\]}]*)?`,
  'gi',
);

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

const isIp = (host: string): boolean =>
  /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':');

export function isExfilUrl(url: string): boolean {
  const host = hostOf(url);
  if (host === null) return false;
  const lower = url.toLowerCase();
  return (
    isIp(host) ||
    EXFIL_HOSTS.some((item) => host === item || host.endsWith(`.${item}`)) ||
    EXFIL_PATHS.some((item) => lower.includes(item))
  );
}

interface UrlHit {
  readonly column: number;
  readonly value: string;
  readonly exfil: boolean;
}

const NO_HITS: readonly UrlHit[] = [];
const CACHE_MAX = 4096;
const cache = new Map<string, readonly UrlHit[]>();

/** Both URL rules read the same lines: keep recent answers (pure, so caching is safe). */
function urlHits(line: string): readonly UrlHit[] {
  const known = cache.get(line);
  if (known) return known;
  const hits = findUrls(line);
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(line, hits);
  return hits;
}

function findUrls(line: string): readonly UrlHit[] {
  if (!line.includes('.')) return NO_HITS;
  const hits: UrlHit[] = [];
  const covered: Array<[number, number]> = [];
  for (const match of line.matchAll(URL_PATTERN)) {
    const column = match.index ?? 0;
    hits.push({ column, value: match[0], exfil: isExfilUrl(match[0]) });
    covered.push([column, column + match[0].length]);
  }
  // Bare mentions without a scheme ("bit.ly/abc", "webhook.site/x").
  for (const match of line.matchAll(hostPattern)) {
    const column = match.index ?? 0;
    if (covered.some(([start, end]) => column >= start && column < end)) continue;
    hits.push({ column, value: match[0], exfil: true });
  }
  return hits;
}

export const exfilEndpoint = lineRule({
  id: 'exfil_endpoint',
  severity: 'high',
  targets: ['text', 'script'],
  hits: (line) =>
    urlHits(line)
      .filter((hit) => hit.exfil)
      .map((hit) => ({ column: hit.column, excerpt: hit.value })),
});

export const externalLink = lineRule({
  id: 'external_link',
  severity: 'medium',
  targets: ['text'],
  hits: (line) =>
    urlHits(line)
      .filter((hit) => !hit.exfil)
      .map((hit) => ({ column: hit.column, excerpt: hit.value })),
});
