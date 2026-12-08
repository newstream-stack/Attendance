import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { DataTable, Column } from '@/components/shared/DataTable'
import { useAttendanceHistory, AttendanceRecord } from '@/api/attendance.api'

function toTaipeiTime(iso: string) {
  return new Date(iso).toLocaleTimeString('zh-TW', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei',
  })
}

function formatDuration(mins: number | null) {
  if (mins == null) return '—'
  return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

function formatOffMins(mins: number | null) {
  if (mins == null) return null
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}時${m > 0 ? `${m}分` : ''}` : `${m}分`
}

function defaultRange() {
  const fmt = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
  const end = new Date()
  const start = new Date()
  start.setDate(end.getDate() - 6)
  return { start: fmt(start), end: fmt(end) }
}

function currentMonthRange() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }))
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const lastDay = String(new Date(y, now.getMonth() + 1, 0).getDate()).padStart(2, '0')
  return { start: `${y}-${m}-01`, end: `${y}-${m}-${lastDay}` }
}

export default function AttendanceHistoryPage() {
  const def = defaultRange()
  const [start, setStart] = useState(def.start)
  const [end, setEnd] = useState(def.end)
  const [query, setQuery] = useState(def)

  const { data: records = [], isLoading } = useAttendanceHistory(query.start, query.end)

  const applyPreset = (r: { start: string; end: string }) => {
    setStart(r.start)
    setEnd(r.end)
    setQuery(r)
  }

  const columns: Column<AttendanceRecord>[] = [
    { key: 'work_date', header: '日期', sortable: true, render: (r) => new Date(r.work_date).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }) },
    {
      key: 'clock_in', header: '上班',
      render: (r) => <span className="tabular-nums">{toTaipeiTime(r.clock_in)}</span>,
    },
    {
      key: 'clock_out', header: '下班',
      render: (r) => <span className="tabular-nums">{r.clock_out ? toTaipeiTime(r.clock_out) : '—'}</span>,
    },
    {
      key: 'duration_mins', header: '工時',
      render: (r) => <span className="tabular-nums">{formatDuration(r.duration_mins)}</span>,
    },
    {
      key: 'status', header: '狀態',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'is_late', header: '遲到/早退',
      render: (r) => {
        const late = r.late_mins != null && r.late_mins > 0 ? formatOffMins(r.late_mins) : null
        const early = r.early_leave_mins != null && r.early_leave_mins > 0 ? formatOffMins(r.early_leave_mins) : null
        if (!late && !early) return <span className="text-slate-400">—</span>
        return (
          <div className="flex flex-wrap justify-end md:justify-start gap-1">
            {late && (
              <span className="inline-flex items-center rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-xs font-medium text-red-700 whitespace-nowrap">
                遲到 {late}
              </span>
            )}
            {early && (
              <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-medium text-amber-700 whitespace-nowrap">
                早退 {early}
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'ip_address', header: 'IP',
      render: (r) => <span className="text-xs text-slate-400 tabular-nums">{r.ip_address ?? '—'}</span>,
    },
  ]

  return (
    <div className="space-y-4">
      <h1 className="text-xl sm:text-2xl font-bold text-slate-900">打卡記錄</h1>

      <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap gap-3 items-end">
          <div className="flex flex-col gap-1 lg:w-40">
            <label className="text-xs font-medium text-slate-500">開始日期</label>
            <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1 lg:w-40">
            <label className="text-xs font-medium text-slate-500">結束日期</label>
            <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
          <div className="grid grid-cols-3 sm:flex gap-2">
            <Button className="h-11 sm:h-10" onClick={() => setQuery({ start, end })}>查詢</Button>
            <Button variant="outline" className="h-11 sm:h-10" onClick={() => applyPreset(defaultRange())}>近 7 天</Button>
            <Button variant="outline" className="h-11 sm:h-10" onClick={() => applyPreset(currentMonthRange())}>本月</Button>
          </div>
        </div>
      </div>

      <DataTable
        data={records as unknown as Record<string, unknown>[]}
        columns={columns as Column<Record<string, unknown>>[]}
        emptyText={isLoading ? '載入中...' : '此區間無打卡紀錄'}
      />
    </div>
  )
}
