import axios, { AxiosError } from 'axios'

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

export const apiClient = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // send httpOnly refresh cookie
  headers: { 'Content-Type': 'application/json' },
})

// In-memory token storage (never localStorage)
let _accessToken: string | null = null
let _sessionGen = 0
let _refreshPromise: Promise<RefreshResponse> | null = null

export function getAccessToken() { return _accessToken }
export function setAccessToken(token: string) { _accessToken = token }
export function clearAccessToken() { _accessToken = null }
export function getSessionGeneration() { return _sessionGen }
export function bumpSessionGeneration() { _sessionGen += 1 }

/**
 * Check whether an axios error represents a definite auth failure (401/403)
 * vs a transient network / rate-limit / 5xx error.
 */
export function isAuthInvalidError(err: unknown): boolean {
  const status = (err as AxiosError)?.response?.status
  return status === 401 || status === 403
}

/**
 * Single-flight shared refresh across AppInitializer and 401 response interceptor.
 * Uses sessionGeneration so an in-flight refresh can never resurrect a logged-out session.
 */
export function refreshSessionToken(): Promise<RefreshResponse> {
  if (_refreshPromise) return _refreshPromise

  const genAtStart = _sessionGen
  _refreshPromise = axios
    .post<RefreshResponse>(`${BASE_URL}/auth/refresh`, {}, { withCredentials: true })
    .then(({ data }) => {
      if (genAtStart === _sessionGen) {
        setAccessToken(data.accessToken)
      }
      return data
    })
    .finally(() => {
      _refreshPromise = null
    })

  return _refreshPromise
}

// Attach access token to every request
apiClient.interceptors.request.use((config) => {
  const token = getAccessToken()
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as typeof error.config & { _retry?: boolean }

    if (!originalRequest || error.response?.status !== 401 || originalRequest._retry) {
      return Promise.reject(error)
    }

    // login / refresh 本身失敗時不重試、不強制導頁，直接 reject 讓表單顯示錯誤
    if (originalRequest.url?.includes('/auth/refresh') || originalRequest.url?.includes('/auth/login')) {
      if (originalRequest.url?.includes('/auth/refresh')) {
        clearAccessToken()
      }
      return Promise.reject(error)
    }

    originalRequest._retry = true
    const genBefore = getSessionGeneration()

    try {
      const data = await refreshSessionToken()
      if (genBefore !== getSessionGeneration()) {
        return Promise.reject(error)
      }
      originalRequest.headers!.Authorization = `Bearer ${data.accessToken}`
      return apiClient(originalRequest)
    } catch (refreshError) {
      if (isAuthInvalidError(refreshError)) {
        clearAccessToken()
        if (window.location.pathname !== '/login') {
          window.location.href = '/login'
        }
      }
      return Promise.reject(refreshError)
    }
  }
)
