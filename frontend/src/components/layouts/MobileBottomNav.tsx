import { NavLink } from 'react-router-dom'
import {
  LayoutDashboard,
  Clock,
  CalendarPlus,
  MapPin,
  CheckCircle2,
  BarChart3,
  ClipboardCheck,
  Users,
  Menu,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAuth } from '@/hooks/useAuth'

interface TabItem {
  label: string
  to: string
  icon: React.ComponentType<{ className?: string }>
}

const TABS_BY_ROLE: Record<'employee' | 'manager' | 'admin', TabItem[]> = {
  employee: [
    { label: '首頁', to: '/dashboard', icon: LayoutDashboard },
    { label: '打卡紀錄', to: '/attendance/history', icon: Clock },
    { label: '請假', to: '/leave/apply', icon: CalendarPlus },
    { label: '外出單', to: '/outing', icon: MapPin },
  ],
  manager: [
    { label: '首頁', to: '/dashboard', icon: LayoutDashboard },
    { label: '請假', to: '/leave/apply', icon: CalendarPlus },
    { label: '待審核', to: '/leave/approvals', icon: CheckCircle2 },
    { label: '報表', to: '/admin/reports', icon: BarChart3 },
  ],
  admin: [
    { label: '報表', to: '/admin/reports', icon: BarChart3 },
    { label: '請假審核', to: '/leave/approvals', icon: CheckCircle2 },
    { label: '補打卡', to: '/admin/makeup-punch/review', icon: ClipboardCheck },
    { label: '員工', to: '/admin/users', icon: Users },
  ],
}

interface MobileBottomNavProps {
  onOpenMenu: () => void
}

export default function MobileBottomNav({ onOpenMenu }: MobileBottomNavProps) {
  const { user } = useAuth()
  if (!user) return null

  const tabs = TABS_BY_ROLE[user.role]

  return (
    <nav
      aria-label="手機底部導覽"
      className="fixed inset-x-0 bottom-0 z-30 lg:hidden border-t border-slate-200/90 bg-white/95 backdrop-blur-md shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="grid grid-cols-5 h-16">
        {tabs.map((tab) => {
          const Icon = tab.icon
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors active:scale-95',
                  isActive ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-800'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      'flex h-7 w-11 items-center justify-center rounded-full transition-colors',
                      isActive && 'bg-indigo-50'
                    )}
                  >
                    <Icon className={cn('h-[18px] w-[18px]', isActive && 'stroke-[2.25]')} />
                  </span>
                  <span className="leading-none">{tab.label}</span>
                </>
              )}
            </NavLink>
          )
        })}

        <button
          type="button"
          onClick={onOpenMenu}
          className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 active:scale-95 transition-colors"
        >
          <span className="flex h-7 w-11 items-center justify-center rounded-full">
            <Menu className="h-[18px] w-[18px]" />
          </span>
          <span className="leading-none">更多</span>
        </button>
      </div>
    </nav>
  )
}
