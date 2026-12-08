import { createElement, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '@/store/authStore'
import { useToast } from '@/hooks/use-toast'
import { ToastAction, type ToastActionElement } from '@/components/ui/toast'
import {
  apiClient,
  runExclusiveLogin,
  runExclusiveLogout,
} from '@/api/client'

interface LoginPayload {
  accessToken: string
  user: {
    id: string
    email: string
    fullName: string
    role: 'admin' | 'manager' | 'employee'
    employeeId: string
    mustChangePassword: boolean
  }
}

export function useAuth() {
  const { user, isLoading, setAuth, clearAuth } = useAuthStore()
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const login = useCallback(async (email: string, password: string) => {
    const data = await runExclusiveLogin(
      async () => {
        const res = await apiClient.post<LoginPayload>(
          '/auth/login',
          { email, password },
          { timeout: 10_000 },
        )
        return res.data
      },
      (res) => {
        queryClient.clear()
        setAuth(res.user, res.accessToken)
      },
    )
    return data.user
  }, [setAuth, queryClient])

  const logout = useCallback(async () => {
    clearAuth()
    queryClient.clear()
    try {
      await runExclusiveLogout(async () => {
        await apiClient.post('/auth/logout', {}, { timeout: 8_000 })
      })
    } catch {
      toast({
        variant: 'destructive',
        title: '登出連線異常',
        description: '本地已登出，但清除伺服器登入狀態失敗，請點「重試登出」確保登出完成。',
        action: createElement(
          ToastAction,
          { altText: '重試登出', onClick: () => { void logout() } },
          '重試登出',
        ) as unknown as ToastActionElement,
      })
    }
  }, [clearAuth, queryClient, toast])

  const changePassword = useCallback(async (oldPassword: string, newPassword: string) => {
    await apiClient.post('/auth/change-password', { oldPassword, newPassword })
  }, [])

  return { user, isLoading, login, logout, changePassword }
}
