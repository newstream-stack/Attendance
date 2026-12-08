import { Badge } from '@/components/ui/badge'

type Status = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'recalled' | 'active' | 'completed' | 'amended'

const statusConfig: Record<
  Status,
  { label: string; variant: 'warning' | 'success' | 'destructive' | 'secondary' | 'info'; dot: string }
> = {
  pending:   { label: '待審核', variant: 'warning',     dot: 'bg-amber-500' },
  approved:  { label: '已核准', variant: 'success',     dot: 'bg-emerald-500' },
  rejected:  { label: '已駁回', variant: 'destructive', dot: 'bg-red-500' },
  cancelled: { label: '已取消', variant: 'secondary',   dot: 'bg-slate-400' },
  recalled:  { label: '已撤回', variant: 'secondary',   dot: 'bg-slate-400' },
  active:    { label: '進行中', variant: 'info',        dot: 'bg-indigo-500 animate-pulse' },
  completed: { label: '已完成', variant: 'success',     dot: 'bg-emerald-500' },
  amended:   { label: '已修改', variant: 'warning',     dot: 'bg-amber-500' },
}

interface StatusBadgeProps {
  status: Status
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const config = statusConfig[status] ?? { label: status, variant: 'secondary' as const, dot: 'bg-slate-400' }
  return (
    <Badge variant={config.variant}>
      <span className={`h-1.5 w-1.5 rounded-full ${config.dot}`} />
      {config.label}
    </Badge>
  )
}
