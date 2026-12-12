import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useAuthStore } from '@/stores/auth'
import type { ApiOrder } from '@/types/api'

// A saved copy of recent sales so the Sales page still works with no internet: browse, search,
// reprint, and (for managers) record returns. Sales made while offline are shown too, marked
// "not sent yet", until the sync sends them and the real ones replace them.

const MAX_KEPT = 300

interface Store {
  orgSlug: string
  orders: ApiOrder[]
  pending: ApiOrder[]
  remember: (orders: ApiOrder[]) => void
  addPending: (o: ApiOrder) => void
  clearPending: () => void
}

const slug = () => useAuthStore.getState().orgSlug ?? ''

export const useSalesCache = create<Store>()(
  persist(
    (set, get) => ({
      orgSlug: '',
      orders: [],
      pending: [],
      remember: (incoming) => {
        if (incoming.length === 0) return
        const same = get().orgSlug === slug()
        const byId = new Map((same ? get().orders : []).map((o) => [o.id, o]))
        for (const o of incoming) byId.set(o.id, o)
        const orders = [...byId.values()]
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, MAX_KEPT)
        set({ orgSlug: slug(), orders, pending: same ? get().pending : [] })
      },
      addPending: (o) => set((s) => ({ orgSlug: slug(), pending: [o, ...(s.orgSlug === slug() ? s.pending : [])] })),
      clearPending: () => set({ pending: [] }),
    }),
    { name: 'fazi-sales-cache' }
  )
)

/** Saved sales for this business (nothing if the copy belongs to another business). */
export function cachedSales(): ApiOrder[] {
  const s = useSalesCache.getState()
  return s.orgSlug === slug() ? [...s.pending, ...s.orders] : []
}

let nextPendingId = -1
/** Build a placeholder for a sale made offline, from the same data that is queued for sending. */
export function pendingOrderFrom(p: {
  payment_method: string
  branch_id: number | null
  notes?: string
  discount_amount: number
  amount_paid: number
  customer_id?: number
  items: { product_id?: number; product_name: string; product_sku?: string; quantity: number; unit_price: number; discount_amount: number }[]
  cashier_name: string
  cashier_id: number
}): ApiOrder {
  const lineTotals = p.items.map((i) => Math.max(0, i.unit_price * i.quantity - i.discount_amount))
  const subtotal = lineTotals.reduce((a, b) => a + b, 0)
  const total = Math.max(0, subtotal - p.discount_amount)
  const stamp = Date.now()
  return {
    id: nextPendingId--, org_id: 0, branch_id: p.branch_id,
    order_number: `OFFLINE-${String(stamp).slice(-5)}`,
    customer_id: p.customer_id ?? null, cashier_id: p.cashier_id, cashier_name: p.cashier_name,
    status: 'completed', payment_method: p.payment_method as ApiOrder['payment_method'],
    payment_status: 'paid', subtotal, tax_amount: 0, discount_amount: p.discount_amount, total,
    amount_paid: p.amount_paid, change_given: Math.max(0, p.amount_paid - total),
    mpesa_ref: null, mpesa_amount: 0, cash_amount: p.payment_method === 'cash' ? p.amount_paid : 0,
    credit_customer_name: null, credit_customer_phone: null, notes: p.notes ?? null,
    voided_by: null, voided_at: null, void_reason: null, edited_by: null, edited_at: null,
    items: p.items.map((i, idx) => ({
      id: -(idx + 1), product_id: i.product_id ?? 0, product_name: i.product_name, product_sku: i.product_sku ?? null,
      quantity: i.quantity, unit_price: i.unit_price, discount_amount: i.discount_amount, total: lineTotals[idx],
      unit_id: null, unit_name: null, conversion_factor: 1,
    })),
    created_at: new Date(stamp).toISOString(),
  } as ApiOrder
}
