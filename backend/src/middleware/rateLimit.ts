import { Request, Response, NextFunction } from 'express';
import { extractClientIp } from '../utils/clientIp';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight, memory-bounded in-memory rate limiter for auth endpoints.
 * Suitable for single-instance Synology NAS deployment without external Redis.
 */
export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  message?: string;
  keyPrefix: string;
}) {
  const buckets = new Map<string, RateLimitBucket>();
  const maxEntries = 5000;

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.min(options.windowMs, 5 * 60 * 1000));
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const ip = extractClientIp(req) || 'unknown';
    let key = `${options.keyPrefix}:${ip}`;
    let existing = buckets.get(key);

    // If map is at capacity and this is a brand-new key, route into a shared overflow bucket
    // instead of scanning the full map or evicting active rate-limit buckets.
    if (!existing && buckets.size >= maxEntries) {
      key = `${options.keyPrefix}:__overflow__`;
      existing = buckets.get(key);
    }

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: options.message ?? '請求過於頻繁，請稍後再試',
      });
      return;
    }

    next();
  };
}
