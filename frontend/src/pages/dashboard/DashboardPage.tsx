import { useNavigate } from 'react-router'
import {
  Package, AlertTriangle, Building2, Receipt,
  BarChart3, UserCheck, Plus, TrendingUp, TrendingDown, ArrowRight,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { PayBadge } from '@/components/shared/PayBadge'
import { GettingStarted } from '@/components/shared/GettingStarted'
import { useAuthStore } from '@/stores/auth'
import { useDashboard, useOrders, useBranches, useAnalyticsSummary } from '@/lib/queries'
import { fmtKES } from '@/lib/data'
import type { Role } from '@/types'

// ── KPI card ─────────────────────────────────────────────────────────────────
function Kpi({ label, value, sub, icon: Icon, tint, onClick, trend }: {
  label: string; value: string | number; sub?: React.ReactNode; icon: React.ElementType
  tint: { bg: string; fg: string }; onClick?: () => void
  trend?: { pct: number; up: boolean } | null
}) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      onClick={onClick}
      className={`text-left bg-white rounded-2xl ring-1 ring-gray-200/70 p-4 sm:p-5 flex flex-col gap-3 ${
        onClick ? 'hover:ring-amber-300 hover:shadow-sm transition-all cursor-pointer' : ''
      }`}
    >
      <div className="flex items-center justify-between">
        <div className="text-[12px] text-gray-500 font-semibold uppercase tracking-wide">{label}</div>
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${tint.bg}`}>
          <Icon size={17} className={tint.fg} />
        </div>
      </div>
      <div className="flex items-end gap-2 flex-wrap">
        <div className="text-2xl sm:text-[28px] font-extrabold text-gray-900 leading-none tracking-tight">{value}</div>
        {trend && (
          <span className={`inline-flex items-center gap-0.5 text-[12px] font-semibold px-1.5 py-0.5 rounded-full ${
            trend.up ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'
          }`}>
            {trend.up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
            {Math.abs(trend.pct) > 500 ? '500%+' : `${Math.abs(trend.pct).toFixed(0)}%`}
          </span>
        )}
      </div>
      {sub && <div className="text-[12px] text-gray-400 -mt-1">{sub}</div>}
    </Tag>
  )
}

// ── 7-day revenue bars ───────────────────────────────────────────────────────
function WeekBars({ values, labels }: { values: number[]; labels: string[] }) {
  const max = Math.max(...values, 1)
  return (
    <div className="flex items-end gap-2 sm:gap-3 h-44">
      {values.map((v, i) => {
        const last = i === values.length - 1
        return (
          <div key={i} className="flex-1 h-full flex flex-col items-center justify-end gap-2 min-w-0" title={`${labels[i]}: ${fmtKES(v)}`}>
            <div className="text-[11px] font-semibold text-gray-500 h-4 truncate max-w-full">{v > 0 ? fmtKES(v) : ''}</div>
            <div className="w-full flex-1 flex items-end">
              <div
                className={`w-full rounded-t-lg ${last ? 'bg-amber-500' : 'bg-amber-200'} ${v === 0 ? 'min-h-[3px] bg-gray-100' : ''}`}
                style={{ height: `${Math.max((v / max) * 100, 2)}%` }}
              />
            </div>
            <div className={`text-[11px] ${last ? 'font-bold text-gray-900' : 'text-gray-400'}`}>{labels[i]}</div>
          </div>
        )
      })}
    </div>
  )
}

interface QuickAction {
  label: string
  icon: React.ElementType
  path: string
  roles: Role[]
}

const QUICK_ACTIONS: QuickAction[] = [
  { label: 'Add product',  icon: Plus,      path: '/inventory', roles: ['admin', 'manager', 'stock'] },
  { label: 'Reports',      icon: BarChart3, path: '/reports',   roles: ['admin', 'manager'] },
  { label: 'Customers',    icon: UserCheck, path: '/customers', roles: ['admin', 'manager', 'cashier'] },
]

function isoDay(d: Date) {
  return d.toISOString().slice(0, 10)
}

export function DashboardPage() {
  const { user } = useAuthStore()
  const navigate = useNavigate()
  const isAdmin = user?.role === 'admin'
  const userBranchId = user?.branch ? (Number(user.branch) || undefined) : undefined
  const branchFilter = isAdmin ? undefined : userBranchId

  const { data: dashData } = useDashboard(branchFilter)
  const { data: orders } = useOrders(6)
  const { data: apiBranches } = useBranches()

  // Last 7 days for the revenue trend chart
  const today = new Date()
  const weekAgo = new Date()
  weekAgo.setDate(today.getDate() - 6)
  const { data: weekSeries = [] } = useAnalyticsSummary({
    date_from: isoDay(weekAgo),
    date_to: isoDay(today),
    branch_id: branchFilter,
  })

  const branches = apiBranches ?? []
  const isMultiBranch = branches.length > 1

  const todayRevenue = dashData?.today_revenue ?? 0
  const todayTxCount = dashData?.today_transactions ?? 0
  const lowStockCount = dashData?.low_stock_count ?? 0
  const itemsSold = orders?.reduce((s, o) => s + o.items.reduce((si, i) => si + i.quantity, 0), 0) ?? 0

  // Zero-fill the 7-day window so the chart always has 7 points
  const revByDate = Object.fromEntries(weekSeries.map((d) => [d.date, d.revenue]))
  const dayKeys = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(today.getDate() - (6 - i))
    return isoDay(d)
  })
  const revenueSeries = dayKeys.map((k) => revByDate[k] ?? 0)
  // Today's authoritative figure comes from the dashboard summary
  revenueSeries[6] = todayRevenue
  const prevRevenue = revenueSeries[5]
  const trendPct = prevRevenue > 0 ? ((todayRevenue - prevRevenue) / prevRevenue) * 100 : null
  const trendUp = (trendPct ?? 0) >= 0
  const hasWeekData = revenueSeries.some((v) => v > 0)
  const avgSale = todayTxCount > 0 ? todayRevenue / todayTxCount : 0

  const payBreak = dashData?.payment_breakdown
    ? Object.entries(dashData.payment_breakdown).map(([m, v]) => ({ m, ...v })).filter((p) => p.count > 0)
    : []
  const payTotal = payBreak.reduce((s, p) => s + p.total, 0) || 1

  const topProducts = (dashData?.top_products ?? []).slice(0, 5)
  const maxQty = Math.max(...topProducts.map((p) => p.qty_sold), 1)

  const greeting = today.getHours() < 12 ? 'Good morning' : today.getHours() < 17 ? 'Good afternoon' : 'Good evening'
  const quickActions = QUICK_ACTIONS.filter((a) => user?.role && a.roles.includes(user.role as Role))

  const weekLabels = dayKeys.map((k, i) =>
    i === 6 ? 'Today' : new Date(k + 'T12:00:00').toLocaleDateString('en-KE', { weekday: 'short' }))
  const weekTotal = revenueSeries.reduce((s, v) => s + v, 0)

  return (
    <div className="p-4 sm:p-6 overflow-y-auto h-full">
      {/* Greeting + shortcuts */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">
            {greeting}, {user?.name.split(' ')[0]}
          </h1>
          <div className="text-sm text-gray-400 mt-1">
            {today.toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {quickActions.map((a) => {
            const Icon = a.icon
            return (
              <Button key={a.path} variant="outline" size="sm" className="gap-1.5 bg-white" onClick={() => navigate(a.path)}>
                <Icon size={14} className="text-gray-500" />
                {a.label}
              </Button>
            )
          })}
        </div>
      </div>

      <GettingStarted />

      {/* Today at a glance */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-4 sm:mb-5">
        <Kpi
          label="Today's revenue" value={fmtKES(todayRevenue)} icon={TrendingUp}
          tint={{ bg: 'bg-amber-50', fg: 'text-amber-600' }}
          trend={trendPct !== null ? { pct: trendPct, up: trendUp } : null}
          sub={<>vs {fmtKES(prevRevenue)} yesterday</>}
        />
        <Kpi
          label="Sales" value={todayTxCount} icon={Receipt}
          tint={{ bg: 'bg-emerald-50', fg: 'text-emerald-600' }}
          sub={todayTxCount > 0 ? <>Average {fmtKES(avgSale)}</> : 'No sales yet today'}
        />
        <Kpi
          label="Items sold" value={itemsSold} icon={Package}
          tint={{ bg: 'bg-blue-50', fg: 'text-blue-600' }}
          sub="across today's sales"
        />
        {lowStockCount > 0 ? (
          <Kpi
            label="Low stock" value={lowStockCount} icon={AlertTriangle}
            tint={{ bg: 'bg-orange-50', fg: 'text-orange-600' }}
            sub={<span className="text-orange-600 font-medium inline-flex items-center gap-1">Restock now <ArrowRight size={12} /></span>}
            onClick={() => navigate('/inventory')}
          />
        ) : isMultiBranch ? (
          <Kpi
            label="Branches" value={branches.filter((b) => b.is_active !== false).length} icon={Building2}
            tint={{ bg: 'bg-violet-50', fg: 'text-violet-600' }} sub="active locations"
          />
        ) : (
          <Kpi
            label="Stock" value="All good" icon={AlertTriangle}
            tint={{ bg: 'bg-gray-100', fg: 'text-gray-400' }} sub="Nothing running low"
          />
        )}
      </div>

      {/* Trend + best sellers */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5 mb-4 sm:mb-5">
        <Card className="lg:col-span-2">
          <CardContent className="p-5">
            <div className="flex items-baseline justify-between mb-4">
              <div className="font-bold text-base text-gray-900">Last 7 days</div>
              <div className="text-sm text-gray-500">
                {fmtKES(weekTotal)} <span className="text-gray-400">in total</span>
              </div>
            </div>
            {hasWeekData ? (
              <WeekBars values={revenueSeries} labels={weekLabels} />
            ) : (
              <div className="h-44 rounded-xl border border-dashed border-gray-200 flex items-center justify-center text-sm text-gray-400">
                No sales in the last 7 days
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="font-bold text-base text-gray-900 mb-4">Best sellers</div>
            {topProducts.length > 0 ? (
              <div className="space-y-3.5">
                {topProducts.map((p, i) => (
                  <div key={p.product_id}>
                    <div className="flex justify-between items-baseline gap-2 mb-1.5">
                      <span className="text-sm text-gray-700 truncate">
                        <span className="text-gray-300 font-semibold mr-2">{i + 1}</span>{p.product_name}
                      </span>
                      <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">{p.qty_sold} sold</span>
                    </div>
                    <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full bg-amber-500 rounded-full" style={{ width: `${(p.qty_sold / maxQty) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : <div className="text-sm text-gray-400 py-6 text-center">Best sellers appear after your first sales</div>}
          </CardContent>
        </Card>
      </div>

      {/* Recent sales + payment mix */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
        <Card className="lg:col-span-2 py-0">
          <div className="flex justify-between items-center px-5 py-4 border-b border-gray-100">
            <div className="text-base font-bold text-gray-900">Recent sales</div>
            <button
              onClick={() => navigate('/sales')}
              className="text-[13px] font-semibold text-amber-600 hover:text-amber-700 inline-flex items-center gap-1"
            >
              See all <ArrowRight size={13} />
            </button>
          </div>
          <div>
            {orders?.length
              ? orders.map((o) => (
                  <div key={o.id} className="flex justify-between items-center px-5 py-3.5 border-b border-gray-50 last:border-0 hover:bg-gray-50/50 transition-colors">
                    <div>
                      <div className="font-bold font-mono text-sm">#{o.order_number}</div>
                      <div className="text-xs text-gray-400 mt-0.5">
                        {o.cashier_name} · {new Date(o.created_at).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <PayBadge method={o.payment_method} />
                      <span className="font-bold text-sm min-w-[75px] text-right">{fmtKES(o.total)}</span>
                    </div>
                  </div>
                ))
              : <div className="px-5 py-12 text-center text-sm text-gray-400">No sales yet, they'll show up here as you ring them up</div>
            }
          </div>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="font-bold text-base text-gray-900 mb-4">How customers paid today</div>
            {payBreak.length > 0 ? (
              <div className="space-y-3.5">
                {payBreak.map((p) => (
                  <div key={p.m}>
                    <div className="flex justify-between items-center mb-1.5">
                      <div className="flex items-center gap-2.5">
                        <PayBadge method={p.m as 'cash' | 'mpesa' | 'credit' | 'mpesa_cash' | 'other'} />
                        <span className="text-xs text-gray-400">{p.count} sale{p.count === 1 ? '' : 's'}</span>
                      </div>
                      <span className="font-semibold text-sm">{fmtKES(p.total)}</span>
                    </div>
                    <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full bg-gray-800 rounded-full" style={{ width: `${(p.total / payTotal) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : <div className="text-sm text-gray-400 py-6 text-center">No payments recorded today</div>}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
