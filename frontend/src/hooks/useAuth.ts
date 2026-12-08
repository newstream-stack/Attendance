import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '@/store/authStore'
import {
  apiClient,
  bumpSessionGeneration,
  beginLogout,
  endLogout,
  waitForPendingRefresh,
} from '@/api/client'

export function useAuth() {
  const { user, isLoading, setAuth, clearAuth } = useAuthStore()
  const queryClient = useQueryClient()

  const login = useCallback(async (email: string, password: string) => {
    const { data } = await apiClient.post<{
      accessToken: string
      user: {
        id: string
        email: string
        fullName: string
        role: 'admin' | 'manager' | 'employee'
        employeeId: string
        mustChangePassword: boolean
      }
    }>('/auth/login', { email, password })
    bumpSessionGeneration()
    queryClient.clear()
    setAuth(data.user, data.accessToken)
    return data.user
  }, [setAuth, queryClient])

  const logout = useCallback(async () => {
    beginLogout()
    clearAuth()
    queryClient.clear()
    try {
      // Drain any in-flight refresh so its Set-Cookie lands before /auth/logout clears the cookie
      await waitForPendingRefresh()
      await apiClient.post('/auth/logout')
    } finally {
      endLogout()
    }
  }, [clearAuth, queryClient])

  const changePassword = useCallback(async (oldPassword: string, newPassword: string) => {
    await apiClient.post('/auth/change-password', { oldPassword, newPassword })
  }, [])

  return { user, isLoading, login, logout, changePassword }
}
