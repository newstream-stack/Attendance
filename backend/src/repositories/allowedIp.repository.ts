import net from 'net';
import { db } from '../config/database';
import { AllowedIp } from '../types';
import { normalizeIp } from '../utils/clientIp';
import { AppError } from '../middleware/errorHandler';

export async function listAllowedIps(): Promise<AllowedIp[]> {
  return db<AllowedIp>('allowed_ips').orderBy('created_at', 'asc');
}

export async function createAllowedIp(ipAddress: string, label: string | null, createdBy: string): Promise<AllowedIp> {
  return db.transaction(async (trx) => {
    await trx.raw("SELECT pg_advisory_xact_lock(hashtext('allowed_ips:write'))");

    // Check canonical network equivalence against existing entries (e.g. 192.168.10.55/24 === 192.168.10.0/24)
    const duplicate = await trx<AllowedIp>('allowed_ips')
      .whereRaw('network(ip_address)::inet = network(?::inet)::inet', [ipAddress])
      .first();

    if (duplicate) {
      throw new AppError(409, '此 IP 或網段已存在');
    }

    const [row] = await trx<AllowedIp>('allowed_ips')
      .insert({
        ip_address: trx.raw('network(?::inet)::inet', [ipAddress]) as unknown as string,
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
 * Uses PostgreSQL's native <<= operator (is contained within or equals) safely across IPv4/IPv6 families.
 */
export async function findAllowedIpByAddress(rawIp: string): Promise<AllowedIp | undefined> {
  const ip = normalizeIp(rawIp);
  if (net.isIP(ip) === 0) return undefined;

  return db<AllowedIp>('allowed_ips')
    .whereRaw('?::inet <<= ip_address', [ip])
    .first();
}
