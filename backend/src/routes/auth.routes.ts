import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate';
import { login, refreshSession, changePassword, forgotPassword, resetPassword } from '../services/auth.service';
import { authMiddleware } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import { env } from '../config/env';

const router = Router();

const REFRESH_COOKIE = 'refreshToken';
const baseCookieOpts = {
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: env.COOKIE_SAME_SITE,
  path: '/',
};
const cookieOpts = {
  ...baseCookieOpts,
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

const loginLimiter = createRateLimiter({
  keyPrefix: 'auth:login',
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: '登入嘗試次數過多，請 15 分鐘後再試',
});

const resetLimiter = createRateLimiter({
  keyPrefix: 'auth:reset',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: '重設密碼請求過於頻繁，請稍後再試',
});

const refreshLimiter = createRateLimiter({
  keyPrefix: 'auth:refresh',
  windowMs: 15 * 60 * 1000,
  max: 120,
});

// POST /api/v1/auth/login
router.post(
  '/login',
  loginLimiter,
  validate({ body: z.object({ email: z.string().email(), password: z.string().min(1) }) }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { accessToken, refreshToken, user } = await login(req.body.email, req.body.password);
      res.cookie(REFRESH_COOKIE, refreshToken, cookieOpts);
      res.json({ accessToken, user });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/v1/auth/refresh
router.post('/refresh', refreshLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (!token) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const { accessToken, refreshToken, user } = await refreshSession(token);
    res.cookie(REFRESH_COOKIE, refreshToken, cookieOpts);
    res.json({ accessToken, user });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/auth/logout
router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie(REFRESH_COOKIE, baseCookieOpts);
  res.json({ ok: true });
});

// POST /api/v1/auth/change-password  (requires login)
router.post(
  '/change-password',
  authMiddleware,
  validate({
    body: z.object({
      oldPassword: z.string().min(1),
      newPassword: z.string().min(8, '新密碼至少 8 個字元'),
    }),
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await changePassword(req.user!.id, req.body.oldPassword, req.body.newPassword);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/v1/auth/forgot-password
router.post(
  '/forgot-password',
  resetLimiter,
  validate({ body: z.object({ email: z.string().email() }) }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await forgotPassword(req.body.email);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/v1/auth/reset-password
router.post(
  '/reset-password',
  resetLimiter,
  validate({
    body: z.object({
      token: z.string().min(1),
      newPassword: z.string().min(8, '新密碼至少 8 個字元'),
    }),
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await resetPassword(req.body.token, req.body.newPassword);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
