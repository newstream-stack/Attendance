import net from 'net';
import { Request } from 'express';

/**
 * Extract an IPv4 address from an IPv4-mapped IPv6 string (both dotted-quad
 * `::ffff:192.168.10.55` and hex `::ffff:c0a8:0a37` / expanded forms).
 */
function unwrapMappedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice(7);
    if (net.isIPv4(tail)) return tail;
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  const expandedDotted = /^(?:0{1,4}:){5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (expandedDotted && net.isIPv4(expandedDotted[1])) {
    return expandedDotted[1];
  }
  const expandedHex = /^(?:0{1,4}:){5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (expandedHex) {
    const hi = parseInt(expandedHex[1], 16);
    const lo = parseInt(expandedHex[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

/**
 * Normalize a raw IP string:
 * - Trims whitespace and optional IPv6 brackets
 * - Strips IPv6 zone identifier (e.g. %eth0)
 * - Unwraps IPv4-mapped IPv6 (e.g. ::ffff:192.168.10.55 or ::ffff:c0a8:0a37 -> 192.168.10.55)
 * - Normalizes IPv6 loopback (::1 -> 127.0.0.1) for consistency with local dev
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
  if (ip === '::1') return '127.0.0.1';
  const mappedV4 = unwrapMappedIpv4(ip);
  if (mappedV4) return mappedV4;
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

  const mappedV4 = unwrapMappedIpv4(rawAddr);
  const isIpv6Loopback = rawAddr === '::1';
  const normalizedAddr = isIpv6Loopback ? '127.0.0.1' : (mappedV4 ?? rawAddr);
  const version = net.isIP(normalizedAddr);
  if (version === 0) return null;

  if (parts.length === 1) {
    return { ip: normalizedAddr };
  }

  const prefixStr = parts[1].trim();
  if (!/^\d+$/.test(prefixStr)) return null;
  const rawPrefix = Number(prefixStr);

  // If input was IPv4-mapped IPv6 (e.g. ::ffff:192.168.10.0/120 or ::ffff:c0a8:0a37/128),
  // translate /96../128 to equivalent IPv4 /0../32 prefix.
  if (mappedV4) {
    if (rawPrefix < 96 || rawPrefix > 128) return null;
    return { ip: normalizedAddr, prefix: rawPrefix - 96 };
  }

  if (isIpv6Loopback) {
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
