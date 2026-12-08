import { useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Upload, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { DataTable, Column } from '@/components/shared/DataTable'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { useToast } from '@/hooks/use-toast'
import { useMyLeaveRequests, useCancelLeaveRequest, useDeleteLeaveRequest, useUploadLeaveAttachment, openLeaveAttachment, useLeaveTypes, LeaveRequest } from '@/api/leave.api'

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
}
function fmtMins(mins: number) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

function currentMonthRange() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }))
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  return {
    start: `${y}-${m}-01`,
    end: `${y}-${m}-${new Date(y, now.getMonth() + 1, 0).getDate().toString().padStart(2, '0')}`,
  }
}

function getErrMsg(err: unknown, fallback: string) {
  return (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? fallback
}

export default function LeaveHistoryPage() {
  const { toast } = useToast()
  const defaultRange = currentMonthRange()
  const [startDate, setStartDate] = useState(defaultRange.start)
  const [endDate, setEndDate] = useState(defaultRange.end)
  const [leaveTypeId, setLeaveTypeId] = useState('')

  const { data: requests = [], isLoading } = useMyLeaveRequests({
    startDate,
    endDate,
    leaveTypeId: leaveTypeId || undefined,
  })
  const { data: leaveTypes = [] } = useLeaveTypes()
  const cancelRequest = useCancelLeaveRequest()
  const deleteRequest = useDeleteLeaveRequest()
  const uploadAttachment = useUploadLeaveAttachment()
  const [cancelTarget, setCancelTarget] = useState<LeaveRequest | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<LeaveRequest | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadTargetId, setUploadTargetId] = useState<string | null>(null)

  const handleCancel = async () => {
    if (!cancelTarget) return
    try {
      await cancelRequest.mutateAsync(cancelTarget.id)
      toast({ title: '已取消申請' })
    } catch (err: unknown) {
      toast({ variant: 'destructive', title: '取消失敗', description: getErrMsg(err, '請稍後再試') })
    } finally {
      setCancelTarget(null)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await deleteRequest.mutateAsync(deleteTarget.id)
      toast({ title: '已刪除申請' })
    } catch (err: unknown) {
      toast({ variant: 'destructive', title: '刪除失敗', description: getErrMsg(err, '請稍後再試') })
    } finally {
      setDeleteTarget(null)
    }
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !uploadTargetId) return
    try {
      await uploadAttachment.mutateAsync({ id: uploadTargetId, file })
      toast({ title: '附件已上傳' })
    } catch (err: unknown) {
      toast({ variant: 'destructive', title: '上傳失敗', description: getErrMsg(err, '請確認檔案格式與大小') })
    } finally {
      setUploadTargetId(null)
      e.target.value = ''
    }
  }

  const triggerUpload = (id: string) => {
    setUploadTargetId(id)
    fileInputRef.current?.click()
  }

  const columns: Column<LeaveRequest>[] = [
    { key: 'leave_type_name', header: '假別', sortable: true },
    { key: 'start_time', header: '開始', render: (r) => fmtDate(r.start_time) },
    { key: 'end_time', header: '結束', render: (r) => fmtDate(r.end_time) },
    { key: 'duration_mins', header: '時數', render: (r) => fmtMins(r.duration_mins) },
    { key: 'half_day', header: '半天', render: (r) => r.half_day ? (r.half_day_period === 'am' ? '上午' : '下午') : '否' },
    { key: 'status', header: '狀態', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'actions', header: '',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {r.attachment_path ? (
            <Button size="sm" variant="outline" onClick={() => openLeaveAttachment(r.id)}>
              <FileText className="h-3.5 w-3.5" />
              查看證明
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="text-amber-700 border-amber-200 hover:bg-amber-50" onClick={() => triggerUpload(r.id)}>
              <Upload className="h-3.5 w-3.5" />
              補傳證明
            </Button>
          )}
          {r.status === 'pending' && (
            <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => setDeleteTarget(r)}>
              刪除
            </Button>
          )}
          {r.status === 'approved' && (
            <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => setCancelTarget(r)}>
              取消
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={handleFileSelect}
      />
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">我的請假紀錄</h1>
        <Button asChild size="sm" className="h-10 sm:h-9 px-3.5">
          <Link to="/leave/apply"><Plus className="h-4 w-4" />新增申請</Link>
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-end gap-3 rounded-xl border border-slate-200/80 bg-white p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col gap-1 lg:w-40">
          <label className="text-xs font-medium text-slate-500">開始日期</label>
          <Input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1 lg:w-40">
          <label className="text-xs font-medium text-slate-500">結束日期</label>
          <Input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1 lg:w-40">
          <label className="text-xs font-medium text-slate-500">假別</label>
          <select
            className="h-11 sm:h-10 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 shadow-sm focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            value={leaveTypeId}
            onChange={(e) => setLeaveTypeId(e.target.value)}
          >
            <option value="">全部假別</option>
            {leaveTypes.map((lt) => (
              <option key={lt.id} value={lt.id}>{lt.name_zh}</option>
            ))}
          </select>
        </div>
        <Button
          variant="outline"
          className="h-11 sm:h-10 w-full sm:w-auto"
          onClick={() => {
            const r = currentMonthRange()
            setStartDate(r.start)
            setEndDate(r.end)
            setLeaveTypeId('')
          }}
        >
          重設為本月
        </Button>
      </div>

      <DataTable
        data={requests as unknown as Record<string, unknown>[]}
        columns={columns as Column<Record<string, unknown>>[]}
        emptyText={isLoading ? '載入中...' : '查無請假紀錄'}
      />

      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(o) => !o && setCancelTarget(null)}
        title="取消請假"
        description={`確定要取消 ${cancelTarget?.leave_type_name ?? ''} 申請？`}
        confirmLabel="確定取消"
        onConfirm={handleCancel}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="刪除請假申請"
        description={`確定要刪除 ${deleteTarget?.leave_type_name ?? ''} 申請？此操作無法復原。`}
        confirmLabel="確定刪除"
        onConfirm={handleDelete}
      />
    </div>
  )
}
