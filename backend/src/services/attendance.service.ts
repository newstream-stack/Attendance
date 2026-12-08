import { db } from '../config/database';
import { findAllowedIpByAddress } from '../repositories/allowedIp.repository';
import {
  findTodayRecord, listRecords, listAllRecords,
} from '../repositories/attendance.repository';
import { getSettings } from '../repositories/systemSettings.repository';
import { findUserById } from '../repositories/user.repository';
import { findDispatchDateByDate, listDispatchDatesByUsers } from '../repositories/dispatchDates.repository';
import { listSchedules } from '../repositories/dispatchSchedules.repository';
import { findCompMorningDateByDate, listCompMorningDatesByRange } from '../repositories/compMorningDates.repository';
import { listCompMorningSchedules } from '../repositories/compMorningSchedules.repository';
import { deductLunchBreak } from '../utils/workingDays';
import { AppError } from '../middleware/errorHandler';
import { AttendanceRecord } from '../types';

const COMP_MORNING_START_MINS = 13 * 60 + 30; // 13:30

function getTaipeiDateString(date: Date = new Date()): string {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }); // YYYY-MM-DD
}

function toDateStr(val: unknown): string {
  if (val instanceof Date) {
    return val.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  }
  return String(val).slice(0, 10);
}

function toTaipeiMinutes(ts: Date | string): number {
  const d = new Date(new Date(ts).toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
  return d.getHours() * 60 + d.getMinutes();
}

/** 補休早上的上午工時（work_start_time 到 13:30，扣午休）*/
function compMorningOffsetMins(workStartTime: string): number {
  const [sh, sm] = workStartTime.split(':').map(Number);
  return deductLunchBreak(sh * 60 + sm, COMP_MORNING_START_MINS);
}

function recomputeDuration(
  record: { clock_in: Date | string; clock_out: Date | string | null; duration_mins: number | null },
  isCompMorning = false,
  workStartTime = '08:30',
) {
  if (!record.clock_out) return record.duration_mins;
  const startMins = toTaipeiMinutes(record.clock_in);
  const endMins = toTaipeiMinutes(record.clock_out);
  const actual = deductLunchBreak(startMins, endMins);
  const base = actual > 0 ? actual : (record.duration_mins ?? 0);
  return base > 0 ? base : record.duration_mins;
}

export async function clockInService(userId: string, ipAddress: string) {
  // IP whitelist check
  const allowed = await findAllowedIpByAddress(ipAddress);
  if (!allowed) throw new AppError(403, `此 IP（${ipAddress}）不允許打卡`);

  const now = new Date();
  const workDate = getTaipeiDateString(now);
  const existing = await findTodayRecord(userId, workDate);
  if (existing) throw new AppError(409, '今日已打卡上班');

  // Late detection: compare current Taipei time against expected start time + tolerance
  const [user, settings] = await Promise.all([findUserById(userId), getSettings()]);
  const taipeiNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
  const nowMins = taipeiNow.getHours() * 60 + taipeiNow.getMinutes();

  let startMins: number;

  // 補休早上：特定日期 → 週排程 → 其他規則，13:30 起算
  const [compMorning, compMorningSchedules] = await Promise.all([
    findCompMorningDateByDate(userId, workDate),
    listCompMorningSchedules(userId),
  ]);
  const todayDowForComp = taipeiNow.getDay();
  const compMorningBySchedule = compMorningSchedules.find(
    s => s.days_of_week.split(',').map(Number).includes(todayDowForComp),
  );
  if (compMorning || compMorningBySchedule) {
    startMins = COMP_MORNING_START_MINS + settings.late_tolerance_mins;
  } else if (user?.is_special_dispatch) {
    // 1. 優先查個別例外日的時間
    const dispatchDate = await findDispatchDateByDate(userId, workDate);
    if (dispatchDate?.clock_in_time) {
      const [dh, dm] = dispatchDate.clock_in_time.split(':').map(Number);
      startMins = dh * 60 + dm + settings.late_tolerance_mins;
    } else {
      // 2. Fallback：查固定排程中今天是週幾的時間
      const todayDow = taipeiNow.getDay();
      const schedules = await listSchedules(userId);
      const matched = schedules.find(s => s.days_of_week.split(',').map(Number).includes(todayDow));
      if (matched) {
        const [dh, dm] = matched.clock_in_time.split(':').map(Number);
        startMins = dh * 60 + dm + settings.late_tolerance_mins;
      } else {
        // 非預期出勤日 → 不計遲到
        startMins = nowMins + 1;
      }
    }
  } else {
    const [sh, sm] = settings.work_start_time.split(':').map(Number);
    startMins = sh * 60 + sm + settings.late_tolerance_mins;
  }

  const isLate = (user?.track_attendance !== false) && nowMins > startMins;

  // Serialize concurrent mobile double-taps per (user, workDate) without schema changes
  return db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`clockin:${userId}:${workDate}`]);
    const dup = await trx<AttendanceRecord>('attendance_records')
      .where({ user_id: userId, work_date: workDate })
      .whereIn('status', ['active', 'completed'])
      .first();
    if (dup) throw new AppError(409, '今日已打卡上班');

    const [record] = await trx<AttendanceRecord>('attendance_records')
      .insert({
        user_id: userId,
        clock_in: now,
        work_date: workDate,
        status: 'active',
        ip_address: ipAddress,
        is_late: isLate,
      })
      .returning('*');
    return record;
  });
}

export async function clockOutService(userId: string, ipAddress: string) {
  const allowed = await findAllowedIpByAddress(ipAddress);
  if (!allowed) throw new AppError(403, `此 IP（${ipAddress}）不允許打卡`);

  const workDate = getTaipeiDateString();

  return db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`clockin:${userId}:${workDate}`]);
    const record = await findTodayRecord(userId, workDate, trx);

    if (!record) throw new AppError(404, '找不到今日打卡紀錄');
    if (record.status === 'completed') throw new AppError(409, '今日已打卡下班');

    const now = new Date();
    if (getTaipeiDateString(now) !== workDate) {
      throw new AppError(409, '已跨日，請重新確認打卡狀態或使用補打卡申請');
    }
    if (now.getTime() < new Date(record.clock_in).getTime()) {
      throw new AppError(409, '下班時間不得早於上班時間');
    }

    const startMins = toTaipeiMinutes(record.clock_in);
    const endMins = toTaipeiMinutes(now);
    const durationMins = deductLunchBreak(startMins, endMins);

    const [updated] = await trx<AttendanceRecord>('attendance_records')
      .where({ id: record.id, status: 'active' })
      .update({
        clock_out: now,
        duration_mins: durationMins,
        status: 'completed',
        updated_at: trx.fn.now(),
      })
      .returning('*');

    if (!updated) throw new AppError(409, '今日已打卡下班');
    return updated;
  });
}

export async function getTodayRecord(userId: string) {
  const workDate = getTaipeiDateString();
  const record = await findTodayRecord(userId, workDate);
  if (!record) return record;

  const [settings, compMorning, compMorningSchedules] = await Promise.all([
    getSettings(),
    findCompMorningDateByDate(userId, workDate),
    listCompMorningSchedules(userId),
  ]);

  const taipeiNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
  const todayDow = taipeiNow.getDay();
  const isCompMorning = !!(compMorning || compMorningSchedules.find(
    s => s.days_of_week.split(',').map(Number).includes(todayDow),
  ));

  return {
    ...record,
    is_comp_morning: isCompMorning,
    duration_mins: recomputeDuration(record, isCompMorning, settings.work_start_time),
  };
}

export async function getMyHistory(userId: string, startDate: string, endDate: string) {
  const [records, settings, user, compMorningRows, compMorningSchedules] = await Promise.all([
    listRecords(userId, startDate, endDate),
    getSettings(),
    findUserById(userId),
    listCompMorningDatesByRange(userId, startDate, endDate),
    listCompMorningSchedules(userId),
  ]);

  const trackAttendance = user?.track_attendance !== false;
  const isSpecialDispatch = !!user?.is_special_dispatch;

  const [dispatchDateRows, dispatchScheduleRows] = isSpecialDispatch
    ? await Promise.all([listDispatchDatesByUsers([userId], startDate, endDate), listSchedules(userId)])
    : [[], []];

  const dispatchDateMap = new Map<string, string | null>();
  for (const d of dispatchDateRows) {
    dispatchDateMap.set(toDateStr(d.work_date), d.clock_in_time);
  }
  const dispatchSchedMap = new Map<number, string>();
  for (const s of dispatchScheduleRows) {
    s.days_of_week.split(',').map(Number).forEach((dow: number) => {
      dispatchSchedMap.set(dow, s.clock_in_time);
    });
  }

  const compMorningSet = new Set(compMorningRows.map(r => toDateStr(r.work_date)));

  const isCompMorningDay = (dateStr: string): boolean => {
    if (compMorningSet.has(dateStr)) return true;
    const dow = new Date(dateStr + 'T12:00:00Z').getUTCDay();
    return compMorningSchedules.some(s => s.days_of_week.split(',').map(Number).includes(dow));
  };

  const getDispatchStartMins = (dateStr: string): number | null => {
    if (dispatchDateMap.has(dateStr)) {
      const t = dispatchDateMap.get(dateStr);
      if (t) {
        const [dh, dm] = t.split(':').map(Number);
        return dh * 60 + dm + settings.late_tolerance_mins;
      }
    }
    const dow = new Date(dateStr + 'T12:00:00Z').getUTCDay();
    const schedTime = dispatchSchedMap.get(dow);
    if (schedTime) {
      const [dh, dm] = schedTime.split(':').map(Number);
      return dh * 60 + dm + settings.late_tolerance_mins;
    }
    return null;
  };

  const [sh, sm] = settings.work_start_time.split(':').map(Number);
  const defaultStartMins = sh * 60 + sm + settings.late_tolerance_mins;
  const [eh, em] = settings.work_end_time.split(':').map(Number);
  const endMins = eh * 60 + em;

  return records.map((r) => {
    const dateStr = toDateStr(r.work_date);
    const isComp = isCompMorningDay(dateStr);
    let late_mins: number | null = null;
    let early_leave_mins: number | null = null;

    if (trackAttendance) {
      const clockInMins = toTaipeiMinutes(r.clock_in);
      let effectiveStartMins: number | null;
      if (isComp) {
        effectiveStartMins = COMP_MORNING_START_MINS + settings.late_tolerance_mins;
      } else if (isSpecialDispatch) {
        effectiveStartMins = getDispatchStartMins(dateStr);
      } else {
        effectiveStartMins = defaultStartMins;
      }
      if (effectiveStartMins !== null) {
        const lateOffset = clockInMins - effectiveStartMins;
        late_mins = lateOffset > 0 ? lateOffset : null;
      }

      if (r.clock_out && !isComp) {
        const diff = endMins - toTaipeiMinutes(r.clock_out);
        early_leave_mins = diff > 0 ? diff : null;
      }
    }

    return {
      ...r,
      is_comp_morning: isComp,
      duration_mins: recomputeDuration(r, isComp, settings.work_start_time),
      late_mins,
      early_leave_mins,
    };
  });
}

export async function getAllHistory(startDate: string, endDate: string) {
  const records = await listAllRecords(startDate, endDate);
  return records.map((r) => ({ ...r, duration_mins: recomputeDuration(r) }));
}
