import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { env } from '../config/env';

export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function errorHandler(
  err: Error & { code?: string; status?: number; type?: string },
  _req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? '檔案大小不得超過 10MB'
        : `檔案上傳錯誤：${err.message}`;
    res.status(400).json({ error: msg });
    return;
  }

  // Malformed JSON request body
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    res.status(400).json({ error: '無效的請求格式' });
    return;
  }

  // PostgreSQL invalid UUID / input syntax
  if (err.code === '22P02') {
    res.status(400).json({ error: '無效的識別碼格式' });
    return;
  }

  console.error('[Error]', err);

  res.status(500).json({
    error: 'Internal Server Error',
    ...(env.isDevelopment && { message: err.message, stack: err.stack }),
  });
}
