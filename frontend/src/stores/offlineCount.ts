import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api } from '@/lib/api'
import { orQueue } from '@/stores/outbox'
import { useAuthStore } from '@/stores/auth'
import { localGetProducts, localAdjustInventory } from '@/lib/local-commands'
import { isLocalMode } from '@/lib/local-mode'
import type { ApiStockCount, ApiStockCountLine } from '@/lib/queries'

// A stock take done on a device with no connection. The shelf numbers come from this device's own
// copy of the stock; when finished it is sent as ONE change (counted - expected per product).

interface OfflineCountState {
  orgSlug: string
  branchId: number | null
  startedAt: string
  lines: ApiStockCountLine[]
}

interface Store {
  count: OfflineCountState | null
  start: (branchId: number | null) => Promise<void>
  setCounts: (lines: { line_id: number; counted_qty: number | null }[]) => void
  finish: () => Promise<void>
  cancel: () => void
}

export const useOfflineCount = create<Store>()(
  persist(
    (set, get) => ({
      count: null,
      start: async (branchId) => {
        const products = (await localGetProducts()).filter((p) => p.is_active && p.track_inventory)
        const lines: ApiStockCountLine[] = []
        for (const p of products) {
          const variants = p.variants_json ? (JSON.parse(p.variants_json) as { id: number; name: string; sku: string | null; barcode: string | null; stock_quantity: number; is_active: boolean }[]) : []
          if (variants.length > 0) {
            // a parent only groups its variants; the variants hold the stock
            for (const v of variants.filter((x) => x.is_active)) {
              lines.push({ id: v.id, product_id: v.id, product_name: v.name, sku: v.sku, barcode: v.barcode, unit: p.unit, expected_qty: v.stock_quantity ?? 0, counted_qty: null, applied_change: null })
            }
          } else {
            lines.push({ id: p.id, product_id: p.id, product_name: p.name, sku: p.sku, barcode: p.barcode, unit: p.unit, expected_qty: p.stock_quantity, counted_qty: null, applied_change: null })
          }
        }
        lines.sort((a, b) => a.product_name.localeCompare(b.product_name))
        set({ count: { orgSlug: useAuthStore.getState().orgSlug ?? '', branchId, startedAt: new Date().toISOString(), lines } })
      },
      setCounts: (updates) =>
        set((s) => {
          if (!s.count) return s
          const m = new Map(updates.map((u) => [u.line_id, u.counted_qty]))
          return { count: { ...s.count, lines: s.count.lines.map((l) => (m.has(l.id) ? { ...l, counted_qty: m.get(l.id) ?? null } : l)) } }
        }),
      finish: async () => {
        const c = get().count
        if (!c) return
        const payload = {
          branch_id: c.branchId,
          name: 'Offline stock take',
          lines: c.lines
            .filter((l) => l.counted_qty != null)
            .map((l) => ({ product_id: l.product_id, expected_qty: l.expected_qty, counted_qty: l.counted_qty })),
        }
        // Standalone edition: there is no server, so the correction is applied right here
        if (isLocalMode) {
          for (const l of payload.lines) {
            const diff = Math.round(((l.counted_qty as number) - l.expected_qty) * 1000) / 1000
            if (diff !== 0) await localAdjustInventory(l.product_id, diff)
          }
          set({ count: null })
          return
        }
        // Normally goes straight to the queue; if the connection came back it is sent right away
        await orQueue('stock.count', payload, () => api.post('/sync/ops', { ops: [{ op_id: crypto.randomUUID(), type: 'stock.count', payload }] }).then((r) => {
          const res = (r.data as { status: string; detail?: string }[])[0]
          if (res?.status === 'rejected') throw new Error(res.detail ?? 'The stock take was refused')
          return r.data
        }))
        set({ count: null })
      },
      cancel: () => set({ count: null }),
    }),
    { name: 'fazi-offline-count' }
  )
)

export function offlineCountAsApi(c: OfflineCountState): ApiStockCount {
  return {
    id: -1, branch_id: c.branchId, name: 'Offline stock take', status: 'open', created_by_name: null,
    created_at: c.startedAt, completed_at: null, lines_total: c.lines.length,
    lines_counted: c.lines.filter((l) => l.counted_qty != null).length, lines: c.lines,
  }
}
