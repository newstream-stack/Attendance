import dotenv from 'dotenv';

dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseTrustProxy(
  raw: string | undefined,
  isProd: boolean,
): boolean | number | string | string[] {
  // Default in production: trust ONLY loopback & Docker bridge subnets (never LAN 192.168.x.x or public IPs)
  if (raw === undefined || raw === '') {
    return isProd ? ['127.0.0.1', '::1', '172.16.0.0/12'] : false;
  }
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  if (trimmed.includes(',')) {
    return trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return trimmed;
}

function parseSameSite(raw: string | undefined): 'lax' | 'strict' | 'none' {
  if (raw === 'strict' || raw === 'none' || raw === 'lax') return raw;
  return 'lax';
}

const isProduction = process.env.NODE_ENV === 'production';
const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:3000';
const cookieSameSite = parseSameSite(process.env.COOKIE_SAME_SITE);
const cookieSecure =
  process.env.COOKIE_SECURE !== undefined && process.env.COOKIE_SECURE !== ''
    ? process.env.COOKIE_SECURE === 'true'
    : cookieSameSite === 'none' || frontendUrl.startsWith('https://');

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PORT: parseInt(process.env.PORT ?? '4000', 10),

  DATABASE_URL: requireEnv('DATABASE_URL'),

  JWT_SECRET: requireEnv('JWT_SECRET'),
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',

  RESEND_API_KEY: process.env.RESEND_API_KEY ?? '',
  SMTP_FROM: process.env.SMTP_FROM ?? 'noreply@company.com',

  FRONTEND_URL: frontendUrl,
  CORS_ORIGIN: process.env.CORS_ORIGIN ?? '',
  TRUST_PROXY: parseTrustProxy(process.env.TRUST_PROXY, isProduction),
  COOKIE_SECURE: cookieSecure,
  COOKIE_SAME_SITE: cookieSameSite,

  isProduction,
  isDevelopment: !isProduction,
};
