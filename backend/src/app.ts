import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { db } from './config/database';
import { errorHandler } from './middleware/errorHandler';
import authRouter from './routes/auth.routes';
import userRouter from './routes/user.routes';
import allowedIpRouter from './routes/allowedIp.routes';
import attendanceRouter from './routes/attendance.routes';
import leaveRouter from './routes/leave.routes';
import overtimeRouter from './routes/overtime.routes';
import proxyRouter from './routes/proxy.routes';
import notificationRouter from './routes/notification.routes';
import reportRouter from './routes/report.routes';
import departmentRouter from './routes/department.routes';
import makeupPunchRouter from './routes/makeupPunch.routes';
import systemSettingsRouter from './routes/systemSettings.routes';
import publicHolidayRouter from './routes/publicHoliday.routes';
import outingRouter from './routes/outing.routes';
import dispatchDatesRouter from './routes/dispatchDates.routes';
import dispatchSchedulesRouter from './routes/dispatchSchedules.routes';
import compMorningDatesRouter from './routes/compMorningDates.routes';
import compMorningSchedulesRouter from './routes/compMorningSchedules.routes';

const app = express();

// Trust reverse proxy hops (e.g., Synology NAS Nginx container) for accurate req.ip
app.set('trust proxy', env.TRUST_PROXY);

// Security headers
app.use(helmet());

// CORS — allow configured origins (or reflect origin when unset for same-origin / dev)
const corsOrigins = env.CORS_ORIGIN
  ? env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
  : null;

app.use(
  cors({
    origin: corsOrigins && corsOrigins.length > 0 ? corsOrigins : true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);

// Body parsers with explicit size limit
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// Health check endpoint (before auth and error handler)
app.get('/health', async (_req, res) => {
  try {
    await db.raw('SELECT 1');
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error', timestamp: new Date().toISOString() });
  }
});

// Routes
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/users', userRouter);
app.use('/api/v1/allowed-ips', allowedIpRouter);
app.use('/api/v1/attendance', attendanceRouter);
app.use('/api/v1/leave', leaveRouter);
app.use('/api/v1/overtime', overtimeRouter);
app.use('/api/v1/proxy', proxyRouter);
app.use('/api/v1/notifications', notificationRouter);
app.use('/api/v1/reports', reportRouter);
app.use('/api/v1/departments', departmentRouter);
app.use('/api/v1/makeup-punch', makeupPunchRouter);
app.use('/api/v1/system-settings', systemSettingsRouter);
app.use('/api/v1/public-holidays', publicHolidayRouter);
app.use('/api/v1/outings', outingRouter);
app.use('/api/v1/dispatch-dates', dispatchDatesRouter);
app.use('/api/v1/dispatch-schedules', dispatchSchedulesRouter);
app.use('/api/v1/comp-morning-dates', compMorningDatesRouter);
app.use('/api/v1/comp-morning-schedules', compMorningSchedulesRouter);

// Global error handler (must be last)
app.use(errorHandler);

export default app;
