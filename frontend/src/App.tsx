import { useEffect, useCallback } from 'react'
import { RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { router } from './router'
import { Toaster } from '@/components/ui/toaster'
import { useAuthStore } from '@/store/authStore'
import { refreshSessionToken, getSessionGeneration, isAuthInvalidError } from '@/api/client'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
})

// 共用 single-flight refreshSessionToken 做 session 恢復，避免與 401 interceptor 併發互撞
// 同時監聽 visibilitychange / online 事件：先等 refresh 取得新 token 再 invalidateQueries
function AppInitializer() {
  const { setAuth, clearAuth } = useAuthStore()
  const qc = useQueryClient()

  const tryRefresh = useCallback(async (isInitialBoot: boolean): Promise<boolean> => {
    const genBefore = getSessionGeneration()
    try {
      const data = await refreshSessionToken()
      if (genBefore !== getSessionGeneration()) return false
      setAuth(data.user, data.accessToken)
      return true
    } catch (err) {
      if (genBefore !== getSessionGeneration()) return false
      // Only clear auth on genuine 401/403 or during initial unauthenticated boot;
      // transient network / 429 / 5xx errors while already logged in should not log the user out.
      if (isInitialBoot || isAuthInvalidError(err)) {
        clearAuth()
      }
      return false
    }
  }, [setAuth, clearAuth])

  useEffect(() => {
    // Always purge any legacy plaintext password from older builds on startup
    localStorage.removeItem('remembered_password')

    void tryRefresh(true)

    const refreshAndSync = async () => {
      // Only refresh on resume/reconnect when user already had an active session
      if (!useAuthStore.getState().user) return
      const ok = await tryRefresh(false)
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
