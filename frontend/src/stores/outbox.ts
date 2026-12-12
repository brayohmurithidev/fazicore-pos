import { toast } from '@/lib/toast'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api } from '@/lib/api'
import { isTauri } from '@/hooks/useTauri'
import { useAuthStore } from '@/stores/auth'

// Things done while offline (an expense, a stock change) wait here and are sent to the server
// when the connection is back. Each carries its own id, so a retry is never applied twice.

export type OutboxOp = {
  op_id: string
  type: 'expense.create' | 'stock.adjust' | 'stock.count' | 'order.return' | 'attendance.shift'
  payload: Record<string, unknown>
  created_at: string
  org_slug: string
  user_id: string
}
export type RejectedOp = OutboxOp & { detail: string }

interface OutboxState {
  ops: OutboxOp[]
  rejected: RejectedOp[]
  enqueue: (type: OutboxOp['type'], payload: Record<string, unknown>) => void
  dismissRejected: (op_id: string) => void
}

export const useOutboxStore = create<OutboxState>()(
  persist(
    (set) => ({
      ops: [],
      rejected: [],
      enqueue: (type, payload) => {
        const { user, orgSlug } = useAuthStore.getState()
        const op: OutboxOp = {
          op_id: crypto.randomUUID(),
          type,
          payload,
          created_at: new Date().toISOString(),
          org_slug: orgSlug ?? '',
          user_id: String(user?.id ?? ''),
        }
        set((s) => ({ ops: [...s.ops, op] }))
        toast.info('No internet: saved on this device. It will be sent automatically.')
      },
      dismissRejected: (op_id) => set((s) => ({ rejected: s.rejected.filter((r) => r.op_id !== op_id) })),
    }),
    { name: 'fazi-outbox' }
  )
)

export const isNoResponse = (e: unknown) => !(e as { response?: unknown })?.response

/** Run a server call; on desktop, if there is no connection, keep it for later instead of failing. */
export async function orQueue<T>(
  type: OutboxOp['type'],
  payload: Record<string, unknown>,
  call: () => Promise<T>
): Promise<T | { queued: true }> {
  if (!isTauri) return call()
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    useOutboxStore.getState().enqueue(type, payload)
    return { queued: true }
  }
  try {
    return await call()
  } catch (e) {
    if (isNoResponse(e)) {
      useOutboxStore.getState().enqueue(type, payload)
      return { queued: true }
    }
    throw e
  }
}

let flushing = false

/** Send everything that belongs to the signed-in person. Safe to call any time. */
export async function flushOutbox(): Promise<void> {
  if (flushing) return
  const { user, orgSlug, accessToken } = useAuthStore.getState()
  if (!user || !accessToken || accessToken === 'local') return
  const mine = useOutboxStore
    .getState()
    .ops.filter((o) => o.user_id === String(user.id) && o.org_slug === (orgSlug ?? ''))
  if (mine.length === 0) return
  flushing = true
  try {
    const batch = mine.slice(0, 100)
    const { data } = await api.post<{ op_id: string; status: string; detail?: string }[]>('/sync/ops', {
      ops: batch.map(({ op_id, type, payload }) => ({ op_id, type, payload })),
    })
    const done = new Set(data.map((r) => r.op_id))
    const refused = new Map(data.filter((r) => r.status === 'rejected').map((r) => [r.op_id, r.detail ?? 'Rejected']))
    useOutboxStore.setState((s) => ({
      ops: s.ops.filter((o) => !done.has(o.op_id)),
      rejected: [
        ...s.rejected,
        ...batch.filter((o) => refused.has(o.op_id)).map((o) => ({ ...o, detail: refused.get(o.op_id)! })),
      ],
    }))
  } catch {
    // still offline or server busy: keep everything and try again later
  } finally {
    flushing = false
  }
}
