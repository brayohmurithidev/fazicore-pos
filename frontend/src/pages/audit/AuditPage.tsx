import { useState } from 'react'
import { Shield, Loader2, ChevronDown, ChevronUp } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuditLogs, useUsers } from '@/lib/queries'
import { useFeature } from '@/hooks/useFeature'
import { UpgradeWall } from '@/components/shared/UpgradeWall'
import type { ApiAuditLog } from '@/types/api'
import { cn } from '@/lib/utils'

const ACTION_COLORS: Record<string, string> = {
  create: 'bg-green-100 text-green-800',
  update: 'bg-gray-100 text-gray-700',
  delete: 'bg-red-100 text-red-800',
  login: 'bg-gray-100 text-gray-600',
  payment: 'bg-amber-100 text-amber-800',
  adjust: 'bg-orange-100 text-orange-800',
}

function actionColor(action: string) {
  const prefix = Object.keys(ACTION_COLORS).find(k => action.startsWith(k))
  return ACTION_COLORS[prefix ?? ''] ?? 'bg-gray-100 text-gray-700'
}

const TITLES: Record<string, string> = {
  'product.created': 'Added a product', 'product.updated': 'Edited a product', 'product.deleted': 'Deleted a product',
  'product.price_changed': 'Changed a price', 'product.bulk_imported': 'Imported products',
  'order.stock_mismatch': 'Sold more than in stock', 'stock.adjusted': 'Adjusted stock', 'stock.counted': 'Finished a stock take',
  'user.created': 'Added a staff member', 'user.updated': 'Edited a staff member', 'user.deleted': 'Removed a staff member',
  'user.locked_out': 'PIN locked after wrong tries', 'user.pin_reset': 'PIN was reset', 'auth.login_failed': 'Failed sign-in',
  'expense.created': 'Added an expense', 'expense.updated': 'Edited an expense', 'expense.deleted': 'Deleted an expense',
  'credit.payment_received': 'Received credit payment', 'shift.closed': 'Closed a shift', 'shift.float_set': 'Set opening float',
  'order.voided': 'Voided a sale', 'order.returned': 'Refunded items', 'order.edited': 'Edited a sale',
  'org.profile_changed': 'Changed business details', 'permissions.changed': 'Changed role permissions',
  'branch.created': 'Added a branch', 'branch.updated': 'Edited a branch', 'branch.closed': 'Closed a branch',
  'branch.reopened': 'Reopened a branch', 'branch.deleted': 'Deleted a branch',
  'offer.created': 'Added an offer', 'offer.updated': 'Edited an offer', 'offer.deleted': 'Deleted an offer',
  'customer.deleted': 'Deleted a customer',
}
const title = (a: string) => TITLES[a] ?? a.replace(/[._]/g, ' ')
const pretty = (k: string) => { const t = k.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }
const MONEY = new Set(['amount', 'refund', 'total', 'price', 'cost', 'closing_cash', 'opening_float', 'balance', 'credit_balance'])
function show(v: unknown, key = ''): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'number') return MONEY.has(key) ? `KES ${v.toLocaleString('en-KE', { maximumFractionDigits: 2 })}` : String(Math.round(v * 100) / 100)
  if (Array.isArray(v)) return v.map((e) => show(e, key)).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    const rest = Object.entries(o).filter(([k]) => k !== 'name' && k !== 'product_id').map(([k, x]) => `${pretty(k).toLowerCase()} ${show(x, k)}`)
    return o.name != null ? `${String(o.name)}${rest.length ? ` (${rest.join(', ')})` : ''}` : rest.join(', ')
  }
  return String(v)
}

const SOURCES: Record<string, string> = { phone: 'Phone', desktop: 'Desktop app', web: 'Web' }
function fromLabel(d: Record<string, unknown> | null | undefined): string {
  if (!d) return ''
  const src = SOURCES[String(d.source ?? '')] ?? ''
  const ip = d.ip ? String(d.ip) : ''
  return [src, ip].filter(Boolean).join(' ')
}

function DetailLines({ details }: { details: Record<string, unknown> }) {
  const rows: React.ReactNode[] = []
  const add = (k: string, v: unknown) => {
    if (Array.isArray(v) && v.length === 2) {
      rows.push(
        <div key={k} className="text-xs text-gray-700">
          <span className="font-semibold">{pretty(k)}: </span>
          <span className="text-gray-400 line-through">{show(v[0], k)}</span>
          <span className="mx-1.5">→</span>
          <span className="font-semibold">{show(v[1], k)}</span>
        </div>,
      )
    } else {
      rows.push(<div key={k} className="text-xs text-gray-700"><span className="font-semibold">{pretty(k)}: </span>{show(v, k)}</div>)
    }
  }
  for (const [k, v] of Object.entries(details)) {
    if (k === 'source' || k === 'ip') continue // shown under the entry, not as a detail
    if (k === 'changes' && v && typeof v === 'object') Object.entries(v as Record<string, unknown>).forEach(([ck, cv]) => add(ck, cv))
    else add(k, v)
  }
  return <div className="space-y-1 mt-2">{rows}</div>
}

const AREAS: [string, string][] = [
  ['product.', 'Products'], ['stock.', 'Stock'], ['user.', 'Staff'], ['expense.', 'Expenses'], ['credit.', 'Credit'],
  ['shift.', 'Shifts'], ['order.', 'Sales'], ['org.', 'Business'], ['permissions.', 'Permissions'],
  ['branch.', 'Branches'], ['offer.', 'Offers'], ['customer.', 'Customers'],
]

function LogRow({ log }: { log: ApiAuditLog }) {
  const [expanded, setExpanded] = useState(false)
  const hasDetails = log.details && Object.keys(log.details).length > 0

  return (
    <div className="border border-gray-200 rounded-lg overflow-hidden">
      <button
        onClick={() => hasDetails && setExpanded(e => !e)}
        className={cn('w-full text-left flex items-start gap-3 px-4 py-3', hasDetails && 'hover:bg-gray-50 cursor-pointer')}
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn('text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wide', actionColor(log.action))}>
              {title(log.action)}
            </span>
            {log.entity_type && (
              <span className="text-xs text-gray-500">{log.entity_type}{log.entity_name ? `: ${log.entity_name}` : log.entity_id ? ` #${log.entity_id}` : ''}</span>
            )}
          </div>
          <div className="text-xs text-gray-400 mt-1">
            {log.user_name || 'System'} · {new Date(log.created_at).toLocaleString('en-KE')}
            {fromLabel(log.details) && <> · {fromLabel(log.details)}</>}
          </div>
        </div>
        {hasDetails && (
          <div className="text-gray-400 shrink-0 mt-0.5">
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </div>
        )}
      </button>
      {expanded && hasDetails && (
        <div className="px-4 pb-3 border-t border-gray-100 bg-gray-50">
          <DetailLines details={log.details as Record<string, unknown>} />
        </div>
      )}
    </div>
  )
}

export function AuditPage() {
  const hasAuditLogs = useFeature('audit_logs')
  const [areaFilter, setAreaFilter] = useState('')
  const [personFilter, setPersonFilter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const { data: users = [] } = useUsers()

  const { data: logs = [], isLoading } = useAuditLogs({
    action: areaFilter || undefined,
    user_id: personFilter ? Number(personFilter) : undefined,
    // local start of the first day, and the start of the day after the last one
    date_from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    date_to: to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000).toISOString() : undefined,
  })

  if (!hasAuditLogs) {
    return <UpgradeWall feature="Audit Logs" description="Audit logs track every action taken by your team — create, update, delete, and payment events. Available on higher-tier plans." />
  }

  return (
    <div className="h-full flex flex-col overflow-hidden p-4 sm:p-5">
      <div className="flex items-center justify-between mb-4 sm:mb-5">
        <div>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <Shield size={20} />Audit Log
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">All user actions across the system</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2 sm:gap-3 mb-4">
        <Select value={areaFilter} onValueChange={(v) => setAreaFilter(v ?? '')}>
          <SelectTrigger className="w-40 h-8 text-sm"><SelectValue placeholder="Everything" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="">Everything</SelectItem>
            {AREAS.map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={personFilter} onValueChange={(v) => setPersonFilter(v ?? '')}>
          <SelectTrigger className="w-40 h-8 text-sm"><SelectValue placeholder="Everyone" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="">Everyone</SelectItem>
            {users.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1.5 text-xs text-gray-500">
          From <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36 text-sm" />
          To <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36 text-sm" />
        </div>
      </div>

      {/* Logs */}
      <div className="flex-1 overflow-y-auto space-y-1.5">
        {isLoading ? (
          <div className="flex items-center justify-center h-32"><Loader2 size={20} className="animate-spin text-gray-400" /></div>
        ) : logs.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <Shield size={32} className="mx-auto mb-3 opacity-30" />
            <p className="text-sm">No audit logs found</p>
          </div>
        ) : logs.map((log) => <LogRow key={log.id} log={log} />)}
      </div>
    </div>
  )
}
