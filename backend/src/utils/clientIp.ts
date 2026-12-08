import net from 'net';
import { Request } from 'express';

/**
 * Normalize a raw IP string:
 * - Trims whitespace and optional IPv6 brackets
 * - Strips IPv6 zone identifier (e.g. %eth0)
 * - Unwraps IPv4-mapped IPv6 (e.g. ::ffff:192.168.10.55 -> 192.168.10.55)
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
  if (ip.toLowerCase().startsWith('::ffff:')) {
    const v4 = ip.slice(7);
    if (net.isIPv4(v4)) return v4;
  }
  return ip;
}

/**
 * Validate a single IPv4/IPv6 address or CIDR range (e.g. 192.168.10.0/24, 2001:db8::/32).
 */
export function isValidIpOrCidr(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;

  const parts = trimmed.split('/');
  if (parts.length > 2) return false;

  const ip = normalizeIp(parts[0]);
  const version = net.isIP(ip);
  if (version === 0) return false;

  if (parts.length === 1) return true;

  const prefixStr = parts[1];
  if (!/^\d+$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);
  const maxPrefix = version === 4 ? 32 : 128;
  return prefix >= 0 && prefix <= maxPrefix;
}

/**
 * Normalize an IP or CIDR entry before storing into PostgreSQL INET column.
 */
export function normalizeIpOrCidr(input: string): string {
  const trimmed = input.trim();
  const [rawIp, prefix] = trimmed.split('/');
  const ip = normalizeIp(rawIp);
  return prefix !== undefined ? `${ip}/${prefix}` : ip;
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
