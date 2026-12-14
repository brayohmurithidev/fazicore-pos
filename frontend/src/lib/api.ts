import axios from 'axios'
import { useAuthStore } from '@/stores/auth'
import { isLocalMode } from '@/lib/local-mode'
import { isTauri } from '@/hooks/useTauri'

const MINIO_INTERNAL = 'http://minio:9000/'
const MINIO_PUBLIC = import.meta.env.VITE_MINIO_PUBLIC_URL ?? 'http://localhost:9002/'

export function resolveImageUrl(url: string | null | undefined): string | null {
  if (!url) return null
  if (url.startsWith(MINIO_INTERNAL)) return url.replace(MINIO_INTERNAL, MINIO_PUBLIC)
  return url
}

export const api = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL ?? ''}/api/v1`,
  // The server notes which app a change came from, for the audit log
  headers: { 'Content-Type': 'application/json', 'X-Client': isTauri ? 'desktop' : 'web' },
})

api.interceptors.request.use((config) => {
  // The offline edition has no server. Without this, a screen that still asks the server gets the
  // app's own index.html back (a string) and crashes on `.filter`. Fail fast instead, so the
  // screen falls back to its empty/default state.
  if (isLocalMode) return Promise.reject(new Error('This needs the online edition'))
  // Read the live store, not localStorage: the desktop app deliberately keeps the session out of
  // localStorage (closing the app signs you out), so the saved copy has no token there.
  const state = useAuthStore.getState()
  if (state.accessToken && state.accessToken !== 'local') {
    config.headers.Authorization = `Bearer ${state.accessToken}`
  }
  if (state.orgSlug) {
    config.headers['X-Org-Slug'] = state.orgSlug
  }
  return config
})

api.interceptors.response.use(
  (r) => r,
  async (error) => {
    const original = error.config
    if (error.response?.status === 401 && !original._retry) {
      original._retry = true
      {
        const state = useAuthStore.getState()
        if (state.refreshToken) {
          try {
            const { data } = await axios.post(
              `${import.meta.env.VITE_API_URL ?? ''}/api/v1/auth/refresh`,
              { refresh_token: state.refreshToken },
            )
            // Update Zustand store so useOfflineSync re-pushes the fresh token to the Rust sync worker
            useAuthStore.getState().setTokens(data.access_token, data.refresh_token ?? null)
            original.headers.Authorization = `Bearer ${data.access_token}`
            return api(original)
          } catch {
            useAuthStore.getState().logout()
            window.location.href = '/login'
          }
        }
      }
    }
    return Promise.reject(error)
  }
)
