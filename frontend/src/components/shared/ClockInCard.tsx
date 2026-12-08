import { useState, useEffect } from 'react'
import { Clock, LogIn, LogOut, CheckCircle2 } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { useTodayAttendance, useClockIn, useClockOut } from '@/api/attendance.api'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function useClock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

export function ClockInCard() {
  const { toast } = useToast()
  const { data: record, isLoading } = useTodayAttendance()
  const clockIn = useClockIn()
  const clockOut = useClockOut()
  const now = useClock()
  const [showClockOutConfirm, setShowClockOutConfirm] = useState(false)

  const handleClockIn = async () => {
    try {
      await clockIn.mutateAsync()
      toast({ title: '上班打卡成功' })
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })
        ?.response?.data?.error ?? '打卡失敗'
      toast({ variant: 'destructive', title: '打卡失敗', description: msg })
    }
  }

  const doClockOut = async () => {
    try {
      await clockOut.mutateAsync()
      toast({ title: '下班打卡成功' })
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })
        ?.response?.data?.error ?? '打卡失敗'
      toast({ variant: 'destructive', title: '打卡失敗', description: msg })
    }
  }

  const handleClockOut = () => {
    const clockInTime = record?.clock_in ? new Date(record.clock_in) : null
    const diffMs = clockInTime ? Date.now() - clockInTime.getTime() : Infinity
    if (diffMs < 60_000) {
      setShowClockOutConfirm(true)
    } else {
      doClockOut()
    }
  }

  const isBusy = clockIn.isPending || clockOut.isPending

  const statusPill = !record
    ? { label: '尚未打卡', cls: 'bg-slate-100 text-slate-600', dot: 'bg-slate-400' }
    : record.status === 'active'
      ? { label: '上班中', cls: 'bg-indigo-50 text-indigo-700', dot: 'bg-indigo-500 animate-pulse' }
      : { label: '今日已完成', cls: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' }

  return (
    <>
      <AlertDialog open={showClockOutConfirm} onOpenChange={setShowClockOutConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確定要下班打卡嗎？</AlertDialogTitle>
            <AlertDialogDescription>
              您剛才才完成上班打卡，距離上班不到 1 分鐘，確定要打下班卡嗎？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={doClockOut}>確定下班</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Card className="relative overflow-hidden border-indigo-200/70 bg-gradient-to-br from-white via-white to-indigo-50/40 shadow-sm">
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-sky-500" />
        <CardHeader className="pb-2 pt-5">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <Clock className="h-4 w-4" />
              </span>
              今日打卡
            </CardTitle>
            {!isLoading && (
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${statusPill.cls}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${statusPill.dot}`} />
                {statusPill.label}
              </span>
            )}
          </div>
        </CardHeader>

        <CardContent>
          {/* Live clock */}
          <p className="text-3xl font-bold tabular-nums tracking-tight text-slate-900">
            {now.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {now.toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })}
          </p>

          {isLoading ? (
            <div className="mt-4 h-10 rounded-lg bg-slate-100 animate-pulse" />
          ) : (
            <div className="mt-4 space-y-3">
              {record ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-slate-50/90 border border-slate-200/70 px-3 py-2">
                      <div className="text-[11px] text-slate-400">上班時間</div>
                      <div className="text-sm font-semibold tabular-nums text-slate-800 mt-0.5">
                        {formatTime(record.clock_in)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50/90 border border-slate-200/70 px-3 py-2">
                      <div className="text-[11px] text-slate-400">下班時間</div>
                      <div className="text-sm font-semibold tabular-nums text-slate-800 mt-0.5">
                        {record.clock_out ? formatTime(record.clock_out) : '—'}
                      </div>
                    </div>
                  </div>

                  {record.duration_mins != null && (
                    <div className="flex items-center justify-between text-xs text-slate-500 px-1">
                      <span>實際工時（已扣午休）</span>
                      <span className="font-semibold tabular-nums text-slate-700">
                        {Math.floor(record.duration_mins / 60)}h {record.duration_mins % 60}m
                      </span>
                    </div>
                  )}

                  {record.status === 'active' && (
                    <Button
                      size="lg"
                      variant="outline"
                      onClick={handleClockOut}
                      disabled={isBusy}
                      className="w-full h-12 text-base font-semibold border-indigo-200 text-indigo-700 hover:bg-indigo-50 hover:text-indigo-800"
                    >
                      <LogOut className="h-5 w-5" />
                      {clockOut.isPending ? '打卡中...' : '下班打卡'}
                    </Button>
                  )}

                  {record.status === 'completed' && (
                    <div className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200/70 py-2 text-xs font-medium text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      今日已完成上下班打卡
                    </div>
                  )}
                </>
              ) : (
                <Button size="lg" onClick={handleClockIn} disabled={isBusy} className="w-full h-12 text-base font-semibold">
                  <LogIn className="h-5 w-5" />
                  {clockIn.isPending ? '打卡中...' : '上班打卡'}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  )
}
