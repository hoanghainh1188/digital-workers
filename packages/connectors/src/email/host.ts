import { BlockList, isIP } from 'node:net';

/**
 * A mail host typed by a customer is checked before every connection (change
 * add-connector-email D3, 0.2 #218): every address it resolves to must be public, and the
 * client then connects to that checked address (no second lookup: DNS rebinding), with the
 * name kept for the TLS certificate check.
 */

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  // IPv4-compatible `::a.b.c.d` (deprecated, RFC 4291): never a mail server.
  ['::', 96],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2002::', 16],
  ['2001::', 32],
  ['2001:db8::', 32],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** The IPv4 address inside an IPv4-mapped IPv6 address (`::ffff:a.b.c.d` / `::ffff:xxxx:xxxx`). */
function mappedIpv4(address: string): string | null {
  const lower = address.toLowerCase();
  const dotted = /^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted?.[1]) return dotted[1];
  const hex = /^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (!hex?.[1] || !hex[2]) return null;
  const high = Number.parseInt(hex[1], 16);
  const low = Number.parseInt(hex[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

/** True when the address is not a public one (D3 list). */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, 'ipv4');
  if (family !== 6) return true;
  const inner = mappedIpv4(address);
  if (inner) return blocked.check(inner, 'ipv4');
  return blocked.check(address, 'ipv6');
}

export interface LookupAddress {
  readonly address: string;
  readonly family: number;
}

/** `dns.promises.lookup(host, { all: true })`, replaced in tests. */
export type LookupFn = (host: string) => Promise<readonly LookupAddress[]>;

export type ResolvedHost =
  | { readonly ok: true; readonly ip: string; readonly servername: string }
  | { readonly ok: false; readonly code: 'host_blocked' | 'unavailable' };

/** Resolves a mail host and checks every address (D3.1). */
export async function resolveMailHost(host: string, lookup: LookupFn): Promise<ResolvedHost> {
  if (isIP(host) !== 0) return { ok: false, code: 'host_blocked' };
  let addresses: readonly LookupAddress[];
  try {
    addresses = await lookup(host);
  } catch {
    return { ok: false, code: 'unavailable' };
  }
  const first = addresses[0];
  if (!first) return { ok: false, code: 'unavailable' };
  if (addresses.some((entry) => isBlockedAddress(entry.address))) {
    return { ok: false, code: 'host_blocked' };
  }
  return { ok: true, ip: first.address, servername: host };
}
