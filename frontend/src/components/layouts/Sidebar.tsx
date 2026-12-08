import { NavLink, Link } from 'react-router-dom'
import {
  LayoutDashboard,
  Clock,
  CalendarPlus,
  CalendarDays,
  CalendarRange,
  Timer,
  Users,
  Settings,
  LogOut,
  BarChart3,
  X,
  Shield,
  Building2,
  ClipboardCheck,
  FilePlus2,
  History,
  MapPin,
  UserCheck,
  CheckCircle2,
  ListChecks,
  Sliders,
  Award,
  Sparkles,
  KeyRound,
  Briefcase,
  CalendarHeart,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'

type Role = 'admin' | 'manager' | 'employee'

interface NavItem {
  label: string
  to: string
  icon: React.ReactNode
  roles?: Role[]
}

interface NavGroup {
  title: string
  items: NavItem[]
}

const navGroups: NavGroup[] = [
  {
    title: '個人出勤',
    items: [
      { label: '儀表板', to: '/dashboard', icon: <LayoutDashboard className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '打卡記錄', to: '/attendance/history', icon: <Clock className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '外出單', to: '/outing', icon: <MapPin className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '補打卡申請', to: '/makeup-punch/apply', icon: <FilePlus2 className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '補打卡記錄', to: '/makeup-punch/history', icon: <History className="h-4 w-4" />, roles: ['employee', 'manager'] },
    ],
  },
  {
    title: '假期與加班',
    items: [
      { label: '請假申請', to: '/leave/apply', icon: <CalendarPlus className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '我的假期', to: '/leave/history', icon: <CalendarDays className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '加班申請', to: '/overtime/apply', icon: <Timer className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '代理人確認', to: '/leave/proxy-review', icon: <UserCheck className="h-4 w-4" />, roles: ['employee', 'manager'] },
      { label: '年度假期月曆', to: '/holidays', icon: <CalendarRange className="h-4 w-4" />, roles: ['employee', 'manager'] },
    ],
  },
  {
    title: '簽核與報表',
    items: [
      { label: '待審核（請假）', to: '/leave/approvals', icon: <CheckCircle2 className="h-4 w-4" />, roles: ['admin', 'manager'] },
      { label: '待審核（加班）', to: '/overtime/approvals', icon: <ListChecks className="h-4 w-4" />, roles: ['admin', 'manager'] },
      { label: '補打卡審核', to: '/admin/makeup-punch/review', icon: <ClipboardCheck className="h-4 w-4" />, roles: ['admin', 'manager'] },
      { label: '外出記錄', to: '/admin/outings', icon: <Briefcase className="h-4 w-4" />, roles: ['admin', 'manager'] },
      { label: '出勤報表', to: '/admin/reports', icon: <BarChart3 className="h-4 w-4" />, roles: ['admin', 'manager'] },
    ],
  },
  {
    title: '系統管理',
    items: [
      { label: '員工管理', to: '/admin/users', icon: <Users className="h-4 w-4" />, roles: ['admin'] },
      { label: '部門管理', to: '/admin/departments', icon: <Building2 className="h-4 w-4" />, roles: ['admin'] },
      { label: '打卡 IP 管理', to: '/admin/allowed-ips', icon: <Shield className="h-4 w-4" />, roles: ['admin'] },
      { label: '假別設定', to: '/admin/leave-types', icon: <Sliders className="h-4 w-4" />, roles: ['admin'] },
      { label: '年假管理', to: '/admin/annual-leave', icon: <Award className="h-4 w-4" />, roles: ['admin'] },
      { label: '補休管理', to: '/admin/comp-leave', icon: <Sparkles className="h-4 w-4" />, roles: ['admin'] },
      { label: '補打卡規則', to: '/admin/makeup-punch/rules', icon: <ClipboardCheck className="h-4 w-4" />, roles: ['admin'] },
      { label: '公假管理', to: '/admin/public-holidays', icon: <CalendarHeart className="h-4 w-4" />, roles: ['admin'] },
      { label: '系統設定', to: '/admin/system-settings', icon: <Settings className="h-4 w-4" />, roles: ['admin'] },
    ],
  },
]

const ROLE_LABEL: Record<Role, string> = {
  admin: '系統管理員',
  manager: '部門主管',
  employee: '員工',
}

interface SidebarProps {
  onClose?: () => void
}

export default function Sidebar({ onClose }: SidebarProps) {
  const { user, logout } = useAuth()

  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.roles || (user && item.roles.includes(user.role))),
    }))
    .filter((group) => group.items.length > 0)

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100 border-r border-slate-800/80">
      {/* Brand header */}
      <div className="flex items-center justify-between px-4 h-16 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/25">
            <Clock className="h-5 w-5 text-white" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-white">出缺勤系統</div>
            <div className="text-[11px] text-slate-400">Attendance Portal</div>
          </div>
        </div>
        {onClose && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          >
            <X className="h-5 w-5" />
          </Button>
        )}
      </div>

      {/* Categorized navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {visibleGroups.map((group) => (
          <div key={group.title}>
            <div className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {group.title}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={onClose}
                  className={({ isActive }) =>
                    cn(
                      'group flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-all duration-150',
                      isActive
                        ? 'bg-indigo-500/15 text-indigo-300 ring-1 ring-inset ring-indigo-400/25 shadow-sm'
                        : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        className={cn(
                          'transition-colors',
                          isActive ? 'text-indigo-400' : 'text-slate-500 group-hover:text-slate-300'
                        )}
                      >
                        {item.icon}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* User profile footer */}
      <div className="border-t border-slate-800/80 p-3 bg-slate-900/50">
        <div className="flex items-center gap-2.5 px-2 py-1.5 mb-2">
          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-xs font-semibold text-white">
            {user?.fullName?.[0] ?? '?'}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-white truncate">{user?.fullName}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {user ? ROLE_LABEL[user.role] : ''}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <Link
            to="/change-password"
            onClick={onClose}
            className="flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <KeyRound className="h-3.5 w-3.5" />
            改密碼
          </Link>
          <button
            type="button"
            onClick={logout}
            className="flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-red-500/15 hover:text-red-300 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            登出
          </button>
        </div>
      </div>
    </div>
  )
}
