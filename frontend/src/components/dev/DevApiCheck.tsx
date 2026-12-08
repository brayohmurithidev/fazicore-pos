import { useEffect, useState } from 'react'

const API_BASE: string = import.meta.env.VITE_API_URL ?? ''

/**
 * Dev builds only: checks once on startup that the API answers, and shows a
 * banner if not. The usual cause is `.env` pointing at localhost with no
 * backend running, which otherwise shows up as a confusing login error.
 */
export function DevApiCheck() {
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const check = async () => {
      const ctrl = new AbortController()
      const abort = setTimeout(() => ctrl.abort(), 5000)
      try {
        const r = await fetch(`${API_BASE}/health`, { signal: ctrl.signal })
        const ok = r.ok && (r.headers.get('content-type') ?? '').includes('json')
        if (!ok) throw new Error(`HTTP ${r.status}`)
        if (!stopped) setProblem(null)
      } catch {
        const shown = API_BASE || '(not set, so this dev server)'
        const local = !API_BASE || /localhost|127\.0\.0\.1/.test(API_BASE)
        const msg =
          `API not reachable at ${shown}.` +
          (local
            ? ' Start the backend (docker compose up -d in backend/), or set VITE_API_URL in frontend/.env to https://fazistore-api.fazilabs.com.'
            : ' Check your network, VITE_API_URL in frontend/.env, and that the API allows this origin (CORS_ORIGINS).')
        console.error(`[dev] ${msg}`)
        if (!stopped) {
          setProblem(msg)
          // Keep checking so the banner clears itself once the API is back.
          timer = setTimeout(check, 5000)
        }
      } finally {
        clearTimeout(abort)
      }
    }

    check()
    return () => { stopped = true; if (timer) clearTimeout(timer) }
  }, [])

  if (!problem) return null
  return (
    <div
      role="alert"
      className="fixed top-0 inset-x-0 z-[9999] bg-red-600 text-white text-xs font-medium px-4 py-2 flex items-center justify-between gap-4"
    >
      <span>{problem}</span>
      <button onClick={() => setProblem(null)} className="underline flex-shrink-0">Dismiss</button>
    </div>
  )
}
