import fs from 'fs';
import { db } from '../config/database';
import { listLeaveTypes, findLeaveTypeById, createLeaveType, updateLeaveType } from '../repositories/leaveType.repository';
import { getBalances, getAllBalances, getBalance, adjustBalance, listAllWithUsers, accumulateBalance, upsertAdjustedBalance, setAllocatedBalance, setStatutoryDaysOverride } from '../repositories/leaveBalance.repository';
import {
  createLeaveRequest, findLeaveRequestById, listMyRequests,
  listPendingForApprover, listPendingProxyRequests,
  CreateLeaveRequestData,
} from '../repositories/leaveRequest.repository';
import { listUsers, findUserById, findUserByIdIncludeInactive, findFirstAdmin } from '../repositories/user.repository';
import { calculateWorkingMinutes } from '../utils/workingDays';
import { calcAnnualLeaveDays, daysToMins } from '../utils/annualLeave';
import { AppError } from '../middleware/errorHandler';
import { LeaveType, UserRole } from '../types';
import { sendProxyRequestEmail, sendProxyRejectionEmail, sendLeaveApprovalRequestEmail } from '../utils/email';
import { resolveAttachmentPath } from '../middleware/upload';
import { getSettings } from '../repositories/systemSettings.repository';

function getTaipeiDateStr(d: Date | string): string {
  return new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
}

function getTaipeiYear(d: Date | string): number {
  return Number(getTaipeiDateStr(d).slice(0, 4));
}

// ─── Leave Types ─────────────────────────────────────────────────────────────

export async function getLeaveTypes(activeOnly = true) {
  return listLeaveTypes(activeOnly);
}

export async function createNewLeaveType(data: Omit<LeaveType, 'id'>) {
  return createLeaveType(data);
}

export async function editLeaveType(id: string, data: Partial<Omit<LeaveType, 'id'>>) {
  const lt = await findLeaveTypeById(id);
  if (!lt) throw new AppError(404, '假別不存在');
  return updateLeaveType(id, data);
}

// ─── Leave Balances ───────────────────────────────────────────────────────────

export async function getMyBalances(userId: string, year: number) {
  const balances = await getBalances(userId, year);
  const types = await listLeaveTypes(false);
  return balances.map((b) => ({
    ...b,
    leave_type: types.find((t) => t.id === b.leave_type_id),
  }));
}

export async function getMyAllBalances(userId: string) {
  const balances = await getAllBalances(userId);
  const types = await listLeaveTypes(false);
  return balances.map((b) => ({
    ...b,
    leave_type: types.find((t) => t.id === b.leave_type_id),
  }));
}

/** Allocate annual leave for a single user for the given year (accumulates on top of existing) */
export async function allocateAnnualForUser(userId: string, hireDate: string, year: number) {
  const annualType = (await listLeaveTypes(true)).find((t) => t.code === 'annual');
  if (!annualType) throw new AppError(500, '找不到年假假別');

  const days = calcAnnualLeaveDays(hireDate, new Date(`${year}-01-01`));
  if (days === 0) return; // not yet eligible
  const mins = Math.round(daysToMins(days));
  await accumulateBalance(userId, annualType.id, year, mins);
}

/** Batch allocate annual leave for all active users (accumulates) */
export async function allocateAnnualAll(year: number) {
  const users = await listUsers();
  const active = users.filter((u) => u.is_active && !u.deleted_at);
  await Promise.all(active.map((u) => allocateAnnualForUser(u.id, u.hire_date, year)));
  return { allocated: active.length };
}

/** Preview annual leave allocation (no DB write) */
export async function previewAnnualLeave(year: number) {
  const users = await listUsers();
  const active = users.filter((u) => u.is_active && !u.deleted_at);
  const annualType = (await listLeaveTypes(false)).find((t) => t.code === 'annual');
  if (!annualType) throw new AppError(500, '找不到年假假別');

  const allBalances = await listAllWithUsers(year, annualType.id);

  return active.map((u) => {
    const existing = allBalances.find((b) => b.user_id === u.id);
    const calculated_days = calcAnnualLeaveDays(u.hire_date, new Date(`${year}-01-01`));
    const statutory_days = existing?.statutory_days_override != null
      ? Number(existing.statutory_days_override)
      : calculated_days;
    const allocated_mins = existing?.allocated_mins ?? 0;
    const used_mins = existing?.used_mins ?? 0;
    const carried_mins = existing?.carried_mins ?? 0;
    const adjusted_mins = existing?.adjusted_mins ?? 0;
    const remaining_mins = allocated_mins + carried_mins + adjusted_mins - used_mins;
    return {
      user_id: u.id,
      employee_id: u.employee_id,
      full_name: u.full_name,
      department: u.department ?? null,
      hire_date: u.hire_date,
      balance_id: existing?.id ?? null,
      statutory_days,
      statutory_days_override: existing?.statutory_days_override ?? null,
      allocated_mins,
      used_mins,
      carried_mins,
      adjusted_mins,
      remaining_mins,
    };
  });
}

/** Get all employees' annual leave balances for admin */
export async function getAllAnnualBalances(year: number) {
  const annualType = (await listLeaveTypes(false)).find((t) => t.code === 'annual');
  if (!annualType) throw new AppError(500, '找不到年假假別');
  return listAllWithUsers(year, annualType.id);
}

export async function adjustLeaveBalance(balanceId: string, adjustedMins: number) {
  return adjustBalance(balanceId, adjustedMins);
}

export async function setAnnualAllocatedMins(userId: string, year: number, allocatedMins: number) {
  const annualType = (await listLeaveTypes(false)).find((t) => t.code === 'annual');
  if (!annualType) throw new AppError(500, '找不到年假假別');
  return setAllocatedBalance(userId, annualType.id, year, allocatedMins);
}

export async function setAnnualStatutoryDaysOverride(userId: string, year: number, overrideDays: number | null) {
  const annualType = (await listLeaveTypes(false)).find((t) => t.code === 'annual');
  if (!annualType) throw new AppError(500, '找不到年假假別');
  return setStatutoryDaysOverride(userId, annualType.id, year, overrideDays);
}

export async function getCompBalances(year: number) {
  const users = await listUsers();
  const active = users.filter((u) => u.is_active && !u.deleted_at);
  const compType = (await listLeaveTypes(false)).find((t) => t.code === 'comp');
  if (!compType) throw new AppError(500, '找不到補休假別');

  const allBalances = await listAllWithUsers(year, compType.id);

  return active.map((u) => {
    const existing = allBalances.find((b) => b.user_id === u.id);
    const allocated_mins = existing?.allocated_mins ?? 0;
    const used_mins = existing?.used_mins ?? 0;
    const carried_mins = existing?.carried_mins ?? 0;
    const adjusted_mins = existing?.adjusted_mins ?? 0;
    const remaining_mins = allocated_mins + carried_mins + adjusted_mins - used_mins;
    return {
      user_id: u.id,
      employee_id: u.employee_id,
      full_name: u.full_name,
      department: u.department ?? null,
      balance_id: existing?.id ?? null,
      allocated_mins,
      used_mins,
      carried_mins,
      adjusted_mins,
      remaining_mins,
    };
  });
}

export async function adjustCompBalance(userId: string, year: number, adjustedMins: number) {
  const compType = (await listLeaveTypes(false)).find((t) => t.code === 'comp');
  if (!compType) throw new AppError(500, '找不到補休假別');
  return upsertAdjustedBalance(userId, compType.id, year, adjustedMins);
}

// ─── Leave Requests ───────────────────────────────────────────────────────────

export async function submitLeaveRequest(data: {
  userId: string;
  leaveTypeId: string;
  workProxyUserId?: string | null;
  startTime: Date;
  endTime: Date;
  halfDay: boolean;
  halfDayPeriod?: string | null;
  reason?: string | null;
}) {
  if (data.endTime < data.startTime) {
    throw new AppError(400, '結束日期不得早於開始日期');
  }
  if (data.workProxyUserId && data.workProxyUserId === data.userId) {
    throw new AppError(400, '不能指定自己為代理人');
  }
  if (data.halfDay) {
    if (!data.halfDayPeriod) {
      throw new AppError(400, '半天假請選擇上午或下午');
    }
    if (getTaipeiDateStr(data.startTime) !== getTaipeiDateStr(data.endTime)) {
      throw new AppError(400, '半天假起迄日期須為同一天');
    }
  }

  const leaveType = await findLeaveTypeById(data.leaveTypeId);
  if (!leaveType || !leaveType.is_active) throw new AppError(400, '無效的假別');

  const durationMins = await calculateWorkingMinutes(data.startTime, data.endTime, data.halfDay);
  if (durationMins <= 0) throw new AppError(400, '請假時間不得為 0（請確認日期區間非假日）');

  // Check balance if required
  if (leaveType.requires_balance) {
    const year = getTaipeiYear(data.startTime);
    const balance = await getBalance(data.userId, data.leaveTypeId, year);
    if (!balance) throw new AppError(400, `${leaveType.name_zh}額度不足（尚未配發）`);
    const available = balance.allocated_mins + balance.carried_mins + balance.adjusted_mins - balance.used_mins;
    if (available < durationMins) {
      throw new AppError(400, `${leaveType.name_zh}餘額不足（需 ${durationMins / 60}h，剩 ${available / 60}h）`);
    }
  }

  const payload: CreateLeaveRequestData = {
    user_id: data.userId,
    leave_type_id: data.leaveTypeId,
    work_proxy_user_id: data.workProxyUserId ?? null,
    start_time: data.startTime,
    end_time: data.endTime,
    duration_mins: durationMins,
    half_day: data.halfDay,
    half_day_period: data.halfDayPeriod ?? null,
    reason: data.reason ?? null,
    proxy_status: data.workProxyUserId ? 'pending' : null,
  };

  const leaveReq = await createLeaveRequest(payload);

  const requester = await findUserById(data.userId);

  // If a work proxy is designated, notify ONLY the proxy first;
  // the approver (manager/admin) will be notified once the proxy approves.
  if (data.workProxyUserId) {
    const proxy = await findUserById(data.workProxyUserId);
    if (proxy && requester) {
      const startStr = data.startTime.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
      const endStr = data.endTime.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
      sendProxyRequestEmail(proxy.email, proxy.full_name, requester.full_name, leaveType.name_zh, startStr, endStr)
        .catch((e) => console.error('[email] proxy request email failed:', e));
    }
  } else if (requester) {
    // No proxy required — notify manager or admin (+ CC list from settings) immediately
    const startStr = data.startTime.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
    const endStr = data.endTime.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });

    const [approver, settings] = await Promise.all([
      requester.manager_id ? findUserById(requester.manager_id) : findFirstAdmin(),
      getSettings(),
    ]);

    if (approver) {
      sendLeaveApprovalRequestEmail(
        approver.email, approver.full_name, requester.full_name,
        leaveType.name_zh, startStr, endStr, data.reason,
        settings.notification_cc_emails,
      ).catch((e) => console.error('[email] leave approval request email failed:', e));
    }
  }

  return leaveReq;
}

export async function getMyLeaveRequests(
  userId: string,
  filters?: { startDate?: string; endDate?: string; leaveTypeId?: string },
) {
  return listMyRequests(userId, filters);
}

export async function getPendingForApprover(approverId: string, isAdmin: boolean) {
  return listPendingForApprover(approverId, isAdmin);
}

export async function approveLeaveRequest(
  requestId: string,
  approverId: string,
  approverRole: UserRole,
  comment?: string,
) {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (req.status !== 'pending') throw new AppError(400, '此申請已處理');
  if (req.proxy_status === 'pending') throw new AppError(400, '尚待代理人確認，無法審核');

  if (approverRole !== 'admin') {
    if (req.user_id === approverId) throw new AppError(403, '無法審核自己的請假申請');
    const applicant = await findUserByIdIncludeInactive(req.user_id);
    if (!applicant || applicant.manager_id !== approverId) {
      throw new AppError(403, '無權審核非直屬員工的請假申請');
    }
  }

  const leaveType = await findLeaveTypeById(req.leave_type_id);

  await db.transaction(async (trx) => {
    // Lock row before checking attachment & transitioning status atomically
    const locked = await trx('leave_requests')
      .where({ id: requestId })
      .forUpdate()
      .first();
    if (!locked || locked.status !== 'pending') throw new AppError(400, '此申請已處理');
    if (locked.proxy_status === 'pending') throw new AppError(400, '尚待代理人確認，無法審核');
    if (leaveType?.requires_attachment && !locked.attachment_path) {
      throw new AppError(400, '此假別須檢附請假證明後方可核准');
    }

    await trx('leave_requests')
      .where({ id: requestId })
      .update({ status: 'approved', updated_at: trx.fn.now() });

    await trx('leave_approvals').insert({
      leave_request_id: requestId,
      approver_id: approverId,
      level: 1,
      action: 'approved',
      comment: comment ?? null,
    });

    // Deduct balance atomically if needed
    if (leaveType?.requires_balance) {
      const year = getTaipeiYear(req.start_time);
      const balance = await trx('leave_balances')
        .where({ user_id: req.user_id, leave_type_id: req.leave_type_id, year })
        .forUpdate()
        .first();
      if (!balance) throw new AppError(400, `${leaveType.name_zh}額度不足（尚未配發）`);
      const available = balance.allocated_mins + balance.carried_mins + balance.adjusted_mins - balance.used_mins;
      if (available < req.duration_mins) {
        throw new AppError(400, `${leaveType.name_zh}餘額不足（需 ${req.duration_mins / 60}h，剩 ${available / 60}h）`);
      }
      await trx('leave_balances').where({ id: balance.id }).increment('used_mins', req.duration_mins);
    }
  });
}

export async function rejectLeaveRequest(
  requestId: string,
  approverId: string,
  approverRole: UserRole,
  comment?: string,
) {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (req.status !== 'pending') throw new AppError(400, '此申請已處理');

  if (approverRole !== 'admin') {
    if (req.user_id === approverId) throw new AppError(403, '無法審核自己的請假申請');
    const applicant = await findUserByIdIncludeInactive(req.user_id);
    if (!applicant || applicant.manager_id !== approverId) {
      throw new AppError(403, '無權審核非直屬員工的請假申請');
    }
  }

  await db.transaction(async (trx) => {
    const [updated] = await trx('leave_requests')
      .where({ id: requestId, status: 'pending' })
      .update({ status: 'rejected', updated_at: trx.fn.now() })
      .returning('id');
    if (!updated) throw new AppError(400, '此申請已處理');

    await trx('leave_approvals').insert({
      leave_request_id: requestId,
      approver_id: approverId,
      level: 1,
      action: 'rejected',
      comment: comment ?? null,
    });
  });
}

export async function getPendingProxyRequests(proxyId: string) {
  return listPendingProxyRequests(proxyId);
}

export async function proxyApproveLeave(requestId: string, proxyId: string, comment?: string) {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (req.work_proxy_user_id !== proxyId) throw new AppError(403, '您不是此申請的代理人');
  if (req.status !== 'pending' || req.proxy_status !== 'pending') throw new AppError(400, '此申請已處理');

  const [updated] = await db('leave_requests')
    .where({ id: requestId, work_proxy_user_id: proxyId, status: 'pending', proxy_status: 'pending' })
    .update({
      proxy_status: 'approved',
      proxy_comment: comment ?? null,
      proxy_acted_at: db.fn.now(),
      updated_at: db.fn.now(),
    })
    .returning('id');
  if (!updated) throw new AppError(400, '此申請已處理');

  // Now that proxy has approved, notify manager/admin (+ CC) for approval
  const [requester, leaveType, settings] = await Promise.all([
    findUserByIdIncludeInactive(req.user_id),
    findLeaveTypeById(req.leave_type_id),
    getSettings(),
  ]);
  if (requester && leaveType) {
    const approver = requester.manager_id
      ? await findUserById(requester.manager_id)
      : await findFirstAdmin();
    if (approver) {
      const startStr = new Date(req.start_time).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
      const endStr = new Date(req.end_time).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
      sendLeaveApprovalRequestEmail(
        approver.email, approver.full_name, requester.full_name,
        leaveType.name_zh, startStr, endStr, req.reason,
        settings.notification_cc_emails,
      ).catch((e) => console.error('[email] leave approval request email after proxy failed:', e));
    }
  }
}

export async function proxyRejectLeave(requestId: string, proxyId: string, comment?: string) {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (req.work_proxy_user_id !== proxyId) throw new AppError(403, '您不是此申請的代理人');
  if (req.status !== 'pending' || req.proxy_status !== 'pending') throw new AppError(400, '此申請已處理');

  const [updated] = await db('leave_requests')
    .where({ id: requestId, work_proxy_user_id: proxyId, status: 'pending', proxy_status: 'pending' })
    .update({
      proxy_status: 'rejected',
      proxy_comment: comment ?? null,
      proxy_acted_at: db.fn.now(),
      status: 'rejected',
      updated_at: db.fn.now(),
    })
    .returning('id');
  if (!updated) throw new AppError(400, '此申請已處理');

  const [requester, proxy] = await Promise.all([
    findUserById(req.user_id),
    findUserById(proxyId),
  ]);
  if (requester && proxy) {
    sendProxyRejectionEmail(requester.email, requester.full_name, proxy.full_name)
      .catch((e) => console.error('[email] proxy rejection email failed:', e));
  }
}

function removeAttachmentFileQuietly(filename: string | null | undefined): void {
  if (!filename) return;
  try {
    const filePath = resolveAttachmentPath(filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (e) {
    console.error('[upload] failed to remove old attachment:', e);
  }
}

export async function deleteLeaveRequest(requestId: string, userId: string) {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (req.user_id !== userId) throw new AppError(403, '無權操作');
  if (req.status !== 'pending') throw new AppError(400, '只有待審核的申請可以刪除');

  const [deleted] = await db('leave_requests')
    .where({ id: requestId, user_id: userId, status: 'pending' })
    .delete()
    .returning(['id', 'attachment_path']);
  if (!deleted) throw new AppError(400, '只有待審核的申請可以刪除');

  removeAttachmentFileQuietly(deleted.attachment_path);
}

export async function cancelLeaveRequest(requestId: string, userId: string) {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (req.user_id !== userId) throw new AppError(403, '無權操作');
  if (!['pending', 'approved'].includes(req.status)) throw new AppError(400, '此申請無法取消');

  const leaveType = await findLeaveTypeById(req.leave_type_id);

  await db.transaction(async (trx) => {
    const [locked] = await trx('leave_requests')
      .where({ id: requestId, user_id: userId })
      .whereIn('status', ['pending', 'approved'])
      .forUpdate()
      .select('id', 'status');

    if (!locked) throw new AppError(400, '此申請無法取消');

    await trx('leave_requests')
      .where({ id: requestId })
      .update({ status: 'cancelled', updated_at: trx.fn.now() });

    // Restore balance atomically only if previously approved
    if (locked.status === 'approved' && leaveType?.requires_balance) {
      const year = getTaipeiYear(req.start_time);
      const balance = await trx('leave_balances')
        .where({ user_id: req.user_id, leave_type_id: req.leave_type_id, year })
        .forUpdate()
        .first();
      if (balance) {
        await trx('leave_balances').where({ id: balance.id }).decrement('used_mins', req.duration_mins);
      }
    }
  });
}

// ─── Attachment ───────────────────────────────────────────────────────────────

export async function verifyLeaveAttachmentOwner(requestId: string, userId: string): Promise<void> {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (req.user_id !== userId) throw new AppError(403, '無權操作');
  if (!['pending', 'approved'].includes(req.status)) {
    throw new AppError(400, '此狀態的請假申請無法上傳附件');
  }
  if (req.status === 'approved' && req.attachment_path) {
    throw new AppError(400, '已核准的申請已有附件，無法直接覆蓋');
  }
}

export async function uploadLeaveAttachment(requestId: string, userId: string, filename: string): Promise<void> {
  const oldPath = await db.transaction(async (trx) => {
    const req = await trx('leave_requests')
      .where({ id: requestId })
      .forUpdate()
      .first();
    if (!req) throw new AppError(404, '找不到請假申請');
    if (req.user_id !== userId) throw new AppError(403, '無權操作');
    if (!['pending', 'approved'].includes(req.status)) {
      throw new AppError(400, '此狀態的請假申請無法上傳附件');
    }
    if (req.status === 'approved' && req.attachment_path) {
      throw new AppError(400, '已核准的申請已有附件，無法直接覆蓋');
    }

    await trx('leave_requests')
      .where({ id: requestId })
      .update({ attachment_path: filename, updated_at: trx.fn.now() });

    return req.attachment_path as string | null;
  });

  if (oldPath && oldPath !== filename) {
    removeAttachmentFileQuietly(oldPath);
  }
}

export async function serveLeaveAttachment(
  requestId: string,
  user: { id: string; role: UserRole },
): Promise<{ filePath: string; mimeType: string }> {
  const req = await findLeaveRequestById(requestId);
  if (!req) throw new AppError(404, '找不到請假申請');
  if (!req.attachment_path) throw new AppError(404, '此申請無附件');

  // Requester, admin, or the applicant's direct manager can view
  if (user.role !== 'admin' && req.user_id !== user.id) {
    if (user.role === 'manager') {
      const applicant = await findUserByIdIncludeInactive(req.user_id);
      if (!applicant || applicant.manager_id !== user.id) {
        throw new AppError(403, '無權限查看此附件');
      }
    } else {
      throw new AppError(403, '無權限查看此附件');
    }
  }

  const filePath = resolveAttachmentPath(req.attachment_path);
  const mimeType = req.attachment_path.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
  return { filePath, mimeType };
}
