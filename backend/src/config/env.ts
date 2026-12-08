import dotenv from 'dotenv';

dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseTrustProxy(raw: string | undefined, isProd: boolean): boolean | number | string {
  if (raw === undefined || raw === '') return isProd ? 1 : false;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const asNum = Number(raw);
  if (!Number.isNaN(asNum)) return asNum;
  return raw;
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
