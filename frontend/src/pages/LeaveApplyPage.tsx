import { useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Upload, X } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/shared/FormField'
import { useToast } from '@/hooks/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { useLeaveTypes, useSubmitLeaveRequest, useUploadLeaveAttachment } from '@/api/leave.api'
import { useColleagues } from '@/api/users.api'

const schema = z.object({
  leave_type_id: z.string().uuid('請選擇假別'),
  start_time: z.string().min(1, '請選擇開始日期'),
  end_time: z.string().min(1, '請選擇結束日期'),
  half_day: z.boolean().default(false),
  half_day_period: z.enum(['am', 'pm']).nullable().optional(),
  work_proxy_user_id: z.string().uuid().nullable().optional(),
  reason: z.string().max(500).optional(),
}).refine((d) => d.start_time <= d.end_time, {
  message: '結束日期不得早於開始日期',
  path: ['end_time'],
}).refine((d) => !d.half_day || !!d.half_day_period, {
  message: '請選擇上午或下午',
  path: ['half_day_period'],
}).refine((d) => !d.half_day || d.start_time === d.end_time, {
  message: '半天假起迄日期須為同一天',
  path: ['end_time'],
})

type FormData = z.infer<typeof schema>

export default function LeaveApplyPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { toast } = useToast()
  const { data: leaveTypes = [] } = useLeaveTypes()
  const { data: colleagues = [] } = useColleagues()
  const submitLeave = useSubmitLeaveRequest()
  const uploadAttachment = useUploadLeaveAttachment()
  const [isHalfDay, setIsHalfDay] = useState(false)
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null)
  const [createdRequest, setCreatedRequest] = useState<{ id: string; hasProxy: boolean } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const proxyCandidates = colleagues.filter((c) => c.id !== user?.id)

  const { register, handleSubmit, control, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { half_day: false, half_day_period: null },
  })

  const selectedTypeId = watch('leave_type_id')
  const startDateValue = watch('start_time')

  const onSubmit = async (data: FormData) => {
    let saved = createdRequest
    try {
      if (!saved) {
        const startISO = `${data.start_time}T09:00:00+08:00`
        const endISO = `${data.end_time}T18:00:00+08:00`

        const result = await submitLeave.mutateAsync({
          leave_type_id: data.leave_type_id,
          start_time: startISO,
          end_time: endISO,
          half_day: data.half_day,
          half_day_period: data.half_day ? data.half_day_period : null,
          work_proxy_user_id: data.work_proxy_user_id ?? null,
          reason: data.reason || null,
        })
        saved = { id: result.id, hasProxy: !!data.work_proxy_user_id }
        setCreatedRequest(saved)
      }

      if (attachmentFile && saved) {
        await uploadAttachment.mutateAsync({ id: saved.id, file: attachmentFile })
      }

      setCreatedRequest(null)
      toast({
        title: '請假申請已送出',
        description: saved.hasProxy ? '等待代理人確認後，再進入主管審核' : '等待主管審核',
      })
      navigate('/leave/history')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })
        ?.response?.data?.error ?? '送出失敗，請再試'
      if (saved && attachmentFile) {
        toast({
          variant: 'destructive',
          title: '假單已建立，但附件上傳失敗',
          description: `${msg}。請重新選擇附件後按「重新上傳附件」，或直接前往假單紀錄補傳。`,
        })
      } else {
        toast({ variant: 'destructive', title: '申請失敗', description: msg })
      }
    }
  }

  return (
    <div className="max-w-xl">
      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 mb-4">請假申請</h1>
      <Card>
        <CardHeader className="pb-4"><CardTitle className="text-base">填寫請假資訊</CardTitle></CardHeader>
        <CardContent>
          {createdRequest && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
              <p className="font-medium">假單已建立，尚待補傳附件</p>
              <p className="text-xs text-amber-800 mt-1">
                假單內容已鎖定無法修改。請重新選擇檔案後點「重新上傳附件」，或直接前往假單紀錄。
              </p>
            </div>
          )}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <fieldset disabled={!!createdRequest} className="space-y-4 disabled:opacity-75">
            <FormField label="假別" error={errors.leave_type_id} required>
              <Controller
                name="leave_type_id"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value} disabled={!!createdRequest}>
                    <SelectTrigger><SelectValue placeholder="選擇假別" /></SelectTrigger>
                    <SelectContent>
                      {leaveTypes.map((t) => (
                        <SelectItem key={t.id} value={t.id}>{t.name_zh}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="開始日期" error={errors.start_time} required>
                <Input
                  type="date"
                  {...register('start_time', {
                    onChange: (e) => {
                      if (isHalfDay && e.target.value) {
                        setValue('end_time', e.target.value, { shouldValidate: true })
                      }
                    },
                  })}
                />
              </FormField>
              <FormField label="結束日期" error={errors.end_time} required>
                <Input
                  type="date"
                  readOnly={isHalfDay}
                  className={isHalfDay ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : undefined}
                  {...register('end_time')}
                />
              </FormField>
            </div>

            <label className="flex items-center gap-2.5 py-1 cursor-pointer select-none">
              <Checkbox
                checked={isHalfDay}
                disabled={!!createdRequest}
                onCheckedChange={(v) => {
                  const checked = !!v
                  setIsHalfDay(checked)
                  setValue('half_day', checked)
                  if (checked && startDateValue) {
                    setValue('end_time', startDateValue, { shouldValidate: true })
                  }
                  if (!checked) {
                    setValue('half_day_period', null)
                  }
                }}
              />
              <span className="text-sm font-medium text-slate-700">半天假</span>
            </label>

            {isHalfDay && (
              <FormField label="上/下午" error={errors.half_day_period} required>
                <Controller
                  name="half_day_period"
                  control={control}
                  render={({ field }) => (
                    <Select onValueChange={field.onChange} value={field.value ?? ''} disabled={!!createdRequest}>
                      <SelectTrigger><SelectValue placeholder="選擇時段" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="am">上午（09:00–13:00）</SelectItem>
                        <SelectItem value="pm">下午（14:00–18:00）</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </FormField>
            )}

            <FormField label="代理人" error={errors.work_proxy_user_id}>
              <Controller
                name="work_proxy_user_id"
                control={control}
                render={({ field }) => (
                  <Select
                    onValueChange={(v) => field.onChange(v === 'none' ? null : v)}
                    value={field.value ?? 'none'}
                    disabled={!!createdRequest}
                  >
                    <SelectTrigger><SelectValue placeholder="選填，選擇代理人" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">不指定</SelectItem>
                      {proxyCandidates.map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.full_name}（{c.employee_id}）</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>

            <FormField label="原因" error={errors.reason}>
              <Textarea placeholder="選填" rows={3} {...register('reason')} />
            </FormField>
            </fieldset>

            {selectedTypeId && (
              <FormField label="請假證明（選填，可送出後再補上傳）">
                <div className="space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="hidden"
                    onChange={(e) => setAttachmentFile(e.target.files?.[0] ?? null)}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-10 sm:h-9"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-4 w-4" />
                      選擇照片或檔案
                    </Button>
                    {attachmentFile ? (
                      <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs text-slate-700 max-w-full">
                        <span className="truncate max-w-[180px]">{attachmentFile.name}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setAttachmentFile(null)
                            if (fileInputRef.current) fileInputRef.current.value = ''
                          }}
                          className="text-slate-400 hover:text-slate-700"
                          aria-label="移除檔案"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">JPEG / PNG / WebP / PDF，最大 10MB</span>
                    )}
                  </div>
                </div>
              </FormField>
            )}

            <div className="flex flex-col-reverse sm:flex-row gap-2 pt-2">
              {createdRequest ? (
                <Button type="button" variant="outline" className="w-full sm:w-auto h-11 sm:h-10" onClick={() => navigate('/leave/history')}>
                  前往假單紀錄
                </Button>
              ) : (
                <Button type="button" variant="outline" className="w-full sm:w-auto h-11 sm:h-10" onClick={() => navigate(-1)}>
                  取消
                </Button>
              )}
              <Button
                type="submit"
                className="w-full sm:w-auto h-11 sm:h-10"
                disabled={submitLeave.isPending || uploadAttachment.isPending || (!!createdRequest && !attachmentFile)}
              >
                {submitLeave.isPending || uploadAttachment.isPending
                  ? '處理中...'
                  : createdRequest
                    ? '重新上傳附件'
                    : '送出申請'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
