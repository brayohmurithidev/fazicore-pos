// Reports for the standalone (offline) edition, worked out from the sales kept on this computer.
// "Day" always means the shop's own calendar day, not UTC.
import { localGetOrders, localGetVoids, localGetProducts, localGetShifts, type LocalOrder } from '@/lib/local-commands'
import type { ApiDailySummary, ApiShiftReport, ApiStockLevel, ApiVoidLog } from '@/types/api'

export type ReportPeriod = 'day' | 'week' | 'month'

/** Receipt number shown to the customer: 0001, 0002... (older sales keep their short code). */
export const receiptNumber = (o: { id: string; receipt_no?: number | null }) =>
  o.receipt_no ? String(o.receipt_no).padStart(4, '0') : o.id.slice(0, 8).toUpperCase()

export const dayOf = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00`)
  d.setDate(d.getDate() + n)
  return dayOf(d.toISOString())
}
export const today = () => dayOf(new Date().toISOString())

/** day = today, week = the last 7 days, month = the last 30 days. */
export function periodRange(period: ReportPeriod | string | undefined, from?: string, to?: string) {
  const end = to ?? today()
  if (from) return { from, to: end }
  const back = period === 'month' ? 29 : period === 'week' ? 6 : 0
  return { from: addDays(end, -back), to: end }
}

/** Sales in the range, without voided ones. */
export async function salesBetween(from: string, to: string): Promise<LocalOrder[]> {
  const [orders, voids] = await Promise.all([localGetOrders(100000, 0, from, to), localGetVoids()])
  const gone = new Set(voids.map(([id]) => id))
  return orders.filter((o) => !gone.has(o.id))
}

export async function dailySeries(from: string, to: string) {
  const by = new Map<string, { date: string; revenue: number; transactions: number; discount_total: number }>()
  for (const o of await salesBetween(from, to)) {
    const k = dayOf(o.created_at)
    const r = by.get(k) ?? { date: k, revenue: 0, transactions: 0, discount_total: 0 }
    r.revenue += o.total; r.transactions += 1; r.discount_total += o.discount
    by.set(k, r)
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export async function byPayment(from: string, to: string) {
  const by = new Map<string, { payment_method: string; count: number; total: number }>()
  for (const o of await salesBetween(from, to)) {
    const r = by.get(o.payment_method) ?? { payment_method: o.payment_method, count: 0, total: 0 }
    r.count += 1; r.total += o.total
    by.set(o.payment_method, r)
  }
  return [...by.values()].sort((a, b) => b.total - a.total)
}

export async function byCashier(from: string, to: string) {
  const by = new Map<string, { cashier_id: number | null; cashier_name: string; count: number; total: number }>()
  for (const o of await salesBetween(from, to)) {
    const name = o.cashier_name ?? 'Unknown'
    const r = by.get(name) ?? { cashier_id: o.cashier_id, cashier_name: name, count: 0, total: 0 }
    r.count += 1; r.total += o.total
    by.set(name, r)
  }
  return [...by.values()].sort((a, b) => b.total - a.total)
}

/** Revenue, cost and profit per product. Cost is what the product's cost is set to now. */
export async function productsReport(from: string, to: string, sortBy: string | undefined) {
  const cost = new Map((await localGetProducts()).map((p) => [p.id, p.cost ?? 0]))
  const by = new Map<number, { product_id: number; name: string; sku?: string; qty_sold: number; revenue: number; cost: number }>()
  for (const o of await salesBetween(from, to)) {
    for (const it of o.items) {
      const r = by.get(it.product_id) ?? { product_id: it.product_id, name: it.name, sku: it.sku ?? undefined, qty_sold: 0, revenue: 0, cost: 0 }
      r.qty_sold += it.qty; r.revenue += it.subtotal; r.cost += (it.cost ?? cost.get(it.product_id) ?? 0) * it.qty
      by.set(it.product_id, r)
    }
  }
  const rows = [...by.values()].map((r) => {
    const profit = r.revenue - r.cost
    return { ...r, profit, profit_margin: r.revenue > 0 ? (profit / r.revenue) * 100 : 0 }
  })
  const key = sortBy === 'profit' ? 'profit' : sortBy === 'qty' ? 'qty_sold' : 'revenue'
  return rows.sort((a, b) => b[key] - a[key])
}

export async function dailySummary(day: string): Promise<ApiDailySummary> {
  const orders = await salesBetween(day, day)
  const [allOrders, voidList] = await Promise.all([localGetOrders(100000, 0, day, day), localGetVoids()])
  const voidIds = new Set(voidList.map(([id]) => id))
  const voided = allOrders.filter((o) => voidIds.has(o.id))
  const total = orders.reduce((s, o) => s + o.total, 0)
  const sum = (m: string) => orders.filter((o) => o.payment_method === m).reduce((s, o) => s + o.total, 0)
  const tops = new Map<string, { name: string; qty: number; revenue: number }>()
  for (const o of orders) for (const it of o.items) {
    const r = tops.get(it.name) ?? { name: it.name, qty: 0, revenue: 0 }
    r.qty += it.qty; r.revenue += it.subtotal
    tops.set(it.name, r)
  }
  const pay = await byPayment(day, day)
  const cash = await byCashier(day, day)
  return {
    report_date: day, total_revenue: total, total_orders: orders.length,
    avg_order_value: orders.length ? total / orders.length : 0,
    total_discount: orders.reduce((s, o) => s + o.discount, 0),
    total_voids: voided.length, void_amount: voided.reduce((s, o) => s + o.total, 0),
    cash_total: sum('cash'), mpesa_total: sum('mpesa'), credit_total: sum('credit'), mpesa_cash_total: sum('mpesa_cash'),
    by_payment: pay.map((p) => ({ method: p.payment_method, count: p.count, total: p.total })),
    by_cashier: cash,
    top_products: [...tops.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10),
  }
}

export async function shiftReport(day: string, userId?: number): Promise<ApiShiftReport[]> {
  const shifts = (await localGetShifts(day)).filter((s) => !userId || s.user_id === userId)
  const orders = await salesBetween(addDays(day, -1), addDays(day, 1))
  return shifts.map((s) => {
    const mine = orders.filter((o) => o.cashier_id === s.user_id && o.created_at >= s.clock_in && (!s.clock_out || o.created_at <= s.clock_out))
    const cashSales = mine.filter((o) => o.payment_method === 'cash').reduce((t, o) => t + o.total, 0)
    return {
      attendance_id: s.id, user_id: s.user_id, user_name: s.user_name ?? 'Unknown', clock_in: s.clock_in, clock_out: s.clock_out,
      opening_float: s.opening_float, closing_cash: s.closing_cash, shift_notes: null,
      sales_count: mine.length, sales_total: mine.reduce((t, o) => t + o.total, 0), cash_sales: cashSales,
      mpesa_sales: mine.filter((o) => o.payment_method === 'mpesa').reduce((t, o) => t + o.total, 0),
      expected_cash: s.expected_cash,
      till_expenses: s.till_expenses,
      variance: s.closing_cash != null ? s.closing_cash - s.expected_cash : null,
    }
  })
}

export async function stockLevels(includeZero?: boolean): Promise<ApiStockLevel[]> {
  return (await localGetProducts())
    .filter((p) => p.is_active && p.track_inventory && (includeZero !== false || p.stock_quantity > 0))
    .map((p) => ({
      product_id: p.id, product_name: p.name, sku: p.sku, category_name: p.category_name, branch_id: null, branch_name: null,
      quantity: p.stock_quantity, min_stock: p.min_stock, cost: p.cost ?? 0, price: p.price,
      stock_value: p.stock_quantity * (p.cost ?? 0),
      status: p.stock_quantity <= 0 ? 'out_of_stock' as const : p.stock_quantity <= p.min_stock ? 'low' as const : 'ok' as const,
    }))
}

export async function voidLog(from: string, to: string): Promise<ApiVoidLog[]> {
  const [orders, voidList] = await Promise.all([localGetOrders(100000, 0, from, to), localGetVoids()])
  const reasons = new Map(voidList)
  return orders.filter((o) => reasons.has(o.id)).map((o, i) => ({
    order_id: -(i + 1), order_number: receiptNumber(o), voided_at: o.created_at, voided_by_name: null,
    void_reason: reasons.get(o.id) ?? null, cashier_name: o.cashier_name, branch_id: null, branch_name: null,
    total: o.total, payment_method: o.payment_method, items_count: o.items.length,
  }))
}
