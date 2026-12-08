import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { JwtPayload, UserRole } from '../types';

export function signAccessToken(payload: { id: string; email: string; role: UserRole }): string {
  const secret: string = env.JWT_SECRET;

  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  };

  return jwt.sign(
    { sub: payload.id, email: payload.email, role: payload.role, type: 'access' },
    secret,
    options,
  );
}

export function signRefreshToken(userId: string): string {
  const secret: string = env.JWT_SECRET;

  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
  };

  return jwt.sign(
    { sub: userId, type: 'refresh' },
    secret,
    options,
  );
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as JwtPayload;
}