import net from 'net';
import { db } from '../config/database';
import { AllowedIp } from '../types';
import { normalizeIp, normalizeIpOrCidr } from '../utils/clientIp';
import { AppError } from '../middleware/errorHandler';

export async function listAllowedIps(): Promise<AllowedIp[]> {
  return db<AllowedIp>('allowed_ips').orderBy('created_at', 'asc');
}

export async function createAllowedIp(ipAddress: string, label: string | null, createdBy: string): Promise<AllowedIp> {
  const normalizedTarget = normalizeIpOrCidr(ipAddress);

  return db.transaction(async (trx) => {
    await trx.raw("SELECT pg_advisory_xact_lock(hashtext('allowed_ips:write'))");

    // Compute canonical network for target via PostgreSQL INET
    const canonicalRes = await trx.raw<{ rows: { canonical: string }[] }>(
      'SELECT text(network(?::inet)::inet) AS canonical',
      [normalizedTarget],
    );
    const targetCanonical = canonicalRes.rows[0]?.canonical;

    // Compare against all existing entries using the same cross-family normalizer
    // so legacy IPv4-mapped IPv6 rows also deduplicate against IPv4 rows.
    const existingRows = await trx<AllowedIp>('allowed_ips').select('ip_address');
    for (const existing of existingRows) {
      const normalizedExisting = normalizeIpOrCidr(existing.ip_address);
      const existingRes = await trx.raw<{ rows: { canonical: string }[] }>(
        'SELECT text(network(?::inet)::inet) AS canonical',
        [normalizedExisting],
      );
      if (existingRes.rows[0]?.canonical === targetCanonical) {
        throw new AppError(409, '此 IP 或網段已存在');
      }
    }

    const [row] = await trx<AllowedIp>('allowed_ips')
      .insert({
        ip_address: trx.raw('network(?::inet)::inet', [normalizedTarget]) as unknown as string,
        label,
        created_by: createdBy,
      })
      .returning('*');
    return row;
  });
}

export async function deleteAllowedIp(id: string): Promise<void> {
  await db('allowed_ips').where({ id }).delete();
}

/**
 * Match a client IP against exact IPv4/IPv6 entries OR CIDR subnets stored in allowed_ips.ip_address (PostgreSQL INET).
 * Also checks ::ffff:<ipv4> for IPv4 clients so any legacy mapped-IPv6 rules in existing DBs still match consistently.
 */
export async function findAllowedIpByAddress(rawIp: string): Promise<AllowedIp | undefined> {
  const ip = normalizeIp(rawIp);
  const version = net.isIP(ip);
  if (version === 0) return undefined;

  const q = db<AllowedIp>('allowed_ips').whereRaw('?::inet <<= ip_address', [ip]);
  if (version === 4) {
    // Only match legacy IPv4-mapped IPv6 rules strictly inside ::ffff:0:0/96 (never general IPv6 like ::/0)
    q.orWhereRaw("(ip_address <<= '::ffff:0:0/96'::inet AND ?::inet <<= ip_address)", [`::ffff:${ip}`]);
  }
  return q.first();
}
