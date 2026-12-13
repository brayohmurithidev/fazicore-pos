import { WifiOff } from 'lucide-react'
import { isTauri } from '@/hooks/useTauri'
import { useOfflineStore } from '@/stores/offline'
import { isLocalMode } from '@/lib/local-mode'

/** Shown on screens that need the internet, when the desktop app has none. */
export function NeedsInternet({ what }: { what?: string }) {
  const isOnline = useOfflineStore((s) => s.isOnline)
  if (!isTauri || isOnline || isLocalMode) return null
  return (
    <div className="flex items-center gap-2 mx-4 mt-4 sm:mx-6 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
      <WifiOff size={14} className="shrink-0" />
      <span>{what ?? 'This part'} needs the internet. Connect to use it; selling and stock keep working offline.</span>
    </div>
  )
}
