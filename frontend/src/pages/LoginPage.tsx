import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, LogIn } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/shared/FormField'
import { useAuth } from '@/hooks/useAuth'
import { useToast } from '@/hooks/use-toast'

const REMEMBER_EMAIL_KEY = 'remembered_email'
const LEGACY_PASSWORD_KEY = 'remembered_password'

const loginSchema = z.object({
  email: z.string().email('請輸入有效的 Email'),
  password: z.string().min(1, '請輸入密碼'),
})

type LoginForm = z.infer<typeof loginSchema>

export default function LoginPage() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const { toast } = useToast()
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(
    () => !!localStorage.getItem(REMEMBER_EMAIL_KEY)
  )

  // Clean up any legacy plaintext password stored by older builds
  useEffect(() => {
    localStorage.removeItem(LEGACY_PASSWORD_KEY)
  }, [])

  const { register, handleSubmit, formState: { errors } } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: localStorage.getItem(REMEMBER_EMAIL_KEY) ?? '',
      password: '',
    },
  })

  const onSubmit = async (data: LoginForm) => {
    setLoading(true)
    try {
      if (rememberMe) {
        localStorage.setItem(REMEMBER_EMAIL_KEY, data.email)
      } else {
        localStorage.removeItem(REMEMBER_EMAIL_KEY)
      }
      localStorage.removeItem(LEGACY_PASSWORD_KEY)
      const loggedInUser = await login(data.email, data.password)
      navigate(loggedInUser.role === 'admin' ? '/admin/reports' : '/dashboard')
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })
        ?.response?.data?.error ?? 'Email 或密碼不正確'
      toast({ variant: 'destructive', title: '登入失敗', description: msg })
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card className="border-slate-200/80 shadow-xl shadow-slate-900/5 bg-white/95 backdrop-blur">
      <CardHeader className="pb-4">
        <CardTitle className="text-xl font-bold text-slate-900">員工登入</CardTitle>
        <CardDescription>請使用公司配發的 Email 與密碼登入系統</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <FormField label="Email" error={errors.email} required>
            <Input
              type="email"
              placeholder="your@company.com"
              autoComplete="email"
              {...register('email')}
            />
          </FormField>
          <FormField label="密碼" error={errors.password} required>
            <div className="relative">
              <Input
                type={showPassword ? 'text' : 'password'}
                placeholder="請輸入密碼"
                autoComplete="current-password"
                className="pr-10"
                {...register('password')}
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors p-1"
                aria-label={showPassword ? '隱藏密碼' : '顯示密碼'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </FormField>
          <div className="flex items-center justify-between pt-0.5">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <Checkbox
                checked={rememberMe}
                onCheckedChange={(checked) => setRememberMe(!!checked)}
              />
              <span className="text-sm text-slate-600">記住帳號</span>
            </label>
            <Link to="/forgot-password" className="text-sm font-medium text-primary hover:underline">
              忘記密碼？
            </Link>
          </div>
          <Button type="submit" className="w-full h-10 mt-1" disabled={loading}>
            <LogIn className="h-4 w-4" />
            {loading ? '登入中...' : '登入系統'}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
