import { useEffect } from 'react'
import { isTauri } from '@/hooks/useTauri'

/**
 * Desktop only. The window has no native title bar, so give fullscreen a way
 * out: F11 toggles it and Escape leaves it.
 */
export function FullscreenKeys() {
  useEffect(() => {
    if (!isTauri) return
    let cancelled = false
    const onKey = async (e: KeyboardEvent) => {
      if (e.key !== 'F11' && e.key !== 'Escape') return
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      const win = getCurrentWindow()
      const full = await win.isFullscreen()
      if (cancelled) return
      if (e.key === 'F11') {
        e.preventDefault()
        await win.setFullscreen(!full)
      } else if (full) {
        await win.setFullscreen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { cancelled = true; window.removeEventListener('keydown', onKey) }
  }, [])
  return null
}
