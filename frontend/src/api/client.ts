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

const AUTH_REQUEST_TIMEOUT_MS = 8_000

// In-memory token storage (never localStorage)
let _accessToken: string | null = null
let _sessionGen = 0
let _pendingLogouts = 0
let _pendingLogins = 0
let _authTransitionChain: Promise<void> = Promise.resolve()
let _refreshPromise: Promise<RefreshResponse> | null = null
let _refreshGen = -1
const _inFlightRefreshes = new Set<Promise<RefreshResponse>>()
const _inFlightRefreshControllers = new Set<AbortController>()

export function getAccessToken() { return _accessToken }
export function setAccessToken(token: string) { _accessToken = token }
export function clearAccessToken() { _accessToken = null }
export function getSessionGeneration() { return _sessionGen }
export function bumpSessionGeneration() { _sessionGen += 1 }

/**
 * Serialize login and logout transitions onto a single queue so they can never interleave.
 * - Captures generation at enqueue time and drops stale logins before sending if logout intervened.
 * - Blocks new refreshes and aborts/drains all in-flight refreshes before sending login so a late
 *   refresh Set-Cookie from a previous user can never overwrite the newly logged-in session cookie.
 */
export function runExclusiveLogin<T>(
  performLogin: () => Promise<T>,
  commitLogin: (result: T) => void,
): Promise<T> {
  const enqueueGen = _sessionGen
  _pendingLogins += 1

  const run = _authTransitionChain
    .then(async () => {
      if (enqueueGen !== _sessionGen || _pendingLogouts > 0) {
        throw new Error('登入已被登出中斷')
      }

      // Abort and drain any previous in-flight refreshes before sending login
      for (const controller of _inFlightRefreshControllers) {
        controller.abort()
      }
      while (_inFlightRefreshes.size > 0) {
        await Promise.allSettled([..._inFlightRefreshes])
      }

      if (enqueueGen !== _sessionGen || _pendingLogouts > 0) {
        throw new Error('登入已被登出中斷')
      }

      const result = await performLogin()
      if (enqueueGen !== _sessionGen || _pendingLogouts > 0) {
        throw new Error('登入已被登出中斷')
      }
      bumpSessionGeneration()
      commitLogin(result)
      return result
    })
    .finally(() => {
      _pendingLogins = Math.max(0, _pendingLogins - 1)
    })

  _authTransitionChain = run.then(() => undefined, () => undefined)
  return run
}

/**
 * Run a mutually-exclusive logout flow serialized with login:
 * 1. Block new refresh calls, bump session generation, and abort all in-flight refresh requests immediately
 * 2. Wait for all in-flight refreshes across every generation to settle (bounded by abort + timeout)
 * 3. Execute the server cookie-clearing callback (propagates failure so caller can notify user)
 */
export function runExclusiveLogout(clearServerCookie: () => Promise<void>): Promise<void> {
  _pendingLogouts += 1
  _sessionGen += 1
  clearAccessToken()

  // Abort every in-flight refresh immediately so a hung refresh can never block logout or subsequent login
  for (const controller of _inFlightRefreshControllers) {
    controller.abort()
  }

  const run = _authTransitionChain
    .then(async () => {
      while (_inFlightRefreshes.size > 0) {
        await Promise.allSettled([..._inFlightRefreshes])
      }
      await clearServerCookie()
    })
    .finally(() => {
      _pendingLogouts = Math.max(0, _pendingLogouts - 1)
    })

  _authTransitionChain = run.then(() => undefined, () => undefined)
  return run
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
 * Uses AbortController + timeout so hung network connections cannot stall logout/login.
 */
export function refreshSessionToken(): Promise<RefreshResponse> {
  if (_pendingLogouts > 0 || _pendingLogins > 0) {
    return Promise.reject(new Error('Auth transition in progress'))
  }

  const genAtStart = _sessionGen
  if (_refreshPromise && _refreshGen === genAtStart) {
    return _refreshPromise
  }

  const controller = new AbortController()
  _inFlightRefreshControllers.add(controller)

  let p: Promise<RefreshResponse>
  p = axios
    .post<RefreshResponse>(
      `${BASE_URL}/auth/refresh`,
      {},
      { withCredentials: true, timeout: AUTH_REQUEST_TIMEOUT_MS, signal: controller.signal },
    )
    .then(({ data }) => {
      if (genAtStart === _sessionGen && _pendingLogouts === 0) {
        setAccessToken(data.accessToken)
      }
      return data
    })
    .finally(() => {
      _inFlightRefreshControllers.delete(controller)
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
    if (reqGen !== _sessionGen || _pendingLogouts > 0) {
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
      if (reqGen !== _sessionGen || _pendingLogouts > 0) {
        return Promise.reject(error)
      }
      originalRequest.headers.Authorization = `Bearer ${data.accessToken}`
      return apiClient(originalRequest)
    } catch (refreshError) {
      if (reqGen === _sessionGen && _pendingLogouts === 0 && isAuthInvalidError(refreshError)) {
        clearAccessToken()
        if (window.location.pathname !== '/login') {
          window.location.href = '/login'
        }
      }
      return Promise.reject(refreshError)
    }
  }
)
