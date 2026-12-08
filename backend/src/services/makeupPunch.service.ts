import { db } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import {
  getRules as repoGetRules, updateRules as repoUpdateRules,
  createRequest, findRequestById,
  listRequestsByUser, listAllRequests, listPendingRequests,
  updateRequestStatus, findDuplicateRequest,
  CreateMakeupPunchData,
} from '../repositories/makeupPunch.repository';
import { findTodayRecord, upsertClockIn, updateClockOut } from '../repositories/attendance.repository';
import { findUserById, findFirstAdmin } from '../repositories/user.repository';
import { getSettings } from '../repositories/systemSettings.repository';
import { sendMakeupPunchApprovalRequestEmail } from '../utils/email';
import { UserRole } from '../types';

// ─── Rules ───────────────────────────────────────────────────────────────────

export async function getRules() {
  return repoGetRules();
}

export async function updateRules(data: { deadline_working_days?: number; reason_required?: boolean }) {
  return repoUpdateRules(data);
}

// ─── Deadline Calculation ─────────────────────────────────────────────────────

/** Returns the deadline Date (end of the Nth working day after workDate) */
async function calcDeadline(workDate: string, deadlineDays: number): Promise<Date> {
  // Validate real calendar date to prevent infinite loop on invalid dates like 2026-02-31
  const [yStr, mStr, dStr] = workDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const checkDate = new Date(Date.UTC(y, m - 1, d));
  if (
    !Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) ||
    checkDate.getUTCFullYear() !== y || checkDate.getUTCMonth() !== m - 1 || checkDate.getUTCDate() !== d
  ) {
    throw new AppError(422, '無效的補打卡日期');
  }
  const safeDeadlineDays = Math.min(Math.max(1, deadlineDays), 365);

  // Work with Taiwan-timezone date strings to avoid UTC offset issues
  const toTaipeiDate = (dt: Date) => dt.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  const addDay = (dateStr: string) => {
    const dt = new Date(`${dateStr}T00:00:00+08:00`);
    if (Number.isNaN(dt.getTime())) throw new AppError(422, '無效的補打卡日期');
    dt.setDate(dt.getDate() + 1);
    return toTaipeiDate(dt);
  };
  const dayOfWeekTaipei = (dateStr: string) => {
    const dt = new Date(`${dateStr}T12:00:00+08:00`);
    if (Number.isNaN(dt.getTime())) throw new AppError(422, '無效的補打卡日期');
    return dt.getDay();
  };

  let curDateStr = addDay(workDate); // start from next day

  const year = y;
  const holidays = await db('public_holidays')
    .whereBetween('year', [year, year + 2])
    .select('holiday_date')
    .then((rows: { holiday_date: string | Date }[]) =>
      new Set(rows.map((r) =>
        typeof r.holiday_date === 'string'
          ? r.holiday_date.slice(0, 10)
          : r.holiday_date.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }),
      ))
    );

  let count = 0;
  let guard = 0;
  const maxIterations = safeDeadlineDays * 4 + 60;
  while (count < safeDeadlineDays) {
    if (++guard > maxIterations) {
      throw new AppError(500, '無法計算補打卡截止日');
    }
    const dow = dayOfWeekTaipei(curDateStr);
    if (dow !== 0 && dow !== 6 && !holidays.has(curDateStr)) {
      count++;
    }
    if (count < safeDeadlineDays) curDateStr = addDay(curDateStr);
  }

  return new Date(`${curDateStr}T23:59:59+08:00`);
}

// ─── Requests ─────────────────────────────────────────────────────────────────

export async function submitRequest(userId: string, data: {
  work_date: string;
  punch_type: 'clock_in' | 'clock_out';
  requested_time: string;
  reason?: string | null;
}) {
  const rules = await repoGetRules();

  // Deadline check
  const deadline = await calcDeadline(data.work_date, rules.deadline_working_days);
  if (new Date() > deadline) {
    throw new AppError(400, `補打卡申請已逾期，截止時間為 ${deadline.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}`);
  }

  // reason_required check
  if (rules.reason_required && !data.reason?.trim()) {
    throw new AppError(400, '請填寫補打卡說明');
  }

  const req = await db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`clockin:${userId}:${data.work_date}`]);

    const duplicate = await trx('makeup_punch_requests')
      .where({ user_id: userId, work_date: data.work_date, punch_type: data.punch_type })
      .whereIn('status', ['pending', 'approved'])
      .first();
    if (duplicate) {
      throw new AppError(409, '此日期已有相同類型的補打卡申請（待審或已核准）');
    }

    const [created] = await trx('makeup_punch_requests')
      .insert({
        user_id: userId,
        work_date: data.work_date,
        punch_type: data.punch_type,
        requested_time: data.requested_time,
        reason: data.reason ?? null,
      })
      .returning('*');
    return created;
  });

  // Send approval request email to manager or admin (+ CC list from settings)
  const [requester, settings] = await Promise.all([findUserById(userId), getSettings()]);
  if (requester) {
    const approver = requester.manager_id
      ? await findUserById(requester.manager_id)
      : await findFirstAdmin();

    if (approver) {
      sendMakeupPunchApprovalRequestEmail(
        approver.email, approver.full_name, requester.full_name,
        data.work_date, data.punch_type, data.requested_time, data.reason,
        settings.notification_cc_emails,
      ).catch((e) => console.error('[email] makeup punch approval request email failed:', e));
    }
  }

  return req;
}

export async function listMyRequests(userId: string) {
  return listRequestsByUser(userId);
}

export async function listAll() {
  return listAllRequests();
}

export async function listPending() {
  return listPendingRequests();
}

export async function approveRequest(
  id: string,
  reviewerId: string,
  reviewerRole: UserRole,
  comment?: string | null,
) {
  const req = await findRequestById(id);
  if (!req) throw new AppError(404, '找不到補打卡申請');
  if (req.status !== 'pending') throw new AppError(400, '此申請已處理');
  if (reviewerRole !== 'admin' && req.user_id === reviewerId) {
    throw new AppError(403, '無法審核自己的補打卡申請');
  }

  const dateStr = typeof req.work_date === 'string'
    ? req.work_date.slice(0, 10)
    : new Date(req.work_date).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  const clockTime = `${dateStr}T${req.requested_time}+08:00`;

  // Atomic transaction sharing the same advisory lock as clock-in/clock-out
  await db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`clockin:${req.user_id}:${dateStr}`]);

    // Guard against legacy duplicate requests that could overwrite an already-approved punch
    const existingApproved = await trx('makeup_punch_requests')
      .where({ user_id: req.user_id, work_date: dateStr, punch_type: req.punch_type, status: 'approved' })
      .whereNot({ id })
      .first();
    if (existingApproved) {
      throw new AppError(409, '此日期已有相同類型已核准的補打卡紀錄');
    }

    // Validate chronological order against existing attendance record before approving
    const existingAtt = await findTodayRecord(req.user_id, dateStr, trx);
    const requestedTs = new Date(clockTime).getTime();
    if (req.punch_type === 'clock_in' && existingAtt?.clock_out) {
      if (requestedTs > new Date(existingAtt.clock_out).getTime()) {
        throw new AppError(409, '補打卡上班時間不得晚於既有下班時間');
      }
    } else if (req.punch_type === 'clock_out' && existingAtt?.clock_in) {
      if (requestedTs < new Date(existingAtt.clock_in).getTime()) {
        throw new AppError(409, '補打卡下班時間不得早於既有上班時間');
      }
    }

    const [updated] = await trx('makeup_punch_requests')
      .where({ id, status: 'pending' })
      .update({
        status: 'approved',
        reviewed_by: reviewerId,
        review_comment: comment ?? null,
        reviewed_at: trx.fn.now(),
        updated_at: trx.fn.now(),
      })
      .returning('id');
    if (!updated) throw new AppError(400, '此申請已處理');

    if (req.punch_type === 'clock_in') {
      await upsertClockIn(req.user_id, dateStr, clockTime, trx);
    } else {
      await updateClockOut(req.user_id, dateStr, clockTime, trx);
    }
  });
}

export async function rejectRequest(
  id: string,
  reviewerId: string,
  reviewerRole: UserRole,
  comment?: string | null,
) {
  const req = await findRequestById(id);
  if (!req) throw new AppError(404, '找不到補打卡申請');
  if (req.status !== 'pending') throw new AppError(400, '此申請已處理');
  if (reviewerRole !== 'admin' && req.user_id === reviewerId) {
    throw new AppError(403, '無法審核自己的補打卡申請');
  }

  const [updated] = await db('makeup_punch_requests')
    .where({ id, status: 'pending' })
    .update({
      status: 'rejected',
      reviewed_by: reviewerId,
      review_comment: comment ?? null,
      reviewed_at: db.fn.now(),
      updated_at: db.fn.now(),
    })
    .returning('id');
  if (!updated) throw new AppError(400, '此申請已處理');
}

export async function cancelRequest(id: string, userId: string) {
  const [updated] = await db('makeup_punch_requests')
    .where({ id, user_id: userId, status: 'pending' })
    .update({ status: 'cancelled', updated_at: db.fn.now() })
    .returning('id');

  if (!updated) {
    const req = await findRequestById(id);
    if (!req) throw new AppError(404, '找不到補打卡申請');
    if (req.user_id !== userId) throw new AppError(403, '無權操作');
    throw new AppError(400, '只能取消待審中的申請');
  }
}
