import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Plus, Trash2, Wifi } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { FormField } from '@/components/shared/FormField'
import { DataTable, Column } from '@/components/shared/DataTable'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { useToast } from '@/hooks/use-toast'
import {
  useAllowedIps, useCreateAllowedIp, useDeleteAllowedIp, useMyDetectedIp, AllowedIpRow,
} from '@/api/allowedIps.api'

const schema = z.object({
  ip_address: z.string().trim().min(1, '請輸入 IP 位址或 CIDR 網段'),
  label: z.string().max(100).optional(),
})

type FormData = z.infer<typeof schema>

function toIpv4Slash24(ip: string): string | null {
  const parts = ip.split('.')
  if (parts.length !== 4 || parts.some((p) => !/^\d+$/.test(p))) return null
  return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`
}

export default function AdminAllowedIpsPage() {
  const { toast } = useToast()
  const { data: ips = [], isLoading } = useAllowedIps()
  const { data: detectedIp } = useMyDetectedIp()
  const createIp = useCreateAllowedIp()
  const deleteIp = useDeleteAllowedIp()

  const [addOpen, setAddOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<AllowedIpRow | null>(null)

  const { register, handleSubmit, setValue, formState: { errors }, reset } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const openWithPreset = (ipValue: string, labelValue = '') => {
    reset({ ip_address: ipValue, label: labelValue })
    setAddOpen(true)
  }

  const handleAdd = async (data: FormData) => {
    try {
      await createIp.mutateAsync({ ip_address: data.ip_address.trim(), label: data.label?.trim() || null })
      toast({ title: 'IP／網段已新增' })
      setAddOpen(false)
      reset()
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string; details?: Array<{ message: string }> } } })
          ?.response?.data?.details?.[0]?.message
        ?? (err as { response?: { data?: { error?: string } } })?.response?.data?.error
        ?? 'IP 格式錯誤或已存在'
      toast({ variant: 'destructive', title: '新增失敗', description: msg })
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await deleteIp.mutateAsync(deleteTarget.id)
      toast({ title: 'IP 已刪除' })
    } catch {
      toast({ variant: 'destructive', title: '刪除失敗' })
    } finally {
      setDeleteTarget(null)
    }
  }

  const columns: Column<AllowedIpRow>[] = [
    { key: 'ip_address', header: 'IP / CIDR 網段', sortable: true },
    { key: 'label', header: '備註', render: (row) => row.label ?? '—' },
    {
      key: 'created_at', header: '新增時間',
      render: (row) => new Date(row.created_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }),
    },
    {
      key: 'actions', header: '',
      render: (row) => (
        <Button
          size="sm"
          variant="ghost"
          className="text-red-500 hover:text-red-600"
          onClick={() => setDeleteTarget(row)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      ),
    },
  ]

  const detectedSubnet = detectedIp ? toIpv4Slash24(detectedIp) : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">允許打卡 IP</h1>
          <p className="text-sm text-slate-500 mt-1">
            支援單一 IPv4 / IPv6 或 CIDR 網段（例如公司 Wi-Fi 網段 <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">192.168.10.0/24</code>）
          </p>
        </div>
        <Button onClick={() => { reset({ ip_address: '', label: '' }); setAddOpen(true) }}>
          <Plus className="h-4 w-4" /> 新增 IP / 網段
        </Button>
      </div>

      {/* Currently detected client IP helper card */}
      {detectedIp && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-4 py-3">
          <div className="flex items-center gap-2.5 text-sm">
            <Wifi className="h-4 w-4 text-indigo-600 flex-shrink-0" />
            <span className="text-slate-600">
              系統目前偵測到您的真實 IP：<strong className="font-mono text-slate-900">{detectedIp}</strong>
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => openWithPreset(detectedIp, '目前裝置 IP')}
            >
              帶入此 IP
            </Button>
            {detectedSubnet && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => openWithPreset(detectedSubnet, '公司 Wi-Fi 網段')}
              >
                帶入 {detectedSubnet}
              </Button>
            )}
          </div>
        </div>
      )}

      <DataTable
        data={ips as unknown as Record<string, unknown>[]}
        columns={columns as Column<Record<string, unknown>>[]}
        emptyText={isLoading ? '載入中...' : '尚無允許的 IP'}
      />

      {/* Add Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>新增允許 IP / 網段</DialogTitle></DialogHeader>
          <form onSubmit={handleSubmit(handleAdd)} className="space-y-3">
            <FormField label="IP 位址或 CIDR 網段" error={errors.ip_address} required>
              <Input
                placeholder="例：192.168.10.0/24 或 203.0.113.10"
                {...register('ip_address')}
              />
              {detectedIp && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <button
                    type="button"
                    className="text-xs text-indigo-600 hover:underline"
                    onClick={() => setValue('ip_address', detectedIp, { shouldValidate: true })}
                  >
                    填入 {detectedIp}
                  </button>
                  {detectedSubnet && (
                    <>
                      <span className="text-xs text-slate-300">|</span>
                      <button
                        type="button"
                        className="text-xs text-indigo-600 hover:underline"
                        onClick={() => setValue('ip_address', detectedSubnet, { shouldValidate: true })}
                      >
                        填入整個網段 {detectedSubnet}
                      </button>
                    </>
                  )}
                </div>
              )}
            </FormField>
            <FormField label="備註" error={errors.label}>
              <Input placeholder="例：總公司 Wi-Fi" {...register('label')} />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>取消</Button>
              <Button type="submit" disabled={createIp.isPending}>
                {createIp.isPending ? '新增中...' : '新增'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Confirm delete */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="刪除 IP"
        description={`確定要刪除 ${deleteTarget?.ip_address}？`}
        confirmLabel="刪除"
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  )
}
