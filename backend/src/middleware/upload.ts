import multer from 'multer';
import sharp from 'sharp';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { AppError } from './errorHandler';

export const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'leave-attachments');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 接收上限 10 MB，壓縮後遠小於此
    files: 1,
    fields: 0,
    parts: 1,
  },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new AppError(400, '只接受 JPEG、PNG、WebP 圖片或 PDF 檔案'));
    }
  },
});

function unlinkQuietly(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup failure
  }
}

/** Validate magic bytes, compress image if applicable, and save atomically via temp file + rename. */
export async function saveAttachment(file: Express.Multer.File): Promise<string> {
  const id = crypto.randomUUID();

  if (file.mimetype === 'application/pdf') {
    // Verify PDF magic header (%PDF-) to prevent spoofed Content-Type uploads
    if (file.buffer.length < 5 || file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new AppError(400, '無效的 PDF 檔案格式');
    }
    const filename = `${id}.pdf`;
    const finalPath = resolveAttachmentPath(filename);
    const tmpPath = `${finalPath}.tmp`;
    try {
      fs.writeFileSync(tmpPath, file.buffer);
      fs.renameSync(tmpPath, finalPath);
    } catch {
      unlinkQuietly(tmpPath);
      throw new AppError(500, '附件儲存失敗');
    }
    return filename;
  }

  // 縮至最大 800×800，65% JPEG 品質，限制最大像素數防解碼記憶體炸彈
  let outputBuffer: Buffer;
  try {
    outputBuffer = await sharp(file.buffer, { limitInputPixels: 25_000_000 })
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 65 })
      .toBuffer();
  } catch {
    throw new AppError(400, '無效的圖片檔案格式');
  }

  const filename = `${id}.jpg`;
  const finalPath = resolveAttachmentPath(filename);
  const tmpPath = `${finalPath}.tmp`;
  try {
    fs.writeFileSync(tmpPath, outputBuffer);
    fs.renameSync(tmpPath, finalPath);
  } catch {
    unlinkQuietly(tmpPath);
    throw new AppError(500, '附件儲存失敗');
  }

  return filename;
}

export function resolveAttachmentPath(filename: string): string {
  const safeName = path.basename(filename);
  const resolved = path.resolve(UPLOAD_DIR, safeName);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    throw new AppError(400, '無效的附件路徑');
  }
  return resolved;
}
