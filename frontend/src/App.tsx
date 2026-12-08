import { useEffect, useCallback, useRef } from 'react'
import axios from 'axios'
import { RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { router } from './router'
import { Toaster } from '@/components/ui/toaster'
import { useAuthStore, AuthUser } from '@/store/authStore'

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000/api/v1'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
})

// 用原生 axios（不走 interceptor）做 session 恢復，避免 401 redirect 循環
// 同時監聽 visibilitychange / online 事件：先等 refresh 取得新 token 再 invalidateQueries，避免手機喚醒時併發 401
function AppInitializer() {
  const { setAuth, clearAuth } = useAuthStore()
  const qc = useQueryClient()
  const refreshingRef = useRef(false)

  const tryRefresh = useCallback(async (): Promise<boolean> => {
    if (refreshingRef.current) return false
    refreshingRef.current = true
    try {
      const { data } = await axios.post<{ accessToken: string; user: AuthUser }>(
        `${BASE_URL}/auth/refresh`,
        {},
        { withCredentials: true },
      )
      setAuth(data.user, data.accessToken)
      return true
    } catch {
      clearAuth()
      return false
    } finally {
      refreshingRef.current = false
    }
  }, [setAuth, clearAuth])

  useEffect(() => {
    void tryRefresh()

    const refreshAndSync = async () => {
      // Only refresh on resume/reconnect when user already had an active session
      if (!useAuthStore.getState().user) return
      const ok = await tryRefresh()
      if (ok) {
        await qc.invalidateQueries()
      }
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshAndSync()
      }
    }

    const handleOnline = () => {
      void refreshAndSync()
    }

    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('online', handleOnline)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('online', handleOnline)
    }
  }, [tryRefresh, qc])

  return null
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppInitializer />
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  )
}
