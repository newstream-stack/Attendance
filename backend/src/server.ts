import { env } from './config/env';
import { db } from './config/database';
import app from './app';

const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`[server] 出缺勤管理系統 API 啟動於 port ${env.PORT} (${env.NODE_ENV})`);
});

// Graceful shutdown
function shutdown(signal: string) {
  console.log(`[server] ${signal} received, shutting down gracefully`);
  server.close(async () => {
    await db.destroy();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export default server;
