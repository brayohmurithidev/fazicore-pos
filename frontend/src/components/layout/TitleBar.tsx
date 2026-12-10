import { useEffect, useMemo, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Minus, Maximize2, Square, X, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useOfflineStore } from '@/stores/offline'
import { useThemeStore } from '@/stores/theme'

export function TitleBar() {
  // Defer construction to render time — module-level call would throw in browser
  const win = useMemo(() => getCurrentWindow(), [])
  const [maximized, setMaximized] = useState(false)
  const pending = useOfflineStore((s) => s.syncStatus?.pending_count ?? 0)
  const dark = useThemeStore((s) => s.chrome === 'dark')
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    win.isMaximized().then(setMaximized)

    let cleanup: (() => void) | null = null
    win.onResized(async () => {
      setMaximized(await win.isMaximized())
    }).then((unlisten) => {
      cleanup = unlisten
    })

    return () => { cleanup?.() }
  }, [])

  return (
    <div
      data-tauri-drag-region
      className={cn('h-9 flex items-center flex-shrink-0 border-b select-none z-50', dark ? 'bg-[#0C0E13] border-white/5' : 'bg-gray-100 border-gray-200')}
    >
      {/* Pending sync (left, only when something is waiting) */}
      <div data-tauri-drag-region className="flex items-center px-4 min-w-[160px] pointer-events-none">
        {pending > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300">
            <RefreshCw size={10} />
            {pending} {pending === 1 ? 'sale' : 'sales'} waiting to sync
          </span>
        )}
      </div>

      {/* Date and time (centre) */}
      <div data-tauri-drag-region className="flex-1 h-full flex items-center justify-center pointer-events-none">
        <span className={cn('text-[12px] font-medium tabular-nums', dark ? 'text-gray-400' : 'text-gray-500')}>
          {now.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
          <span className={cn('mx-2', dark ? 'text-gray-600' : 'text-gray-400')}>·</span>
          {now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>

      {/* Spacer (160 = 40 + the 120px of window buttons) keeps the clock centred */}
      <div data-tauri-drag-region className="min-w-[40px]" />

      {/* Window controls */}
      <div className="flex items-center h-full">
        <button
          onClick={() => win.minimize()}
          title="Minimize"
          className={cn(
            'w-10 h-full flex items-center justify-center',
            'text-gray-500 transition-colors',
            dark ? 'hover:text-white hover:bg-white/10' : 'hover:text-gray-900 hover:bg-black/5'
          )}
        >
          <Minus size={12} />
        </button>
        <button
          onClick={() => win.toggleMaximize()}
          title={maximized ? 'Restore' : 'Maximize'}
          className={cn(
            'w-10 h-full flex items-center justify-center',
            'text-gray-500 transition-colors',
            dark ? 'hover:text-white hover:bg-white/10' : 'hover:text-gray-900 hover:bg-black/5'
          )}
        >
          {maximized ? <Square size={11} /> : <Maximize2 size={11} />}
        </button>
        <button
          onClick={() => win.close()}
          title="Close"
          className={cn(
            'w-10 h-full flex items-center justify-center',
            'text-gray-500 hover:text-white hover:bg-red-500 transition-colors'
          )}
        >
          <X size={12} />
        </button>
      </div>
    </div>
  )
}
