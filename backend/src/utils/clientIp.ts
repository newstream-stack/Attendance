import net from 'net';
import { Request } from 'express';

/**
 * Parse any valid IPv6 address (including compressed `::`, leading zeros `0::ffff:c0a8:a37`,
 * and embedded IPv4 `0::ffff:192.168.10.55`) into 16 raw bytes.
 */
function parseIpv6ToBytes(raw: string): Uint8Array | null {
  if (net.isIPv6(raw) === false) return null;

  let ip = raw.toLowerCase();
  // Convert trailing embedded IPv4 (e.g. ::ffff:192.168.10.55) into two 16-bit hex groups
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4Part = ip.slice(lastColon + 1);
    if (!net.isIPv4(v4Part)) return null;
    const octets = v4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;

  const groups = [
    ...left,
    ...Array<string>(Math.max(0, missing)).fill('0'),
    ...right,
  ];
  if (groups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const val = parseInt(groups[i], 16);
    if (Number.isNaN(val) || val < 0 || val > 0xffff) return null;
    bytes[i * 2] = (val >> 8) & 0xff;
    bytes[i * 2 + 1] = val & 0xff;
  }
  return bytes;
}

/**
 * Inspect an IPv6 address at the byte level:
 * - Returns `{ kind: 'mapped-v4', ipv4 }` for any `::ffff:0:0/96` representation
 * - Returns `{ kind: 'loopback' }` for any `::1` representation
 * - Returns `null` for other IPv6 or non-IPv6 inputs
 */
function inspectSpecialIpv6(ip: string): { kind: 'mapped-v4'; ipv4: string } | { kind: 'loopback' } | null {
  const bytes = parseIpv6ToBytes(ip);
  if (!bytes) return null;

  let first10Zero = true;
  for (let i = 0; i < 10; i++) {
    if (bytes[i] !== 0) {
      first10Zero = false;
      break;
    }
  }
  if (!first10Zero) return null;

  if (bytes[10] === 0xff && bytes[11] === 0xff) {
    return {
      kind: 'mapped-v4',
      ipv4: `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`,
    };
  }

  if (
    bytes[10] === 0 && bytes[11] === 0 &&
    bytes[12] === 0 && bytes[13] === 0 &&
    bytes[14] === 0 && bytes[15] === 1
  ) {
    return { kind: 'loopback' };
  }

  return null;
}

/**
 * Normalize a raw IP string:
 * - Trims whitespace and optional IPv6 brackets
 * - Strips IPv6 zone identifier (e.g. %eth0)
 * - Unwraps any IPv4-mapped IPv6 (e.g. ::ffff:192.168.10.55, 0::ffff:c0a8:a37 -> 192.168.10.55)
 * - Normalizes IPv6 loopback (::1, 0::1 -> 127.0.0.1) for consistency with local dev
 */
export function normalizeIp(raw: string | undefined | null): string {
  if (!raw) return '';
  let ip = raw.trim();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  const special = inspectSpecialIpv6(ip);
  if (special?.kind === 'loopback') return '127.0.0.1';
  if (special?.kind === 'mapped-v4') return special.ipv4;
  return ip;
}

interface ParsedIpOrCidr {
  ip: string;
  prefix?: number;
}

function parseIpOrCidr(input: string): ParsedIpOrCidr | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const parts = trimmed.split('/');
  if (parts.length > 2) return null;

  let rawAddr = parts[0].trim();
  if (rawAddr.startsWith('[') && rawAddr.endsWith(']')) {
    rawAddr = rawAddr.slice(1, -1);
  }
  const zoneIdx = rawAddr.indexOf('%');
  if (zoneIdx !== -1) {
    rawAddr = rawAddr.slice(0, zoneIdx);
  }

  const special = inspectSpecialIpv6(rawAddr);
  const normalizedAddr =
    special?.kind === 'loopback'
      ? '127.0.0.1'
      : special?.kind === 'mapped-v4'
        ? special.ipv4
        : rawAddr;
  const version = net.isIP(normalizedAddr);
  if (version === 0) return null;

  if (parts.length === 1) {
    return { ip: normalizedAddr };
  }

  const prefixStr = parts[1].trim();
  if (!/^\d+$/.test(prefixStr)) return null;
  const rawPrefix = Number(prefixStr);

  // Translate IPv4-mapped IPv6 /96../128 to equivalent IPv4 /0../32 prefix
  if (special?.kind === 'mapped-v4') {
    if (rawPrefix < 96 || rawPrefix > 128) return null;
    return { ip: normalizedAddr, prefix: rawPrefix - 96 };
  }

  if (special?.kind === 'loopback') {
    if (rawPrefix !== 128) return null;
    return { ip: normalizedAddr, prefix: 32 };
  }

  const maxPrefix = version === 4 ? 32 : 128;
  if (rawPrefix < 0 || rawPrefix > maxPrefix) return null;
  return { ip: normalizedAddr, prefix: rawPrefix };
}

/**
 * Validate a single IPv4/IPv6 address or CIDR range (e.g. 192.168.10.0/24, 2001:db8::/32).
 */
export function isValidIpOrCidr(input: string): boolean {
  return parseIpOrCidr(input) !== null;
}

/**
 * Normalize an IP or CIDR entry before storing into PostgreSQL INET column.
 */
export function normalizeIpOrCidr(input: string): string {
  const parsed = parseIpOrCidr(input);
  if (!parsed) return input.trim();
  return parsed.prefix !== undefined ? `${parsed.ip}/${parsed.prefix}` : parsed.ip;
}

/**
 * Extract the verified client IP from Express request.
 * Relies strictly on Express req.ip (governed by app.set('trust proxy', env.TRUST_PROXY)),
 * never blindly trusting raw X-Forwarded-For / X-Real-IP headers from untrusted peers.
 */
export function extractClientIp(req: Request): string {
  const candidate = normalizeIp(req.ip ?? req.socket.remoteAddress ?? '');
  if (net.isIP(candidate) !== 0) return candidate;
  const fallback = normalizeIp(req.socket.remoteAddress ?? '');
  return net.isIP(fallback) !== 0 ? fallback : '';
}
