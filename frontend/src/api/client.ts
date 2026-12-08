import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios'

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000/api/v1'

export interface RefreshResponse {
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

type TrackedRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean
  _sessionGen?: number
}

export const apiClient = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // send httpOnly refresh cookie
  headers: { 'Content-Type': 'application/json' },
})

// In-memory token storage (never localStorage)
let _accessToken: string | null = null
let _sessionGen = 0
let _isLoggingOut = false
let _logoutPromise: Promise<void> | null = null
let _refreshPromise: Promise<RefreshResponse> | null = null
let _refreshGen = -1
const _inFlightRefreshes = new Set<Promise<RefreshResponse>>()

export function getAccessToken() { return _accessToken }
export function setAccessToken(token: string) { _accessToken = token }
export function clearAccessToken() { _accessToken = null }
export function getSessionGeneration() { return _sessionGen }
export function bumpSessionGeneration() { _sessionGen += 1 }

/** Wait for any active logout flow (including cookie clearing) to finish before starting a login. */
export async function waitForPendingLogout(): Promise<void> {
  if (_logoutPromise) {
    try {
      await _logoutPromise
    } catch {
      // ignore logout network errors
    }
  }
}

/**
 * Run a mutually-exclusive logout flow:
 * 1. Block new refresh calls & bump session generation
 * 2. Wait for ALL in-flight refreshes across every generation to settle (so no stale Set-Cookie lands later)
 * 3. Execute the server cookie-clearing callback
 */
export function runExclusiveLogout(clearServerCookie: () => Promise<void>): Promise<void> {
  if (_logoutPromise) return _logoutPromise

  _isLoggingOut = true
  _sessionGen += 1
  clearAccessToken()

  const p = (async () => {
    try {
      while (_inFlightRefreshes.size > 0) {
        await Promise.allSettled([..._inFlightRefreshes])
      }
      await clearServerCookie()
    } finally {
      _isLoggingOut = false
      if (_logoutPromise === p) {
        _logoutPromise = null
      }
    }
  })()

  _logoutPromise = p
  return p
}

/**
 * Check whether an axios error represents a definite auth failure (401/403)
 * vs a transient network / rate-limit / 5xx error.
 */
export function isAuthInvalidError(err: unknown): boolean {
  const status = (err as AxiosError)?.response?.status
  return status === 401 || status === 403
}

/**
 * Single-flight shared refresh scoped strictly to the same sessionGeneration.
 * A refresh started for generation N is never shared with generation N+1 and never mutates token state after a generation bump.
 */
export function refreshSessionToken(): Promise<RefreshResponse> {
  if (_isLoggingOut) {
    return Promise.reject(new Error('Logout in progress'))
  }

  const genAtStart = _sessionGen
  if (_refreshPromise && _refreshGen === genAtStart) {
    return _refreshPromise
  }

  const p = axios
    .post<RefreshResponse>(`${BASE_URL}/auth/refresh`, {}, { withCredentials: true })
    .then(({ data }) => {
      if (genAtStart === _sessionGen && !_isLoggingOut) {
        setAccessToken(data.accessToken)
      }
      return data
    })
    .finally(() => {
      _inFlightRefreshes.delete(p)
      if (_refreshPromise === p) {
        _refreshPromise = null
        _refreshGen = -1
      }
    })

  _inFlightRefreshes.add(p)
  _refreshPromise = p
  _refreshGen = genAtStart
  return p
}

// Attach access token and stamp the current sessionGeneration on every outgoing request
apiClient.interceptors.request.use((config) => {
  const tracked = config as TrackedRequestConfig
  tracked._sessionGen = _sessionGen
  const token = getAccessToken()
  if (token) {
    tracked.headers.Authorization = `Bearer ${token}`
  }
  return tracked
})

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as TrackedRequestConfig | undefined

    if (!originalRequest || error.response?.status !== 401 || originalRequest._retry) {
      return Promise.reject(error)
    }

    const reqGen = originalRequest._sessionGen ?? _sessionGen

    // Ignore 401s belonging to a previous account/session or while logging out
    if (reqGen !== _sessionGen || _isLoggingOut) {
      return Promise.reject(error)
    }

    // login / refresh 本身失敗時不重試、不強制導頁，直接 reject 讓表單顯示錯誤
    if (originalRequest.url?.includes('/auth/refresh') || originalRequest.url?.includes('/auth/login')) {
      if (originalRequest.url?.includes('/auth/refresh') && reqGen === _sessionGen) {
        clearAccessToken()
      }
      return Promise.reject(error)
    }

    originalRequest._retry = true

    try {
      const data = await refreshSessionToken()
      if (reqGen !== _sessionGen || _isLoggingOut) {
        return Promise.reject(error)
      }
      originalRequest.headers.Authorization = `Bearer ${data.accessToken}`
      return apiClient(originalRequest)
    } catch (refreshError) {
      if (reqGen === _sessionGen && !_isLoggingOut && isAuthInvalidError(refreshError)) {
        clearAccessToken()
        if (window.location.pathname !== '/login') {
          window.location.href = '/login'
        }
      }
      return Promise.reject(refreshError)
    }
  }
)
