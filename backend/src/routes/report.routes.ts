import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate';
import { authMiddleware } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { db } from '../config/database';
import { getSettings } from '../repositories/systemSettings.repository';
import { deductLunchBreak } from '../utils/workingDays';
import { listDispatchDatesByUsers } from '../repositories/dispatchDates.repository';
import { listSchedulesByUsers } from '../repositories/dispatchSchedules.repository';
import { listCompMorningDatesByUsers } from '../repositories/compMorningDates.repository';
import { listCompMorningSchedulesByUsers } from '../repositories/compMorningSchedules.repository';

const router = Router();
router.use(authMiddleware, requireRole('admin', 'manager'));

function csvEscape(val: unknown): string {
  let s = val == null ? '' : String(val);
  // Normalize full-width / compatibility characters (e.g. ＝, ＋, －, ＠) when checking formula prefixes
  const normalized = s.normalize('NFKC');
  if (normalized.length > 0 && /^\s*[=+\-@\t\r\n]/.test(normalized) && !/^-?\d+(\.\d+)?$/.test(normalized.trim())) {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function toCSV(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map(r => r.map(csvEscape).join(',')).join('\n');
}

function toTaipeiMins(ts: string): number {
  const d = new Date(new Date(ts).toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
  return d.getHours() * 60 + d.getMinutes();
}

function fmtTime(ts: string): string {
  return new Date(ts).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' });
}

/** 產生 start~end 之間所有工作日（週一到週五）的日期字串陣列，格式 YYYY-MM-DD */
function workdaysInRange(start: string, end: string): string[] {
  const dates: string[] = [];
  // 使用 UTC 正午避免夏令時或時區造成的跨日問題
  const cur = new Date(start + 'T12:00:00Z');
  const last = new Date(end + 'T12:00:00Z');
  while (cur <= last) {
    const dow = cur.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const y = cur.getUTCFullYear();
      const mo = String(cur.getUTCMonth() + 1).padStart(2, '0');
      const d = String(cur.getUTCDate()).padStart(2, '0');
      dates.push(`${y}-${mo}-${d}`);
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

/** PostgreSQL DATE 欄位（字串或 Date 物件）統一轉為台北時區 YYYY-MM-DD */
function toDateStr(val: unknown): string {
  if (typeof val === 'string') return val.substring(0, 10);
  if (val instanceof Date) {
    return val.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  }
  return String(val).substring(0, 10);
}

/** PostgreSQL TIMESTAMPTZ → 台北時區日期字串 YYYY-MM-DD */
function tsToTaipeiDate(val: unknown): string {
  return new Date(val as string).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
}

const MAX_REPORT_RANGE_DAYS = 366;

function isValidDateRange(start: string, end: string): boolean {
  const s = new Date(start + 'T00:00:00Z').getTime();
  const e = new Date(end + 'T00:00:00Z').getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return false;
  const diffDays = Math.floor((e - s) / 86_400_000) + 1;
  return diffDays <= MAX_REPORT_RANGE_DAYS;
}

const rangeSchema = z.object({
  start: z.string().date('開始日期無效'),
  end: z.string().date('結束日期無效'),
  user_id: z.string().uuid().optional(),
  format: z.string().optional(),
}).refine((q) => isValidDateRange(q.start, q.end), {
  message: `日期區間無效或超過上限（最多 ${MAX_REPORT_RANGE_DAYS} 天）`,
});

// GET /api/v1/reports/attendance?start=&end=&user_id=&format=csv
router.get(
  '/attendance',
  validate({ query: rangeSchema }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { start, end, user_id } = req.query as { start: string; end: string; user_id?: string };

      const q = db('attendance_records as a')
        .join('users as u', 'a.user_id', 'u.id')
        .whereBetween('a.work_date', [start, end])
        .whereNull('u.deleted_at')
        .where('u.role', '!=', 'admin')
        .select(
          'u.id as user_id', 'u.employee_id', 'u.full_name', 'u.department',
          'u.track_attendance', 'u.is_special_dispatch',
          'a.work_date', 'a.clock_in', 'a.clock_out',
          'a.duration_mins', 'a.status', 'a.is_late',
        )
        .orderBy('a.work_date').orderBy('u.full_name');

      if (user_id) q.where('a.user_id', user_id);

      const [rows, settings] = await Promise.all([q, getSettings()]);

      const [sh, sm] = settings.work_start_time.split(':').map(Number);
      const workStartMins = sh * 60 + sm;
      const startMins = workStartMins + settings.late_tolerance_mins;
      const [eh, em] = settings.work_end_time.split(':').map(Number);
      const endMins = eh * 60 + em;
      const COMP_MORNING_START = 13 * 60 + 30; // 13:30

      // 補休早上：載入所有查詢期間的補休日期與週排程
      const allUserIds = [...new Set((rows as { user_id: string }[]).map(r => r.user_id))];
      const dispatchUserIds = [...new Set((rows as { user_id: string; is_special_dispatch: boolean }[])
        .filter(r => r.is_special_dispatch).map(r => r.user_id))];
      const [compMorningDateRows, compMorningScheduleRows, dispatchDateRows, dispatchScheduleRows] = await Promise.all([
        listCompMorningDatesByUsers(allUserIds, start, end),
        listCompMorningSchedulesByUsers(allUserIds),
        dispatchUserIds.length > 0 ? listDispatchDatesByUsers(dispatchUserIds, start, end) : Promise.resolve([]),
        dispatchUserIds.length > 0 ? listSchedulesByUsers(dispatchUserIds) : Promise.resolve([]),
      ]);
      // Set of `${user_id}_YYYY-MM-DD` for specific dates
      const compMorningDateSet = new Set(
        compMorningDateRows.map(r => `${r.user_id}_${toDateStr(r.work_date)}`),
      );
      // Map: user_id → Set<dow>
      const compMorningSchedMap = new Map<string, Set<number>>();
      for (const s of compMorningScheduleRows) {
        if (!compMorningSchedMap.has(s.user_id)) compMorningSchedMap.set(s.user_id, new Set());
        s.days_of_week.split(',').map(Number).forEach(d => compMorningSchedMap.get(s.user_id)!.add(d));
      }
      const isCompMorning = (userId: string, dateStr: string): boolean => {
        const key = `${userId}_${dateStr}`;
        if (compMorningDateSet.has(key)) return true;
        const dow = new Date(dateStr + 'T12:00:00Z').getUTCDay();
        return compMorningSchedMap.get(userId)?.has(dow) ?? false;
      };
      // 補休早上的上午工時補充（work_start 到 13:30，扣午休）
      const compMorningOffset = deductLunchBreak(workStartMins, COMP_MORNING_START);

      // 特約排程：dispatchDateMap: `${user_id}_YYYY-MM-DD` → clock_in_time | null
      const dispatchDateMap = new Map<string, string | null>();
      for (const d of dispatchDateRows) {
        dispatchDateMap.set(`${d.user_id}_${toDateStr(d.work_date)}`, d.clock_in_time);
      }
      // dispatchScheduleMap: user_id → Map<dow, clock_in_time>
      const dispatchScheduleMap = new Map<string, Map<number, string>>();
      for (const s of dispatchScheduleRows) {
        if (!dispatchScheduleMap.has(s.user_id)) dispatchScheduleMap.set(s.user_id, new Map());
        s.days_of_week.split(',').map(Number).forEach((d: number) => {
          dispatchScheduleMap.get(s.user_id)!.set(d, s.clock_in_time);
        });
      }
      // 取得特約員工某日的有效上班開始分鐘數；null 表示非預期出勤日（不計遲到）
      const getDispatchStartMins = (userId: string, dateStr: string): number | null => {
        const key = `${userId}_${dateStr}`;
        if (dispatchDateMap.has(key)) {
          const t = dispatchDateMap.get(key);
          if (t) {
            const [dh, dm] = t.split(':').map(Number);
            return dh * 60 + dm + settings.late_tolerance_mins;
          }
        }
        const dow = new Date(dateStr + 'T12:00:00Z').getUTCDay();
        const schedTime = dispatchScheduleMap.get(userId)?.get(dow);
        if (schedTime) {
          const [dh, dm] = schedTime.split(':').map(Number);
          return dh * 60 + dm + settings.late_tolerance_mins;
        }
        return null; // 非預期出勤日
      };

      type AttRow = {
        user_id: string; employee_id: string; full_name: string; department: string | null;
        track_attendance: boolean; is_special_dispatch: boolean;
        work_date: string; clock_in: string | null; clock_out: string | null;
        duration_mins: number | null; status: string; is_late: boolean;
        is_comp_morning: boolean;
        late_mins: number | null; early_leave_mins: number | null;
      };

      const enriched: AttRow[] = (rows as Omit<AttRow, 'late_mins' | 'early_leave_mins' | 'is_comp_morning'>[]).map(r => {
        const dateStr = toDateStr(r.work_date);
        const comp = isCompMorning(r.user_id, dateStr);
        let late_mins: number | null = null;
        let early_leave_mins: number | null = null;
        if (r.track_attendance !== false) {
          if (r.clock_in) {
            let effectiveStart: number | null;
            if (comp) {
              effectiveStart = COMP_MORNING_START + settings.late_tolerance_mins;
            } else if (r.is_special_dispatch) {
              effectiveStart = getDispatchStartMins(r.user_id, dateStr);
            } else {
              effectiveStart = startMins;
            }
            if (effectiveStart !== null) {
              const diff = toTaipeiMins(r.clock_in) - effectiveStart;
              if (diff > 0) late_mins = diff;
            }
          }
          if (r.clock_out && !comp) {
            const diff = endMins - toTaipeiMins(r.clock_out);
            if (diff > 0) early_leave_mins = diff;
          }
        }
        // Recompute duration from actual timestamps (deducting lunch break) + comp morning offset
        let duration_mins = r.duration_mins;
        if (r.clock_in && r.clock_out) {
          const actual = deductLunchBreak(toTaipeiMins(r.clock_in), toTaipeiMins(r.clock_out));
          const computed = actual > 0 ? actual : (r.duration_mins ?? 0);
          duration_mins = computed > 0 ? computed : r.duration_mins;
        }
        return { ...r, is_comp_morning: comp, duration_mins, late_mins, early_leave_mins };
      });

      if (req.query.format === 'csv') {
        // ── 全員 × 每個工作日 的 CSV ──
        const dates = workdaysInRange(start, end);

        // 取得所有員工（含被篩選的特定員工）
        const empQ = db('users').whereNull('deleted_at').where('role', '!=', 'admin').orderBy('department').orderBy('full_name')
          .select('id', 'employee_id', 'full_name', 'department', 'is_special_dispatch');
        if (user_id) empQ.where('id', user_id);
        const employees = await empQ as { id: string; employee_id: string; full_name: string; department: string | null; is_special_dispatch: boolean }[];

        // 取得特約人員的固定排程與個別例外日
        const dispatchUserIds = employees.filter(e => e.is_special_dispatch).map(e => e.id);
        const [dispatchRows, scheduleRows] = dispatchUserIds.length > 0
          ? await Promise.all([
              listDispatchDatesByUsers(dispatchUserIds, start, end),
              listSchedulesByUsers(dispatchUserIds),
            ])
          : [[], []];

        // dispatchExtraSet: 個別例外日 `${user_id}_YYYY-MM-DD`
        const dispatchExtraSet = new Set(dispatchRows.map(r => `${r.user_id}_${toDateStr(r.work_date)}`));

        // scheduleMap: user_id → Set<day_of_week>（0=日…6=六）
        const scheduleMap = new Map<string, Set<number>>();
        for (const s of scheduleRows) {
          if (!scheduleMap.has(s.user_id)) scheduleMap.set(s.user_id, new Set());
          s.days_of_week.split(',').map(Number).forEach(d => scheduleMap.get(s.user_id)!.add(d));
        }

        // 判斷某日是否為特約員工的出勤日（符合週幾排程 OR 個別例外日）
        const isDispatchDay = (userId: string, dateStr: string): boolean => {
          if (dispatchExtraSet.has(`${userId}_${dateStr}`)) return true;
          const dow = new Date(dateStr + 'T12:00:00Z').getUTCDay();
          return scheduleMap.get(userId)?.has(dow) ?? false;
        };

        // 建立 attendance map: `${user_id}_YYYY-MM-DD` → row
        const attMap = new Map<string, AttRow>();
        for (const r of enriched) {
          attMap.set(`${r.user_id}_${toDateStr(r.work_date)}`, r);
        }

        // 取得核准假單
        const leaveQ = db('leave_requests as lr')
          .join('leave_types as lt', 'lr.leave_type_id', 'lt.id')
          .where('lr.status', 'approved')
          .whereRaw("(lr.start_time AT TIME ZONE 'Asia/Taipei')::date <= ?", [end])
          .whereRaw("(lr.end_time AT TIME ZONE 'Asia/Taipei')::date >= ?", [start])
          .select('lr.user_id', 'lt.name_zh as leave_type', 'lr.start_time', 'lr.end_time', 'lr.duration_mins');
        if (user_id) leaveQ.where('lr.user_id', user_id);
        const leaveRows = await leaveQ as {
          user_id: string; leave_type: string;
          start_time: string; end_time: string; duration_mins: number | null;
        }[];

        // 建立 leave map: user_id → list of approved leaves
        const leaveMap = new Map<string, typeof leaveRows>();
        for (const lr of leaveRows) {
          if (!leaveMap.has(lr.user_id)) leaveMap.set(lr.user_id, []);
          leaveMap.get(lr.user_id)!.push(lr);
        }

        const headers = ['員工編號', '姓名', '部門', '日期', '狀態', '補休早上', '上班時間', '下班時間', '工時(分鐘)', '遲到(分鐘)', '早退(分鐘)', '請假類型', '請假時數(分鐘)'];
        const csvRows: unknown[][] = [];

        for (const date of dates) {
          for (const emp of employees) {
            // 特約人員：只顯示固定排程或例外日，其他日期略過
            if (emp.is_special_dispatch && !isDispatchDay(emp.id, date)) continue;

            const att = attMap.get(`${emp.id}_${date}`);
            const empLeaves = leaveMap.get(emp.id) ?? [];
            const dayLeave = empLeaves.find(lr => {
              const ls = tsToTaipeiDate(lr.start_time);
              const le = tsToTaipeiDate(lr.end_time);
              return date >= ls && date <= le;
            });

            let status: string;
            let clockIn = '', clockOut = '', durationMins: string | number = '', lateMins: string | number = '', earlyMins: string | number = '';
            let leaveType = '', leaveMins: string | number = '';
            let compMorningLabel = '';

            if (att) {
              status = '出勤';
              compMorningLabel = att.is_comp_morning ? '是' : '';
              clockIn = att.clock_in ? fmtTime(att.clock_in) : '';
              clockOut = att.clock_out ? fmtTime(att.clock_out) : '';
              durationMins = att.duration_mins ?? '';
              lateMins = att.late_mins ?? '';
              earlyMins = att.early_leave_mins ?? '';
              if (dayLeave) {
                leaveType = dayLeave.leave_type;
                leaveMins = dayLeave.duration_mins ?? '';
              }
            } else if (dayLeave) {
              status = '請假';
              leaveType = dayLeave.leave_type;
              leaveMins = dayLeave.duration_mins ?? '';
            } else {
              status = '缺勤';
            }

            csvRows.push([
              emp.employee_id, emp.full_name, emp.department ?? '',
              date, status, compMorningLabel, clockIn, clockOut, durationMins, lateMins, earlyMins,
              leaveType, leaveMins,
            ]);
          }
        }

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="attendance_${start}_${end}.csv"`);
        return res.send('\uFEFF' + toCSV(headers, csvRows));
      }

      res.json(enriched);
    } catch (e) { next(e); }
  },
);

// GET /api/v1/reports/leave-summary?start=&end=&user_id=&leave_type_id=&format=csv
router.get(
  '/leave-summary',
  validate({
    query: z.object({
      start: z.string().date('開始日期無效'),
      end: z.string().date('結束日期無效'),
      user_id: z.string().uuid().optional(),
      leave_type_id: z.string().uuid().optional(),
      format: z.string().optional(),
    }).refine((q) => isValidDateRange(q.start, q.end), {
      message: `日期區間無效或超過上限（最多 ${MAX_REPORT_RANGE_DAYS} 天）`,
    }),
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { start, end, user_id, leave_type_id } = req.query as {
        start: string; end: string; user_id?: string; leave_type_id?: string;
      };

      const q = db('leave_requests as lr')
        .join('users as u', 'lr.user_id', 'u.id')
        .join('leave_types as lt', 'lr.leave_type_id', 'lt.id')
        .whereNull('u.deleted_at')
        .whereRaw("(lr.start_time AT TIME ZONE 'Asia/Taipei')::date <= ?", [end])
        .whereRaw("(lr.end_time AT TIME ZONE 'Asia/Taipei')::date >= ?", [start])
        .select(
          'u.full_name', 'u.department',
          'lt.name_zh as leave_type',
          'lr.start_time', 'lr.end_time',
          'lr.duration_mins', 'lr.status', 'lr.reason',
        )
        .orderBy('lr.start_time').orderBy('u.full_name');

      if (user_id) q.where('lr.user_id', user_id);
      if (leave_type_id) q.where('lr.leave_type_id', leave_type_id);

      const rows = await q;

      if (req.query.format === 'csv') {
        const headers = ['姓名', '部門', '假別', '開始', '結束', '時數(分鐘)', '狀態', '原因'];
        const csvRows = rows.map((r: Record<string, unknown>) => [
          r.full_name,
          r.department ?? '',
          r.leave_type,
          new Date(r.start_time as string).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }),
          new Date(r.end_time as string).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }),
          r.duration_mins ?? '',
          r.status,
          r.reason ?? '',
        ]);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="leave_${start}_${end}.csv"`);
        return res.send('\uFEFF' + toCSV(headers, csvRows));
      }

      res.json(rows);
    } catch (e) { next(e); }
  },
);

// GET /api/v1/reports/monthly-summary?year=2026&month=4
router.get(
  '/monthly-summary',
  validate({
    query: z.object({
      year: z.string().regex(/^\d{4}$/).refine((v) => Number(v) >= 2000 && Number(v) <= 2100, '年份無效'),
      month: z.string().regex(/^\d{1,2}$/).refine((v) => Number(v) >= 1 && Number(v) <= 12, '月份無效'),
      format: z.string().optional(),
    }),
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { year, month } = req.query as { year: string; month: string };
      const y = parseInt(year);
      const m = parseInt(month);
      const start = `${year}-${String(m).padStart(2, '0')}-01`;
      const lastDay = new Date(y, m, 0).getDate();
      const end = `${year}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

      const [leaveTypes, employees, settings] = await Promise.all([
        db('leave_types').where('is_active', true).orderBy('name_zh').select('id', 'name_zh'),
        db('users').whereNull('deleted_at').where('role', '!=', 'admin').orderBy('department').orderBy('full_name').select('id', 'employee_id', 'full_name', 'department', 'track_attendance'),
        getSettings(),
      ]);

      const [attRows, leaveRows] = await Promise.all([
        db('attendance_records as a')
          .join('users as u', 'a.user_id', 'u.id')
          .whereNull('u.deleted_at')
          .where('u.role', '!=', 'admin')
          .whereBetween('a.work_date', [start, end])
          .select('a.user_id', 'a.work_date', 'a.clock_in', 'a.clock_out', 'u.is_special_dispatch'),
        db('leave_requests as lr')
          .join('users as u', 'lr.user_id', 'u.id')
          .whereNull('u.deleted_at')
          .where('u.role', '!=', 'admin')
          .where('lr.status', 'approved')
          .whereRaw("(lr.start_time AT TIME ZONE 'Asia/Taipei')::date <= ?", [end])
          .whereRaw("(lr.end_time AT TIME ZONE 'Asia/Taipei')::date >= ?", [start])
          .select('lr.user_id', 'lr.leave_type_id', 'lr.duration_mins'),
      ]);

      const [sh, sm] = settings.work_start_time.split(':').map(Number);
      const workStartMins = sh * 60 + sm;
      const startMins = workStartMins + settings.late_tolerance_mins;
      const [eh, em] = settings.work_end_time.split(':').map(Number);
      const endMins = eh * 60 + em;
      const COMP_MORNING_START = 13 * 60 + 30;

      const allAttUserIds = [...new Set((attRows as { user_id: string }[]).map(r => r.user_id))];
      const dispatchAttUserIds = [...new Set((attRows as { user_id: string; is_special_dispatch: boolean }[])
        .filter(r => r.is_special_dispatch).map(r => r.user_id))];

      const [mCompMorningDateRows, mCompMorningScheduleRows, mDispatchDateRows, mDispatchScheduleRows] = await Promise.all([
        allAttUserIds.length > 0 ? listCompMorningDatesByUsers(allAttUserIds, start, end) : Promise.resolve([]),
        allAttUserIds.length > 0 ? listCompMorningSchedulesByUsers(allAttUserIds) : Promise.resolve([]),
        dispatchAttUserIds.length > 0 ? listDispatchDatesByUsers(dispatchAttUserIds, start, end) : Promise.resolve([]),
        dispatchAttUserIds.length > 0 ? listSchedulesByUsers(dispatchAttUserIds) : Promise.resolve([]),
      ]);

      const mCompMorningDateSet = new Set(
        mCompMorningDateRows.map((r: { user_id: string; work_date: unknown }) => `${r.user_id}_${toDateStr(r.work_date)}`),
      );
      const mCompMorningSchedMap = new Map<string, Set<number>>();
      for (const s of mCompMorningScheduleRows as { user_id: string; days_of_week: string }[]) {
        if (!mCompMorningSchedMap.has(s.user_id)) mCompMorningSchedMap.set(s.user_id, new Set());
        s.days_of_week.split(',').map(Number).forEach(d => mCompMorningSchedMap.get(s.user_id)!.add(d));
      }
      const mIsCompMorning = (userId: string, dateStr: string): boolean => {
        if (mCompMorningDateSet.has(`${userId}_${dateStr}`)) return true;
        const dow = new Date(dateStr + 'T12:00:00Z').getUTCDay();
        return mCompMorningSchedMap.get(userId)?.has(dow) ?? false;
      };

      const mDispatchDateMap = new Map<string, string | null>();
      for (const d of mDispatchDateRows as { user_id: string; work_date: unknown; clock_in_time: string | null }[]) {
        mDispatchDateMap.set(`${d.user_id}_${toDateStr(d.work_date)}`, d.clock_in_time);
      }
      const mDispatchScheduleMap = new Map<string, Map<number, string>>();
      for (const s of mDispatchScheduleRows as { user_id: string; days_of_week: string; clock_in_time: string }[]) {
        if (!mDispatchScheduleMap.has(s.user_id)) mDispatchScheduleMap.set(s.user_id, new Map());
        s.days_of_week.split(',').map(Number).forEach(d => mDispatchScheduleMap.get(s.user_id)!.set(d, s.clock_in_time));
      }
      const mGetDispatchStartMins = (userId: string, dateStr: string): number | null => {
        const key = `${userId}_${dateStr}`;
        if (mDispatchDateMap.has(key)) {
          const t = mDispatchDateMap.get(key);
          if (t) { const [dh, dm] = t.split(':').map(Number); return dh * 60 + dm + settings.late_tolerance_mins; }
        }
        const dow = new Date(dateStr + 'T12:00:00Z').getUTCDay();
        const schedTime = mDispatchScheduleMap.get(userId)?.get(dow);
        if (schedTime) { const [dh, dm] = schedTime.split(':').map(Number); return dh * 60 + dm + settings.late_tolerance_mins; }
        return null;
      };

      type EmpStat = {
        employee_id: string;
        full_name: string;
        department: string | null;
        attend_days: number;
        late_count: number;
        late_mins: number;
        early_count: number;
        early_mins: number;
        leaves: Record<string, { count: number; mins: number }>;
      };

      const trackMap = new Map<string, boolean>(
        (employees as { id: string; track_attendance: boolean }[]).map(e => [e.id, e.track_attendance !== false]),
      );

      const empMap = new Map<string, EmpStat>(
        (employees as { id: string; employee_id: string; full_name: string; department: string | null }[]).map(e => [e.id, {
          employee_id: e.employee_id,
          full_name: e.full_name,
          department: e.department,
          attend_days: 0,
          late_count: 0,
          late_mins: 0,
          early_count: 0,
          early_mins: 0,
          leaves: {},
        }]),
      );

      for (const r of attRows as { user_id: string; work_date: unknown; clock_in: string | null; clock_out: string | null; is_special_dispatch: boolean }[]) {
        const emp = empMap.get(r.user_id);
        if (!emp) continue;
        emp.attend_days++;
        if (trackMap.get(r.user_id) !== false) {
          const dateStr = toDateStr(r.work_date);
          const comp = mIsCompMorning(r.user_id, dateStr);
          if (r.clock_in) {
            let effectiveStart: number | null;
            if (comp) {
              effectiveStart = COMP_MORNING_START + settings.late_tolerance_mins;
            } else if (r.is_special_dispatch) {
              effectiveStart = mGetDispatchStartMins(r.user_id, dateStr);
            } else {
              effectiveStart = startMins;
            }
            if (effectiveStart !== null) {
              const diff = toTaipeiMins(r.clock_in) - effectiveStart;
              if (diff > 0) { emp.late_count++; emp.late_mins += diff; }
            }
          }
          if (r.clock_out && !comp) {
            const diff = endMins - toTaipeiMins(r.clock_out);
            if (diff > 0) { emp.early_count++; emp.early_mins += diff; }
          }
        }
      }

      for (const r of leaveRows as { user_id: string; leave_type_id: string; duration_mins: number | null }[]) {
        const emp = empMap.get(r.user_id);
        if (!emp) continue;
        if (!emp.leaves[r.leave_type_id]) emp.leaves[r.leave_type_id] = { count: 0, mins: 0 };
        emp.leaves[r.leave_type_id].count++;
        emp.leaves[r.leave_type_id].mins += r.duration_mins ?? 0;
      }

      const typedLeaveTypes = leaveTypes as { id: string; name_zh: string }[];

      const result = [...empMap.values()].map(emp => ({
        employee_id: emp.employee_id,
        full_name: emp.full_name,
        department: emp.department,
        attend_days: emp.attend_days,
        late_count: emp.late_count,
        late_mins: emp.late_mins,
        early_count: emp.early_count,
        early_mins: emp.early_mins,
        leaves: typedLeaveTypes.map(lt => ({
          leave_type_id: lt.id,
          leave_type: lt.name_zh,
          count: emp.leaves[lt.id]?.count ?? 0,
          mins: emp.leaves[lt.id]?.mins ?? 0,
        })),
      }));

      if (req.query.format === 'csv') {
        const leaveHeaders = typedLeaveTypes.flatMap(lt => [`${lt.name_zh}(次)`, `${lt.name_zh}(分鐘)`]);
        const headers = ['員工編號', '姓名', '部門', '出勤天數', '遲到次數', '遲到(分鐘)', '早退次數', '早退(分鐘)', ...leaveHeaders];
        const csvRows = result.map(emp => {
          const leaveCols = emp.leaves.flatMap(l => [l.count, l.mins]);
          return [emp.employee_id, emp.full_name, emp.department ?? '', emp.attend_days, emp.late_count, emp.late_mins, emp.early_count, emp.early_mins, ...leaveCols];
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="monthly_${year}_${String(m).padStart(2, '0')}.csv"`);
        return res.send('\uFEFF' + toCSV(headers, csvRows));
      }

      res.json({ leave_types: typedLeaveTypes, rows: result });
    } catch (e) { next(e); }
  },
);

export default router;
