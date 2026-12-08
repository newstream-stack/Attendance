import { Link } from 'react-router-dom'
import {
  CalendarPlus,
  Timer,
  MapPin,
  FilePlus2,
  ArrowUpRight,
  BellRing,
  CalendarDays,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ClockInCard } from '@/components/shared/ClockInCard'
import { useLeaveBalances, usePendingApprovals } from '@/api/leave.api'
import { usePendingOvertimeApprovals } from '@/api/overtime.api'

function fmtMins(mins: number) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

function getGreeting() {
  const h = Number(
    new Date().toLocaleTimeString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Taipei' })
  )
  if (h < 12) return '早安'
  if (h < 18) return '午安'
  return '晚安'
}

function BalanceBar({ used, total }: { used: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0
  return (
    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
      <div
        className={`h-full rounded-full transition-all duration-300 ${
          pct > 80
            ? 'bg-gradient-to-r from-rose-500 to-red-500'
            : 'bg-gradient-to-r from-indigo-500 to-violet-500'
        }`}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

const quickActions = [
  { label: '請假申請', desc: '提交休假單', to: '/leave/apply', icon: CalendarPlus, tone: 'bg-indigo-50 text-indigo-600' },
  { label: '加班申請', desc: '登記加班或轉補休', to: '/overtime/apply', icon: Timer, tone: 'bg-violet-50 text-violet-600' },
  { label: '外出登記', desc: '公出或出差報備', to: '/outing', icon: MapPin, tone: 'bg-sky-50 text-sky-600' },
  { label: '補打卡申請', desc: '漏打卡補登', to: '/makeup-punch/apply', icon: FilePlus2, tone: 'bg-amber-50 text-amber-600' },
]

export default function DashboardPage() {
  const { user } = useAuth()
  const { data: balances = [] } = useLeaveBalances(new Date().getFullYear())
  const { data: pending = [] } = usePendingApprovals()
  const { data: pendingOT = [] } = usePendingOvertimeApprovals()

  const leaveCards = balances
    .filter((b) => b.leave_type)
    .map((b) => {
      const total = b.allocated_mins + b.carried_mins + b.adjusted_mins
      const remaining = total - b.used_mins
      return { ...b, total, remaining }
    })

  const totalPending = pending.length + pendingOT.length

  return (
    <div className="space-y-5 lg:space-y-6">
      {/* Greeting header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-1">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            {getGreeting()}，{user?.fullName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            今日出勤狀態、假期餘額與常用功能總覽
          </p>
        </div>
      </div>

      {/* Mobile-first: ClockInCard sits right at the top on phones for 1-tap punch */}
      <div className="lg:hidden">
        <ClockInCard />
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        {quickActions.map((act) => {
          const Icon = act.icon
          return (
            <Link
              key={act.to}
              to={act.to}
              className="group flex items-center gap-2.5 sm:gap-3 rounded-xl border border-slate-200/80 bg-white p-3 sm:p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-indigo-200 hover:shadow-md active:scale-[0.98] transition-all"
            >
              <div className={`flex h-9 w-9 sm:h-10 sm:w-10 flex-shrink-0 items-center justify-center rounded-xl ${act.tone}`}>
                <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-800 group-hover:text-indigo-700 transition-colors">
                  {act.label}
                </div>
                <div className="text-[11px] sm:text-xs text-slate-400 truncate">{act.desc}</div>
              </div>
              <ArrowUpRight className="hidden sm:block h-4 w-4 text-slate-300 group-hover:text-indigo-500 transition-colors flex-shrink-0" />
            </Link>
          )
        })}
      </div>

      {/* Main widgets grid */}
      <div className="grid grid-cols-1 gap-3.5 sm:gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="hidden lg:block">
          <ClockInCard />
        </div>

        {/* Leave balance cards */}
        {leaveCards.length > 0 ? leaveCards.map((b) => (
          <Link key={b.id} to="/leave/balances" className="block group">
            <Card className="h-full hover:border-indigo-200 hover:shadow-md transition-all">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold text-slate-600 flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600 group-hover:bg-indigo-50 group-hover:text-indigo-600 transition-colors">
                      <CalendarDays className="h-4 w-4" />
                    </span>
                    {b.leave_type?.name_zh}
                  </CardTitle>
                  <ArrowUpRight className="h-4 w-4 text-slate-300 group-hover:text-indigo-500 transition-colors" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1.5">
                  <p className="text-3xl font-bold tabular-nums text-slate-900">{fmtMins(b.remaining)}</p>
                  <span className="text-xs text-slate-400">剩餘</span>
                </div>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  已用 {fmtMins(b.used_mins)} / 總計 {fmtMins(b.total)}
                </p>
                <BalanceBar used={b.used_mins} total={b.total} />
              </CardContent>
            </Card>
          </Link>
        )) : (
          <Link to="/leave/balances" className="block group">
            <Card className="h-full hover:border-indigo-200 hover:shadow-md transition-all">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold text-slate-600 flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                    <CalendarDays className="h-4 w-4" />
                  </span>
                  假期餘額
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold text-slate-900">—</p>
                <p className="text-xs text-slate-400 mt-1">尚未配發假別額度</p>
              </CardContent>
            </Card>
          </Link>
        )}

        {/* Pending approvals (admin/manager only) */}
        {(user?.role === 'admin' || user?.role === 'manager') && (
          <Link to="/leave/approvals" className="block group">
            <Card
              className={`h-full transition-all hover:shadow-md ${
                totalPending > 0
                  ? 'border-amber-200/90 bg-gradient-to-br from-white to-amber-50/40'
                  : 'hover:border-indigo-200'
              }`}
            >
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold text-slate-600 flex items-center gap-2">
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-lg ${
                        totalPending > 0
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <BellRing className="h-4 w-4" />
                    </span>
                    待審核事項
                  </CardTitle>
                  <ArrowUpRight className="h-4 w-4 text-slate-300 group-hover:text-amber-600 transition-colors" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1.5">
                  <p className="text-3xl font-bold tabular-nums text-slate-900">{totalPending}</p>
                  <span className="text-xs text-slate-400">件待處理</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  請假 {pending.length} 件・加班 {pendingOT.length} 件
                </p>
              </CardContent>
            </Card>
          </Link>
        )}
      </div>
    </div>
  )
}
