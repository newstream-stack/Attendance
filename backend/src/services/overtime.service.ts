import {
  findOvertimeById, listMyOvertimeRequests,
  listPendingOvertimeForApprover,
} from '../repositories/overtime.repository';
import { listLeaveTypes } from '../repositories/leaveType.repository';
import { findUserById, findUserByIdIncludeInactive, findFirstAdmin } from '../repositories/user.repository';
import { AppError } from '../middleware/errorHandler';
import { db } from '../config/database';
import { deductLunchBreak } from '../utils/workingDays';
import { sendOvertimeApprovalRequestEmail } from '../utils/email';
import { getSettings } from '../repositories/systemSettings.repository';
import { UserRole } from '../types';

function getTaipeiDateStr(d: Date | string): string {
  return new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
}

function getTaipeiYear(d: Date | string): number {
  return Number(getTaipeiDateStr(d).slice(0, 4));
}

export async function submitOvertimeRequest(data: {
  userId: string;
  workDate: string;
  startTime: Date;
  endTime: Date;
  reason?: string | null;
  convertToComp: boolean;
}) {
  if (data.endTime <= data.startTime) throw new AppError(400, '結束時間須晚於開始時間');

  // Ensure startTime and endTime belong to the same Taipei workDate
  if (getTaipeiDateStr(data.startTime) !== data.workDate || getTaipeiDateStr(data.endTime) !== data.workDate) {
    throw new AppError(400, '加班開始與結束時間須位於申請的加班日期內');
  }

  // Deduct lunch break (12:30–13:30) from duration
  const toTaipeiMins = (d: Date) => {
    const local = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
    return local.getHours() * 60 + local.getMinutes();
  };
  const startMins = toTaipeiMins(data.startTime);
  const endMins = toTaipeiMins(data.endTime);
  const durationMins = deductLunchBreak(startMins, endMins);
  if (durationMins < 30) throw new AppError(400, '加班時間至少 30 分鐘（扣除午休後）');

  const req = await db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`overtime:${data.userId}:${data.workDate}`]);
    const overlapping = await trx('overtime_requests')
      .where({ user_id: data.userId, work_date: data.workDate })
      .whereIn('status', ['pending', 'approved'])
      .where('start_time', '<', data.endTime)
      .where('end_time', '>', data.startTime)
      .first();
    if (overlapping) {
      throw new AppError(409, '該時段已有重複或重疊的加班申請');
    }

    const [created] = await trx('overtime_requests')
      .insert({
        user_id: data.userId,
        work_date: data.workDate,
        start_time: data.startTime,
        end_time: data.endTime,
        duration_mins: durationMins,
        reason: data.reason ?? null,
        convert_to_comp: data.convertToComp,
      })
      .returning('*');
    return created;
  });

  // Send approval request email to manager or admin (+ CC list from settings)
  const requester = await findUserById(data.userId);
  if (requester) {
    const toTaipeiTimeStr = (d: Date) =>
      d.toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false });

    const [approver, settings] = await Promise.all([
      requester.manager_id ? findUserById(requester.manager_id) : findFirstAdmin(),
      getSettings(),
    ]);

    if (approver) {
      sendOvertimeApprovalRequestEmail(
        approver.email, approver.full_name, requester.full_name,
        data.workDate, toTaipeiTimeStr(data.startTime), toTaipeiTimeStr(data.endTime), data.reason,
        settings.notification_cc_emails,
      ).catch((e) => console.error('[email] overtime approval request email failed:', e));
    }
  }

  return req;
}

export async function getMyOvertimeRequests(userId: string) {
  return listMyOvertimeRequests(userId);
}

export async function getPendingOvertimeForApprover(approverId: string, isAdmin: boolean) {
  return listPendingOvertimeForApprover(approverId, isAdmin);
}

export async function approveOvertimeRequest(
  requestId: string,
  approverId: string,
  approverRole: UserRole,
  comment?: string,
) {
  const req = await findOvertimeById(requestId);
  if (!req) throw new AppError(404, '找不到加班申請');
  if (req.status !== 'pending') throw new AppError(400, '此申請已處理');

  if (approverRole !== 'admin') {
    if (req.user_id === approverId) throw new AppError(403, '無法審核自己的加班申請');
    const applicant = await findUserByIdIncludeInactive(req.user_id);
    if (!applicant || applicant.manager_id !== approverId) {
      throw new AppError(403, '無權審核非直屬員工的加班申請');
    }
  }

  let compTypeId: string | null = null;
  if (req.convert_to_comp) {
    const compType = (await listLeaveTypes(false)).find((t) => t.code === 'comp');
    if (!compType) throw new AppError(500, '找不到補休假別');
    const user = await findUserByIdIncludeInactive(req.user_id);
    if (!user) throw new AppError(404, '找不到員工');
    compTypeId = compType.id;
  }

  await db.transaction(async (trx) => {
    // Atomic status transition prevents double-approval & double comp-leave crediting
    const [updated] = await trx('overtime_requests')
      .where({ id: requestId, status: 'pending' })
      .update({ status: 'approved', updated_at: trx.fn.now() })
      .returning('id');
    if (!updated) throw new AppError(400, '此申請已處理');

    await trx('overtime_approvals').insert({
      overtime_request_id: requestId,
      approver_id: approverId,
      action: 'approved',
      comment: comment ?? null,
    });

    if (req.convert_to_comp && compTypeId) {
      const year = getTaipeiYear(req.start_time);
      await trx('leave_balances')
        .insert({ user_id: req.user_id, leave_type_id: compTypeId, year, allocated_mins: 0 })
        .onConflict(['user_id', 'leave_type_id', 'year'])
        .ignore();

      const balance = await trx('leave_balances')
        .where({ user_id: req.user_id, leave_type_id: compTypeId, year })
        .forUpdate()
        .first();

      await trx('leave_balances')
        .where({ id: balance.id })
        .increment('allocated_mins', req.duration_mins);
    }
  });
}

export async function rejectOvertimeRequest(
  requestId: string,
  approverId: string,
  approverRole: UserRole,
  comment?: string,
) {
  const req = await findOvertimeById(requestId);
  if (!req) throw new AppError(404, '找不到加班申請');
  if (req.status !== 'pending') throw new AppError(400, '此申請已處理');

  if (approverRole !== 'admin') {
    if (req.user_id === approverId) throw new AppError(403, '無法審核自己的加班申請');
    const applicant = await findUserByIdIncludeInactive(req.user_id);
    if (!applicant || applicant.manager_id !== approverId) {
      throw new AppError(403, '無權審核非直屬員工的加班申請');
    }
  }

  await db.transaction(async (trx) => {
    const [updated] = await trx('overtime_requests')
      .where({ id: requestId, status: 'pending' })
      .update({ status: 'rejected', updated_at: trx.fn.now() })
      .returning('id');
    if (!updated) throw new AppError(400, '此申請已處理');

    await trx('overtime_approvals').insert({
      overtime_request_id: requestId,
      approver_id: approverId,
      action: 'rejected',
      comment: comment ?? null,
    });
  });
}

export async function cancelOvertimeRequest(requestId: string, userId: string) {
  const req = await findOvertimeById(requestId);
  if (!req) throw new AppError(404, '找不到加班申請');
  if (req.user_id !== userId) throw new AppError(403, '無權操作');
  if (req.status !== 'pending') throw new AppError(400, '僅能取消待審核的申請');

  const [updated] = await db('overtime_requests')
    .where({ id: requestId, user_id: userId, status: 'pending' })
    .update({ status: 'cancelled', updated_at: db.fn.now() })
    .returning('id');
  if (!updated) throw new AppError(400, '僅能取消待審核的申請');
}
