import { QueryClient } from '@tanstack/react-query'
import { isLocalMode } from '@/lib/local-mode'

// Online app: data counts as fresh for 15 s. Within that window, moving between pages reuses
// what is already loaded (no duplicate requests); after it, coming back to a page or to the window
// refetches in the background, so nothing stays stale for long. Standalone edition reads local
// SQLite, so it always re-reads.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: isLocalMode
      ? { retry: false, refetchOnWindowFocus: true }
      : { staleTime: 15_000, refetchOnWindowFocus: true, refetchOnReconnect: true },
  },
})
