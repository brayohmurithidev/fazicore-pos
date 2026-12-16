import { useActiveBranchId } from '@/stores/branch'
import { Fragment, useState } from 'react'
import { useNavigate } from 'react-router'
import type { ApiDailySummary } from '@/types/api'
import {
  BarChart3, TrendingUp, Package, CreditCard, Download, Loader2,
  ArrowUpRight, ArrowDownRight, CalendarDays, Users, Layers, Ban, ChevronLeft, ChevronRight,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import {
  useAnalyticsSummary, useAnalyticsByPayment, useAnalyticsByCashier,
  useReorderSuggestions, useInventoryAging,
  useDailySummary, useShiftReport, useOrders, useExpenditures, useStockLevels, useVoidLog,
  useMpesaTransactionsByDate,
  useMpesaReconciliation,
} from '@/lib/queries'
import { useFeature, useFeatureFlags } from '@/hooks/useFeature'
import { UpgradeWall } from '@/components/shared/UpgradeWall'
import { useAuthStore } from '@/stores/auth'
import { isLocalMode } from '@/lib/local-mode'
import { periodRange, productsReport, dayOf } from '@/lib/localReports'
import { cn } from '@/lib/utils'

const fmt = (n: number) => `KES ${n.toLocaleString('en-KE', { minimumFractionDigits: 0 })}`
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`
const fmtTime = (iso: string | null | undefined) => {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })
}
const today = () => dayOf(new Date().toISOString())

type Period = 'day' | 'week' | 'month'
type ReportTab = 'sales' | 'daily' | 'shift' | 'inventory' | 'stock' | 'products' | 'credit' | 'voids' | 'mpesa'

// ── PDF Print ─────────────────────────────────────────────────────────────────

function printReport(title: string) {
  const style = document.createElement('style')
  style.innerHTML = `
    @media print {
      body > *:not(#print-area) { display: none !important; }
      #print-area { display: block !important; }
      .no-print { display: none !important; }
    }
  `
  document.head.appendChild(style)
  const area = document.getElementById('print-area')
  if (area) {
    area.style.display = 'block'
    const heading = document.createElement('h2')
    heading.textContent = title
    heading.style.cssText = 'font-size:18px;font-weight:bold;margin-bottom:16px;'
    area.prepend(heading)
  }
  window.print()
  document.head.removeChild(style)
  if (area) area.querySelector('h2')?.remove()
}

// ── Stat card helper ──────────────────────────────────────────────────────────

function Stat({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1">{label}</div>
        <div className={cn('text-2xl font-bold', color)}>{value}</div>
        {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
      </CardContent>
    </Card>
  )
}

// ── Daily Summary Tab ─────────────────────────────────────────────────────────

const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const shiftDay = (iso: string, delta: number) => {
  const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + delta); return isoLocal(d)
}

function Delta({ now, before }: { now: number; before: number }) {
  if (before <= 0) return null
  const change = ((now - before) / before) * 100
  const up = change >= 0
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-[11px] font-semibold', up ? 'text-green-600' : 'text-red-600')}>
      {up ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}{Math.abs(change).toFixed(0)}% vs previous day
    </span>
  )
}

function HourlyChart({ date }: { date: string }) {
  const { data: orders = [] } = useOrders({ date_from: date, date_to: date, limit: 500 })
  const hours = Array<number>(24).fill(0)
  for (const o of orders) {
    if (o.status === 'voided' || o.status === 'cancelled') continue
    const h = new Date(o.created_at).getHours()
    if (!isNaN(h)) hours[h] += o.total
  }
  const first = hours.findIndex((v) => v > 0)
  if (first < 0) return null
  const last = hours.length - 1 - [...hours].reverse().findIndex((v) => v > 0)
  const from = Math.max(0, Math.min(first, 7)), to = Math.min(23, Math.max(last, 19))
  const slice = hours.slice(from, to + 1)
  const max = Math.max(...slice, 1)
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-sm">Sales by hour</CardTitle></CardHeader>
      <CardContent>
        <div className="flex items-end gap-1 h-32">
          {slice.map((v, i) => (
            <div key={i} className="flex-1 flex flex-col items-center justify-end h-full" title={`${String(from + i).padStart(2, '0')}:00 — ${fmt(v)}`}>
              <div className="w-full rounded-t bg-amber-500/80" style={{ height: `${(v / max) * 100}%`, minHeight: v > 0 ? 3 : 0 }} />
            </div>
          ))}
        </div>
        <div className="flex gap-1 mt-1">
          {slice.map((_, i) => (
            <div key={i} className="flex-1 text-center text-[9px] text-gray-400">{(from + i) % 2 === 0 ? String(from + i).padStart(2, '0') : ''}</div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

function downloadDailyCsv(d: ApiDailySummary, expenses: number) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`
  const rows: (string | number)[][] = [
    ['Date', d.report_date], ['Revenue', d.total_revenue], ['Orders', d.total_orders], ['Average order', d.avg_order_value],
    ['Discounts', d.total_discount], ['Voids', d.total_voids], ['Expenses', expenses], ['Revenue minus expenses', d.total_revenue - expenses], [],
    ['Payment method', 'Transactions', 'Total'], ...d.by_payment.map((r) => [r.method, r.count, r.total]), [],
    ['Product', 'Qty', 'Revenue'], ...d.top_products.map((r) => [r.name, r.qty, r.revenue]),
  ]
  const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `daily-report-${d.report_date}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

function DailyTab() {
  const navigate = useNavigate()
  const [reportDate, setReportDate] = useState(today())
  const { data, isLoading } = useDailySummary({ report_date: reportDate })
  const { data: before } = useDailySummary({ report_date: shiftDay(reportDate, -1) })
  const { data: expenseRows } = useExpenditures({ date_from: reportDate, date_to: reportDate })
  const expenses = (expenseRows ?? []).reduce((s, x) => s + x.amount, 0)
  const isToday = reportDate === isoLocal(new Date())
  const isYesterday = reportDate === shiftDay(isoLocal(new Date()), -1)
  const chip = (active: boolean) => cn(
    'px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors',
    active ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400',
  )

  return (
    <div id="print-area" className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 no-print">
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" onClick={() => setReportDate(shiftDay(reportDate, -1))}><ChevronLeft size={15} /></Button>
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={isToday} onClick={() => setReportDate(shiftDay(reportDate, 1))}><ChevronRight size={15} /></Button>
        <button className={chip(isToday)} onClick={() => setReportDate(isoLocal(new Date()))}>Today</button>
        <button className={chip(isYesterday)} onClick={() => setReportDate(shiftDay(isoLocal(new Date()), -1))}>Yesterday</button>
        <Input type="date" value={reportDate} max={isoLocal(new Date())} onChange={e => e.target.value && setReportDate(e.target.value)} className="w-40 h-8 text-sm" />
        <span className="text-sm font-semibold text-gray-700 ml-1">
          {new Date(reportDate + 'T00:00:00').toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </span>
        {data && (
          <Button size="sm" variant="outline" className="h-8 gap-1.5 ml-auto" onClick={() => downloadDailyCsv(data, expenses)}>
            <Download size={13} />CSV
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-gray-400"><Loader2 size={16} className="animate-spin" /> Loading…</div>
      ) : !data ? null : data.total_orders === 0 && expenses === 0 ? (
        <Card>
          <CardContent className="py-14 text-center">
            <CalendarDays size={30} className="mx-auto text-gray-300 mb-3" />
            <p className="text-sm font-semibold text-gray-700">{isToday ? 'No sales yet today' : 'No sales on this day'}</p>
            <p className="text-xs text-gray-400 mt-1">Completed sales show up here as soon as they are paid.</p>
            {isToday && <Button size="sm" className="mt-4" onClick={() => navigate('/pos')}>New Sale</Button>}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card><CardContent className="p-4">
              <div className="text-xs text-gray-500 font-semibold uppercase tracking-wide mb-1">Revenue</div>
              <div className="text-2xl font-bold">{fmt(data.total_revenue)}</div>
              <div className="text-xs text-gray-400 mt-0.5">{data.total_orders} orders</div>
              {before && <Delta now={data.total_revenue} before={before.total_revenue} />}
            </CardContent></Card>
            <Stat label="Avg Order" value={fmt(data.avg_order_value)} />
            <Stat label="Expenses" value={fmt(expenses)} sub={expenseRows ? `${expenseRows.length} ${expenseRows.length === 1 ? 'entry' : 'entries'}` : undefined} color="text-red-600" />
            <Stat label="Revenue − expenses" value={fmt(data.total_revenue - expenses)} sub="Before cost of goods" color={data.total_revenue - expenses < 0 ? 'text-red-600' : 'text-green-700'} />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Cash" value={fmt(data.cash_total)} />
            <Stat label="M-Pesa" value={fmt(data.mpesa_total + (data.mpesa_cash_total ?? 0))} />
            <Stat label="On credit" value={fmt(data.credit_total)} color="text-amber-600" />
            <Stat label="Discounts / Voids" value={fmt(data.total_discount)} sub={`${data.total_voids} voids · ${fmt(data.void_amount)}`} />
          </div>

          <HourlyChart date={reportDate} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Payment Breakdown</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {data.by_payment.length === 0 ? (
                  <p className="text-sm text-gray-400">No sales</p>
                ) : data.by_payment.map(row => (
                  <div key={row.method} className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium capitalize">{row.method}</div>
                      <div className="text-xs text-gray-400">{row.count} transactions</div>
                    </div>
                    <div className="text-sm font-semibold">{fmt(row.total)}</div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">By Cashier</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {data.by_cashier.length === 0 ? (
                  <p className="text-sm text-gray-400">No sales</p>
                ) : data.by_cashier.map(row => (
                  <div key={row.cashier_id} className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">{row.cashier_name}</div>
                      <div className="text-xs text-gray-400">{row.count} sales</div>
                    </div>
                    <div className="text-sm font-semibold">{fmt(row.total)}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {data.top_products.length > 0 && (
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Top Products</CardTitle></CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-xs text-gray-500 border-b">{['Product', 'Qty', 'Revenue'].map(h => <th key={h} className="text-left pb-2 pr-4">{h}</th>)}</tr></thead>
                    <tbody>
                      {data.top_products.map((p, i) => (
                        <tr key={i} className="border-b border-gray-50">
                          <td className="py-2 pr-4 font-medium">{p.name}</td>
                          <td className="py-2 pr-4">{p.qty}</td>
                          <td className="py-2 font-semibold">{fmt(p.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}

// ── Shift Report Tab ──────────────────────────────────────────────────────────

function ShiftTab() {
  const [reportDate, setReportDate] = useState(today())
  const { data: shifts = [], isLoading } = useShiftReport({ report_date: reportDate })

  const totalSales = shifts.reduce((s, r) => s + r.sales_total, 0)
  const totalVariance = shifts.reduce((s, r) => s + (r.variance ?? 0), 0)

  return (
    <div id="print-area" className="space-y-5">
      <div className="flex items-center gap-3 no-print">
        <Input type="date" value={reportDate} onChange={e => setReportDate(e.target.value)} className="w-44 h-8 text-sm" />
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-gray-400"><Loader2 size={16} className="animate-spin" /> Loading…</div>
      ) : shifts.length === 0 ? (
        <p className="text-sm text-gray-400">No shifts recorded for this date.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Stat label="Cashiers" value={`${shifts.length}`} />
            <Stat label="Total Sales" value={fmt(totalSales)} />
            <Stat
              label="Net Float Variance"
              value={fmt(totalVariance)}
              color={totalVariance >= 0 ? 'text-green-700' : 'text-red-600'}
              sub={totalVariance >= 0 ? 'surplus' : 'shortage'}
            />
          </div>

          {shifts.map(shift => {
            const hours = shift.clock_out
              ? ((new Date(shift.clock_out).getTime() - new Date(shift.clock_in).getTime()) / 3_600_000).toFixed(1)
              : null
            return (
              <Card key={shift.attendance_id}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm">{shift.user_name}</CardTitle>
                    <span className="text-xs text-gray-400">
                      {fmtTime(shift.clock_in)} — {shift.clock_out ? fmtTime(shift.clock_out) : 'Active'}
                      {hours && ` (${hours}h)`}
                    </span>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                    <div><div className="text-xs text-gray-500 mb-0.5">Sales</div><div className="font-semibold">{fmt(shift.sales_total)}</div><div className="text-xs text-gray-400">{shift.sales_count} orders</div></div>
                    <div><div className="text-xs text-gray-500 mb-0.5">Opening Float</div><div className="font-semibold">{shift.opening_float != null ? fmt(shift.opening_float) : '—'}</div></div>
                    <div><div className="text-xs text-gray-500 mb-0.5">Expected Cash</div><div className="font-semibold">{fmt(shift.expected_cash)}</div><div className="text-xs text-gray-400">Float + cash sales{(shift.cash_refunds ?? 0) > 0 ? ` − ${fmt(shift.cash_refunds ?? 0)} refunds` : ''}{(shift.till_expenses ?? 0) > 0 ? ` − ${fmt(shift.till_expenses ?? 0)} paid from till` : ''}</div></div>
                    <div>
                      <div className="text-xs text-gray-500 mb-0.5">Closing Cash</div>
                      <div className="font-semibold">{shift.closing_cash != null ? fmt(shift.closing_cash) : '—'}</div>
                      {shift.variance != null && (
                        <div className={cn('text-xs font-bold', shift.variance >= 0 ? 'text-green-700' : 'text-red-600')}>
                          {shift.variance >= 0 ? '+' : ''}{fmt(shift.variance)} variance
                        </div>
                      )}
                    </div>
                  </div>
                  {shift.shift_notes && (
                    <div className="mt-3 p-2 bg-gray-50 rounded text-xs text-gray-600 italic">{shift.shift_notes}</div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </>
      )}
    </div>
  )
}

// ── Sales Tab ─────────────────────────────────────────────────────────────────

function SalesTab({ period }: { period: Period }) {
  const { data: summary = [], isLoading: sumLoading } = useAnalyticsSummary({ period })
  const { data: byPayment = [], isLoading: pmtLoading } = useAnalyticsByPayment({ period })
  const { data: byCashier = [], isLoading: cashLoading } = useAnalyticsByCashier({ period })

  const totalRevenue = summary.reduce((s, d) => s + d.revenue, 0)
  const totalTx = summary.reduce((s, d) => s + d.transactions, 0)
  const totalDiscount = summary.reduce((s, d) => s + d.discount_total, 0)

  return (
    <div id="print-area" className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label="Revenue" value={fmt(totalRevenue)} />
        <Stat label="Transactions" value={totalTx.toLocaleString()} sub={`Avg ${fmt(totalTx ? totalRevenue / totalTx : 0)}`} />
        <Stat label="Discounts Given" value={fmt(totalDiscount)} color="text-red-600" />
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Daily Sales</CardTitle></CardHeader>
        <CardContent>
          {sumLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : summary.length === 0 ? (
            <p className="text-sm text-gray-400">No sales data for this period</p>
          ) : (
            <div className="space-y-1">
              {summary.slice().reverse().map((row) => (
                <div key={row.date} className="flex items-center gap-3 py-1.5 border-b border-gray-100 last:border-0">
                  <div className="w-24 text-xs text-gray-500">{new Date(row.date).toLocaleDateString('en-KE', { weekday: 'short', month: 'short', day: 'numeric' })}</div>
                  <div className="flex-1 bg-gray-100 rounded-full h-2 overflow-hidden">
                    <div className="bg-gray-900 h-full rounded-full" style={{ width: `${Math.min(100, (row.revenue / (Math.max(...summary.map(s => s.revenue)) || 1)) * 100)}%` }} />
                  </div>
                  <div className="w-28 text-right text-sm font-semibold">{fmt(row.revenue)}</div>
                  <div className="w-12 text-right text-xs text-gray-400">{row.transactions} tx</div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-sm">By Payment Method</CardTitle></CardHeader>
          <CardContent>
            {pmtLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : (
              <div className="space-y-2">
                {(byPayment as Array<{ payment_method: string; count: number; total: number }>).map((row) => (
                  <div key={row.payment_method} className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium capitalize">{row.payment_method}</div>
                      <div className="text-xs text-gray-400">{row.count} transactions</div>
                    </div>
                    <div className="text-sm font-semibold">{fmt(row.total)}</div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-sm">By Cashier</CardTitle></CardHeader>
          <CardContent>
            {cashLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : (
              <div className="space-y-2">
                {(byCashier as Array<{ cashier_name: string; count: number; total: number }>).map((row) => (
                  <div key={row.cashier_name} className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium">{row.cashier_name}</div>
                      <div className="text-xs text-gray-400">{row.count} sales</div>
                    </div>
                    <div className="text-sm font-semibold">{fmt(row.total)}</div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

// ── Inventory Tab ─────────────────────────────────────────────────────────────

function InventoryTab() {
  const { data: reorder = [], isLoading: reorderLoading } = useReorderSuggestions()
  const { data: aging = [], isLoading: agingLoading } = useInventoryAging()

  const critical = reorder.filter((r) => r.urgency === 'critical')
  const outOfStock = reorder.filter((r) => r.current_stock <= 0)

  return (
    <div id="print-area" className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label="Critical Items" value={`${critical.length}`} color="text-red-600" />
        <Stat label="Out of Stock" value={`${outOfStock.length}`} color="text-red-600" />
        <Stat label="Dead Stock Items" value={`${aging.filter(a => a.aging_bucket === 'dead').length}`} color="text-amber-600" />
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Low Stock & Reorder</CardTitle></CardHeader>
        <CardContent>
          {reorderLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : reorder.length === 0 ? (
            <p className="text-sm text-gray-400">All stock levels are healthy</p>
          ) : (
            <div className="overflow-x-auto"><table className="w-full text-sm min-w-[400px]">
              <thead><tr className="text-xs text-gray-500 border-b">{['Product', 'Stock', 'Min', 'Suggest', 'Urgency'].map(h => <th key={h} className="text-left pb-2 pr-4">{h}</th>)}</tr></thead>
              <tbody>
                {reorder.map((r) => (
                  <tr key={`${r.product_id}-${r.branch_id}`} className="border-b border-gray-50">
                    <td className="py-2 pr-4 font-medium">{r.product_name}{r.sku && <span className="text-gray-400 ml-1 text-xs">({r.sku})</span>}</td>
                    <td className="py-2 pr-4 text-red-600 font-semibold">{r.current_stock}</td>
                    <td className="py-2 pr-4 text-gray-500">{r.min_stock}</td>
                    <td className="py-2 pr-4 font-semibold">{r.suggested_reorder_qty}</td>
                    <td className="py-2">
                      <span className={cn('px-2 py-0.5 rounded-full text-[10px] font-bold uppercase', { critical: 'bg-red-100 text-red-700', warning: 'bg-amber-100 text-amber-700', watch: 'bg-yellow-100 text-yellow-700', no_sales: 'bg-gray-100 text-gray-600', ok: 'bg-green-100 text-green-700' }[r.urgency] || 'bg-gray-100 text-gray-600')}>{r.urgency}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Aging Stock</CardTitle></CardHeader>
        <CardContent>
          {agingLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : aging.length === 0 ? (
            <p className="text-sm text-gray-400">No aging stock data</p>
          ) : (
            <div className="overflow-x-auto"><table className="w-full text-sm min-w-[400px]">
              <thead><tr className="text-xs text-gray-500 border-b">{['Product', 'Stock', 'Value', 'Last Sale', 'Status'].map(h => <th key={h} className="text-left pb-2 pr-4">{h}</th>)}</tr></thead>
              <tbody>
                {aging.slice(0, 20).map((a) => (
                  <tr key={`${a.product_id}-${a.branch_id}`} className="border-b border-gray-50">
                    <td className="py-2 pr-4 font-medium">{a.product_name}</td>
                    <td className="py-2 pr-4">{a.current_stock}</td>
                    <td className="py-2 pr-4">{fmt(a.cost_value)}</td>
                    <td className="py-2 pr-4 text-gray-500">{a.last_sale_days_ago != null ? `${a.last_sale_days_ago}d ago` : 'Never'}</td>
                    <td className="py-2">
                      <span className={cn('px-2 py-0.5 rounded-full text-[10px] font-bold uppercase', { dead: 'bg-red-100 text-red-700', stale: 'bg-amber-100 text-amber-700', slow: 'bg-yellow-100 text-yellow-700', fresh: 'bg-green-100 text-green-700', never_sold: 'bg-gray-100 text-gray-600' }[a.aging_bucket] || '')}>{a.aging_bucket.replace('_', ' ')}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── Stock Levels Tab ──────────────────────────────────────────────────────────

function StockTab() {
  const [includeZero, setIncludeZero] = useState(false)
  const { data: items = [], isLoading } = useStockLevels({ include_zero: includeZero })

  const totalValue = items.reduce((s, i) => s + i.stock_value, 0)
  const outOfStock = items.filter(i => i.status === 'out_of_stock').length
  const lowStock = items.filter(i => i.status === 'low').length

  return (
    <div id="print-area" className="space-y-5">
      <div className="flex items-center gap-3 no-print">
        <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
          <input type="checkbox" checked={includeZero} onChange={e => setIncludeZero(e.target.checked)} className="rounded" />
          Include out-of-stock
        </label>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Stat label="Total Stock Value" value={fmt(totalValue)} />
        <Stat label="Low Stock" value={`${lowStock}`} color="text-amber-600" />
        <Stat label="Out of Stock" value={`${outOfStock}`} color="text-red-600" />
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Current Stock Levels</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : items.length === 0 ? (
            <p className="text-sm text-gray-400">No stock data</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[540px]">
                <thead>
                  <tr className="text-xs text-gray-500 border-b">
                    {['Product', 'Category', 'Qty', 'Min', 'Cost', 'Value', 'Status'].map(h => (
                      <th key={h} className="text-left pb-2 pr-3">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map(item => (
                    <tr key={`${item.product_id}-${item.branch_id}`} className="border-b border-gray-50 hover:bg-gray-50">
                      <td className="py-2 pr-3 font-medium">
                        {item.product_name}
                        {item.sku && <span className="text-gray-400 ml-1 text-xs">({item.sku})</span>}
                        {item.branch_name && <div className="text-xs text-gray-400">{item.branch_name}</div>}
                      </td>
                      <td className="py-2 pr-3 text-gray-500 text-xs">{item.category_name || '—'}</td>
                      <td className="py-2 pr-3 font-semibold">{item.quantity}</td>
                      <td className="py-2 pr-3 text-gray-500">{item.min_stock}</td>
                      <td className="py-2 pr-3 text-gray-500">{fmt(item.cost)}</td>
                      <td className="py-2 pr-3 font-semibold">{fmt(item.stock_value)}</td>
                      <td className="py-2">
                        <span className={cn('px-2 py-0.5 rounded-full text-[10px] font-bold uppercase', {
                          ok: 'bg-green-100 text-green-700',
                          low: 'bg-amber-100 text-amber-700',
                          out_of_stock: 'bg-red-100 text-red-700',
                        }[item.status])}>
                          {item.status === 'out_of_stock' ? 'Out' : item.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── Products Tab ──────────────────────────────────────────────────────────────

import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { NeedsInternet } from '@/components/shared/NeedsInternet'

interface AnalyticsProductItem {
  product_id: number
  product_name: string
  sku?: string
  qty_sold: number
  revenue: number
  cost: number
  profit: number
  profit_margin: number
}

function useAnalyticsProducts(rawParams: { period?: string; sort_by?: string }) {
  const active = useActiveBranchId()
  const params = active != null ? { ...rawParams, branch_id: active } : rawParams
  return useQuery<AnalyticsProductItem[]>({
    queryKey: ['analytics-products', params],
    queryFn: () => { if (isLocalMode) { const r = periodRange(params.period); return productsReport(r.from, r.to, params.sort_by) } return api.get('/analytics/products', { params }).then(r => r.data) },
    staleTime: 30_000,
  })
}

function ProductsTab({ period }: { period: Period }) {
  const [sortBy, setSortBy] = useState<'revenue' | 'profit' | 'qty'>('revenue')
  const { data: products = [], isLoading } = useAnalyticsProducts({ period, sort_by: sortBy })

  return (
    <div id="print-area" className="space-y-5">
      <div className="flex items-center gap-3 no-print">
        <span className="text-sm text-gray-500">Sort by:</span>
        <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
          <SelectTrigger className="w-36 h-8"><SelectValue>{{ revenue: 'Revenue', profit: 'Profit', qty: 'Qty Sold' }[sortBy]}</SelectValue></SelectTrigger>
          <SelectContent>
            <SelectItem value="revenue">Revenue</SelectItem>
            <SelectItem value="profit">Profit</SelectItem>
            <SelectItem value="qty">Qty Sold</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Product Performance</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : products.length === 0 ? (
            <p className="text-sm text-gray-400">No sales data for this period</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-gray-500 border-b">
                  {['Product', 'Qty Sold', 'Revenue', 'Cost', 'Profit', 'Margin'].map(h => <th key={h} className="text-left pb-2 pr-4">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.product_id} className="border-b border-gray-50 hover:bg-gray-50">
                    <td className="py-2 pr-4 font-medium">{p.product_name}{p.sku && <span className="text-gray-400 ml-1 text-xs">({p.sku})</span>}</td>
                    <td className="py-2 pr-4">{p.qty_sold}</td>
                    <td className="py-2 pr-4 font-semibold">{fmt(p.revenue)}</td>
                    <td className="py-2 pr-4 text-gray-500">{fmt(p.cost)}</td>
                    <td className={cn('py-2 pr-4 font-semibold', p.profit >= 0 ? 'text-green-700' : 'text-red-600')}>{fmt(p.profit)}</td>
                    <td className="py-2">
                      <div className="flex items-center gap-1">
                        {p.profit_margin >= 0 ? <ArrowUpRight size={12} className="text-green-600" /> : <ArrowDownRight size={12} className="text-red-500" />}
                        <span className={p.profit_margin >= 0 ? 'text-green-700' : 'text-red-600'}>{pct(p.profit_margin)}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── Credit Tab ────────────────────────────────────────────────────────────────

function useCreditSummaryReport() {
  return useQuery({
    queryKey: ['credit-summary'],
    queryFn: () => isLocalMode ? Promise.resolve([]) : api.get('/customers/credit/summary').then(r => r.data),
    staleTime: 30_000,
  })
}

function CreditTab() {
  const { data: summary = [], isLoading } = useCreditSummaryReport()
  const totalOutstanding = (summary as Array<{ credit_balance: number }>).reduce((s, c) => s + c.credit_balance, 0)
  const totalPaid = (summary as Array<{ total_paid: number }>).reduce((s, c) => s + c.total_paid, 0)

  return (
    <div id="print-area" className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Stat label="Total Outstanding" value={fmt(totalOutstanding)} color="text-red-600" />
        <Stat label="Total Paid Back" value={fmt(totalPaid)} color="text-green-700" />
      </div>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Outstanding Balances by Customer</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : (summary as Array<{ customer_id: number; customer_name: string; credit_balance: number; total_invoices: number; total_paid: number }>).length === 0 ? (
            <p className="text-sm text-gray-400">No outstanding credit</p>
          ) : (
            <div className="overflow-x-auto"><table className="w-full text-sm min-w-[360px]">
              <thead><tr className="text-xs text-gray-500 border-b">{['Customer', 'Invoices', 'Total Paid', 'Outstanding'].map(h => <th key={h} className="text-left pb-2 pr-4">{h}</th>)}</tr></thead>
              <tbody>
                {(summary as Array<{ customer_id: number; customer_name: string; credit_balance: number; total_invoices: number; total_paid: number }>).map((c) => (
                  <tr key={c.customer_id} className="border-b border-gray-50">
                    <td className="py-2 pr-4 font-medium">{c.customer_name}</td>
                    <td className="py-2 pr-4">{c.total_invoices}</td>
                    <td className="py-2 pr-4 text-green-700">{fmt(c.total_paid)}</td>
                    <td className="py-2 font-bold text-red-600">{fmt(c.credit_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── Void Log Tab ──────────────────────────────────────────────────────────────

function VoidsTab() {
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10)
  })
  const [dateTo, setDateTo] = useState(today())
  const { data: voids = [], isLoading } = useVoidLog({ date_from: dateFrom, date_to: dateTo })

  const totalVoidAmount = voids.reduce((s, v) => s + v.total, 0)

  return (
    <div id="print-area" className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 no-print">
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-500">From</span>
          <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-40 h-8 text-sm" />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-500">To</span>
          <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="w-40 h-8 text-sm" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Total Voids" value={`${voids.length}`} color="text-red-600" />
        <Stat label="Void Amount" value={fmt(totalVoidAmount)} color="text-red-600" />
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Void & Refund Log</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <Loader2 size={16} className="animate-spin text-gray-400" /> : voids.length === 0 ? (
            <p className="text-sm text-gray-400">No voids in this date range</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[500px]">
                <thead>
                  <tr className="text-xs text-gray-500 border-b">
                    {['Order #', 'Date', 'Cashier', 'Voided By', 'Amount', 'Method', 'Reason'].map(h => (
                      <th key={h} className="text-left pb-2 pr-3">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {voids.map(v => (
                    <tr key={v.order_id} className="border-b border-gray-50 hover:bg-gray-50">
                      <td className="py-2 pr-3 font-mono text-xs">{v.order_number}</td>
                      <td className="py-2 pr-3 text-xs text-gray-500">
                        {v.voided_at ? new Date(v.voided_at).toLocaleString('en-KE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                      </td>
                      <td className="py-2 pr-3">{v.cashier_name || '—'}</td>
                      <td className="py-2 pr-3 text-gray-500">{v.voided_by_name || '—'}</td>
                      <td className="py-2 pr-3 font-semibold text-red-600">{fmt(v.total)}</td>
                      <td className="py-2 pr-3 capitalize text-xs">{v.payment_method}</td>
                      <td className="py-2 text-xs text-gray-500 max-w-[160px] truncate">{v.void_reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── M-Pesa Transactions Tab ───────────────────────────────────────────────────

function MpesaTab() {
  const [dateFrom, setDateFrom] = useState(today())
  const [dateTo,   setDateTo]   = useState(today())
  const { data: txs = [], isLoading } = useMpesaTransactionsByDate(dateFrom, dateTo)
  const { data: recon } = useMpesaReconciliation(dateFrom, dateTo)

  const fmtTs = (iso: string) => {
    const d = new Date(iso)
    return d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short' }) +
      ' · ' + d.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })
  }

  const totalAmount  = txs.filter((t) => t.status === 'completed').reduce((s, t) => s + t.amount, 0)
  const completedCnt = txs.filter((t) => t.status === 'completed').length
  const failedCnt    = txs.filter((t) => t.status === 'failed').length

  return (
    <div className="space-y-4">
      {/* Date filter */}
      <Card>
        <CardContent className="pt-4 pb-3">
          <div className="flex flex-wrap gap-3 items-end">
            <div>
              <div className="text-xs text-gray-500 mb-1">From</div>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-8 text-sm w-36" />
            </div>
            <div>
              <div className="text-xs text-gray-500 mb-1">To</div>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-8 text-sm w-36" />
            </div>
            <div className="flex gap-2 ml-auto text-right">
              <div className="text-center">
                <div className="text-lg font-bold text-green-700">{fmt(totalAmount)}</div>
                <div className="text-xs text-gray-400">{completedCnt} completed · {failedCnt} failed</div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Day-end check: what Safaricom says came in vs what the till recorded */}
      {recon && (
        <Card>
          <CardHeader className="pb-2 pt-4">
            <CardTitle className="text-sm font-semibold">Day-end check</CardTitle>
            <p className="text-xs text-gray-400">Money received on M-Pesa against sales recorded as M-Pesa.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div className="rounded-xl bg-gray-50 p-3"><div className="text-xs text-gray-500">Received</div><div className="font-bold">{fmt(recon.received_total)}</div><div className="text-xs text-gray-400">{recon.received_count} payments</div></div>
              <div className="rounded-xl bg-gray-50 p-3"><div className="text-xs text-gray-500">Recorded at the till</div><div className="font-bold">{fmt(recon.recorded_total)}</div><div className="text-xs text-gray-400">{recon.recorded_count} sales</div></div>
              <div className={`rounded-xl p-3 ${recon.unmatched_total > 0 ? 'bg-amber-50' : 'bg-green-50'}`}><div className="text-xs text-gray-500">Paid, no sale</div><div className="font-bold">{fmt(recon.unmatched_total)}</div><div className="text-xs text-gray-400">{recon.unmatched_payments.length} payments</div></div>
              <div className={`rounded-xl p-3 ${recon.unverified_total > 0 ? 'bg-red-50' : 'bg-green-50'}`}><div className="text-xs text-gray-500">Sale, no payment found</div><div className="font-bold">{fmt(recon.unverified_total)}</div><div className="text-xs text-gray-400">{recon.unverified_sales.length} sales</div></div>
            </div>
            {recon.unmatched_payments.length === 0 && recon.unverified_sales.length === 0 ? (
              <p className="text-sm text-green-700">Everything matches.</p>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <div className="text-xs font-semibold text-gray-600 mb-1">Money came in, no sale linked</div>
                  {recon.unmatched_payments.length === 0 ? <div className="text-xs text-gray-400">None</div> : recon.unmatched_payments.map((p) => (
                    <div key={p.id} className="flex justify-between text-xs py-1.5 border-b border-gray-100">
                      <span>{fmtTs(p.created_at)} · {p.sender_name || p.phone || '—'} · <span className="font-mono">{p.receipt || '—'}</span></span>
                      <span className="font-semibold">{fmt(p.amount)}</span>
                    </div>
                  ))}
                </div>
                <div>
                  <div className="text-xs font-semibold text-gray-600 mb-1">Sold as M-Pesa, no payment found</div>
                  {recon.unverified_sales.length === 0 ? <div className="text-xs text-gray-400">None</div> : recon.unverified_sales.map((o) => (
                    <div key={o.order_id} className="flex justify-between text-xs py-1.5 border-b border-gray-100">
                      <span>{fmtTs(o.created_at)} · {o.order_number} · {o.cashier || '—'} · <span className="font-mono">{o.mpesa_ref || 'no code'}</span></span>
                      <span className="font-semibold">{fmt(o.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Transactions table */}
      <Card>
        <CardHeader className="pb-2 pt-4">
          <CardTitle className="text-sm font-semibold">M-Pesa Transactions</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin text-gray-400" /></div>
          ) : txs.length === 0 ? (
            <div className="text-center py-10 text-gray-400 text-sm">No transactions in this date range.</div>
          ) : (
            <div className="overflow-x-auto" id="print-area">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-xs text-gray-500 uppercase tracking-wide">
                    <th className="text-left py-2 pl-4 pr-3 font-medium">Date & Time</th>
                    <th className="text-left py-2 pr-3 font-medium">Phone</th>
                    <th className="text-left py-2 pr-3 font-medium">Sender</th>
                    <th className="text-left py-2 pr-3 font-medium">Receipt</th>
                    <th className="text-left py-2 pr-3 font-medium">Type</th>
                    <th className="text-left py-2 pr-3 font-medium">Status</th>
                    <th className="text-right py-2 pr-4 font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {txs.map((tx) => (
                    <tr key={tx.id} className="hover:bg-gray-50">
                      <td className="py-2.5 pl-4 pr-3 text-xs text-gray-500 whitespace-nowrap">{fmtTs(tx.created_at)}</td>
                      <td className="py-2.5 pr-3 font-mono text-xs">{tx.phone || '—'}</td>
                      <td className="py-2.5 pr-3 text-xs text-gray-700">{tx.sender_name || '—'}</td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-gray-600">{tx.mpesa_receipt_number || '—'}</td>
                      <td className="py-2.5 pr-3 text-xs capitalize">{tx.transaction_type.replace('_', ' ')}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`text-xs font-semibold px-1.5 py-0.5 rounded-full ${
                          tx.status === 'completed' ? 'bg-green-100 text-green-700' :
                          tx.status === 'failed'    ? 'bg-red-100 text-red-600' :
                          'bg-yellow-100 text-yellow-700'
                        }`}>{tx.status}</span>
                      </td>
                      <td className="py-2.5 pr-4 text-right font-semibold">{fmt(tx.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 bg-gray-50">
                    <td colSpan={6} className="py-2 pl-4 text-xs font-semibold text-gray-600">Total (completed)</td>
                    <td className="py-2 pr-4 text-right font-bold text-green-700">{fmt(totalAmount)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────

const TABS: { id: ReportTab; label: string; icon: React.ElementType; roles: string[]; featureFlag?: string; group: 'Sales' | 'Stock' | 'Money' }[] = [
  { id: 'daily',     label: 'Daily',     icon: CalendarDays, roles: ['admin', 'manager'], group: 'Sales' },
  { id: 'shift',     label: 'Shift',     icon: Users,        roles: ['admin', 'manager'], group: 'Sales' },
  { id: 'sales',     label: 'Sales',     icon: TrendingUp,   roles: ['admin', 'manager'], group: 'Sales' },
  { id: 'products',  label: 'Products',  icon: BarChart3,    roles: ['admin', 'manager'], group: 'Sales' },
  { id: 'stock',     label: 'Stock',     icon: Layers,       roles: ['admin', 'manager', 'stock'], featureFlag: 'inventory_analytics', group: 'Stock' },
  { id: 'inventory', label: 'Reorder',   icon: Package,      roles: ['admin', 'manager', 'stock'], featureFlag: 'inventory_analytics', group: 'Stock' },
  { id: 'voids',     label: 'Voids',     icon: Ban,          roles: ['admin', 'manager'], group: 'Money' },
  { id: 'credit',    label: 'Credit',    icon: CreditCard,   roles: ['admin', 'manager'], featureFlag: 'credit_system', group: 'Money' },
  { id: 'mpesa',     label: 'M-Pesa',    icon: CreditCard,   roles: ['admin', 'manager'], group: 'Money' },
]

export function ReportsPage() {
  const { user } = useAuthStore()
  const hasReports = useFeature('advanced_reports')
  const flags = useFeatureFlags()
  // Stock-takers can't see the Daily tab (manager+ only on the backend) — default
  // them straight to the one report they actually have access to, instead of
  // opening on a tab that 403s and spins forever.
  const [tab, setTab] = useState<ReportTab>(() => (user?.role === 'stock' ? 'stock' : 'daily'))
  const [period, setPeriod] = useState<Period>('month')

  if (!hasReports) {
    return <UpgradeWall feature="Advanced Reports" description="Get full sales analytics, inventory insights, product performance, and credit reports. Upgrade your plan to unlock reporting." />
  }

  const allowedTabs = TABS.filter(t => {
    if (!user || !t.roles.includes(user.role)) return false
    if (t.featureFlag && flags[t.featureFlag] === false) return false
    return true
  })

  const periodTabs: ReportTab[] = ['sales', 'products']
  const showPeriod = periodTabs.includes(tab)

  const tabLabels: Record<ReportTab, string> = {
    daily: 'Daily Sales Summary',
    shift: 'Shift Report',
    sales: `Sales Report — ${period === 'day' ? 'Today' : period === 'week' ? 'Last 7 days' : 'Last 30 days'}`,
    inventory: 'Reorder Suggestions',
    stock: 'Current Stock Levels',
    products: 'Product Performance',
    credit: 'Credit Report',
    voids: 'Void & Refund Log',
    mpesa: 'M-Pesa Transactions',
  }

  return (
    <div className="h-full flex flex-col overflow-hidden p-4 sm:p-5">
      <div className="-mx-4 -mt-4 sm:-mx-5 sm:-mt-5 mb-2"><NeedsInternet what="Reports" /></div>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Reports</h1>
          <p className="text-sm text-gray-500 mt-0.5">Business intelligence & analytics</p>
        </div>
        <div className="flex items-center gap-3 no-print">
          {showPeriod && (
            <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
              <SelectTrigger className="w-36 h-8"><SelectValue>{{ day: 'Today', week: 'Last 7 days', month: 'Last 30 days' }[period]}</SelectValue></SelectTrigger>
              <SelectContent>
                <SelectItem value="day">Today</SelectItem>
                <SelectItem value="week">Last 7 days</SelectItem>
                <SelectItem value="month">Last 30 days</SelectItem>
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => printReport(tabLabels[tab])}>
            <Download size={13} />Export PDF
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto no-print shrink-0 mb-4">
        <div className="flex gap-1 bg-gray-100 rounded-xl p-1 w-max">
          {allowedTabs.map((t, i) => {
            const Icon = t.icon
            const newGroup = i > 0 && allowedTabs[i - 1].group !== t.group
            return (
              <Fragment key={t.id}>
              {newGroup && <span className="w-px bg-gray-300 mx-1 my-1.5 shrink-0" />}
              <button
                onClick={() => setTab(t.id)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap',
                  tab === t.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700',
                )}
              >
                <Icon size={13} />{t.label}
              </button>
              </Fragment>
            )
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {tab === 'daily'     && <DailyTab />}
        {tab === 'shift'     && <ShiftTab />}
        {tab === 'sales'     && <SalesTab period={period} />}
        {tab === 'products'  && <ProductsTab period={period} />}
        {tab === 'stock'     && <StockTab />}
        {tab === 'inventory' && <InventoryTab />}
        {tab === 'voids'     && <VoidsTab />}
        {tab === 'credit'    && <CreditTab />}
        {tab === 'mpesa'     && <MpesaTab />}
      </div>
    </div>
  )
}
