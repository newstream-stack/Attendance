import net from 'net';
import { db } from '../config/database';
import { AllowedIp } from '../types';
import { normalizeIp } from '../utils/clientIp';

export async function listAllowedIps(): Promise<AllowedIp[]> {
  return db<AllowedIp>('allowed_ips').orderBy('created_at', 'asc');
}

export async function createAllowedIp(ipAddress: string, label: string | null, createdBy: string): Promise<AllowedIp> {
  const [row] = await db<AllowedIp>('allowed_ips')
    .insert({ ip_address: ipAddress, label, created_by: createdBy })
    .returning('*');
  return row;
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
