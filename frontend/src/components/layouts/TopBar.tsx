import { useLocation } from 'react-router-dom'
import { Menu, Calendar } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { NotificationBell } from '@/components/shared/NotificationBell'

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': '儀表板',
  '/attendance/history': '打卡記錄',
  '/leave/apply': '請假申請',
  '/leave/history': '我的假期',
  '/leave/balances': '假期餘額',
  '/leave/approvals': '待審核（請假）',
  '/leave/proxy-review': '代理人確認',
  '/overtime/apply': '加班申請',
  '/overtime/approvals': '待審核（加班）',
  '/outing': '外出單',
  '/makeup-punch/apply': '補打卡申請',
  '/makeup-punch/history': '補打卡記錄',
  '/holidays': '年度假期月曆',
  '/proxy': '代理人設定',
  '/change-password': '修改密碼',
  '/admin/users': '員工管理',
  '/admin/departments': '部門管理',
  '/admin/allowed-ips': '打卡 IP 管理',
  '/admin/leave-types': '假別設定',
  '/admin/annual-leave': '年假管理',
  '/admin/comp-leave': '補休管理',
  '/admin/outings': '外出記錄',
  '/admin/makeup-punch/review': '補打卡審核',
  '/admin/makeup-punch/rules': '補打卡規則',
  '/admin/public-holidays': '公假管理',
  '/admin/system-settings': '系統設定',
  '/admin/reports': '出勤報表',
}

const ROLE_BADGE: Record<'admin' | 'manager' | 'employee', string> = {
  admin: '管理員',
  manager: '主管',
  employee: '員工',
}

interface TopBarProps {
  onMenuClick: () => void
}

export default function TopBar({ onMenuClick }: TopBarProps) {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const title = PAGE_TITLES[pathname] ?? '出缺勤系統'

  const todayLabel = new Date().toLocaleDateString('zh-TW', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'Asia/Taipei',
  })

  return (
    <header
      className="sticky top-0 z-20 flex h-14 lg:h-16 items-center justify-between border-b border-slate-200/80 bg-white/90 backdrop-blur-md px-3.5 md:px-6"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="flex items-center gap-3 min-w-0">
        <Button variant="ghost" size="icon" className="lg:hidden -ml-1" onClick={onMenuClick}>
          <Menu className="h-5 w-5" />
        </Button>
        <h2 className="text-base font-semibold text-slate-900 truncate">{title}</h2>
      </div>

      <div className="flex items-center gap-3">
        <div className="hidden md:flex items-center gap-1.5 rounded-full bg-slate-100/90 px-3 py-1 text-xs font-medium text-slate-600">
          <Calendar className="h-3.5 w-3.5 text-indigo-500" />
          <span>{todayLabel}</span>
        </div>

        <NotificationBell />

        <div className="flex items-center gap-2.5 pl-2 border-l border-slate-200/80">
          <div className="h-8 w-8 rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white text-xs font-semibold shadow-sm">
            {user?.fullName?.[0] ?? '?'}
          </div>
          <div className="hidden sm:flex flex-col leading-tight">
            <span className="text-sm font-medium text-slate-800">{user?.fullName}</span>
            {user && (
              <span className="text-[11px] text-slate-400">{ROLE_BADGE[user.role]}</span>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
