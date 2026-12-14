import { ClearButton } from '@/components/shared/ClearButton'
import { useState } from 'react'
import { Plus, Pencil, Trash2, Loader2, X, TrendingDown, Wallet, Tag, Search, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  useExpenditures,
  useCreateExpenditure, useUpdateExpenditure, useDeleteExpenditure,
  useBranches,
} from '@/lib/queries'
import { useFeature } from '@/hooks/useFeature'
import { UpgradeWall } from '@/components/shared/UpgradeWall'
import { useAuthStore } from '@/stores/auth'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import type { ApiExpenditure } from '@/types/api'

// Moved here from the standalone /expenditures page — content unchanged,
// just dropped the page-level header since the Settings tab nav already
// labels it. Keeps its own feature-flag check as a defensive fallback even
// though the Settings TABS array already hides this tab when the flag is off.

const CATEGORIES = ['rent', 'utilities', 'salaries', 'supplies', 'transport', 'marketing', 'maintenance', 'other']

const CATEGORY_COLORS: Record<string, string> = {
  rent:         'bg-gray-100 text-gray-700',
  utilities:    'bg-gray-100 text-gray-700',
  salaries:     'bg-amber-50 text-amber-700',
  supplies:     'bg-gray-100 text-gray-700',
  transport:    'bg-gray-100 text-gray-700',
  marketing:    'bg-amber-50 text-amber-700',
  maintenance:  'bg-gray-100 text-gray-700',
  other:        'bg-gray-100 text-gray-600',
}

const fmt = (n: number) => `KES ${n.toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`

// Local-day dates (toISOString is UTC, which shifts the day in Nairobi after 9pm / before 3am)
const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function todayISO() {
  return isoLocal(new Date())
}

function thisMonthRange() {
  const now = new Date()
  return { from: isoLocal(new Date(now.getFullYear(), now.getMonth(), 1)), to: todayISO() }
}

type RangeKey = 'today' | 'week' | 'month' | 'last' | 'all' | 'custom'
const RANGES: { key: Exclude<RangeKey, 'custom'>; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'last', label: 'Last month' },
  { key: 'all', label: 'All time' },
]

function rangeFor(key: Exclude<RangeKey, 'custom'>): { from: string; to: string } {
  const now = new Date()
  if (key === 'today') return { from: todayISO(), to: todayISO() }
  if (key === 'week') {
    const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    return { from: isoLocal(d), to: todayISO() }
  }
  if (key === 'last') {
    return { from: isoLocal(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: isoLocal(new Date(now.getFullYear(), now.getMonth(), 0)) }
  }
  if (key === 'all') return { from: '', to: '' }
  return thisMonthRange()
}

function prettyDate(iso: string) {
  const d = new Date(iso + 'T00:00:00')
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })
}

function downloadCsv(rows: ApiExpenditure[]) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`
  const lines = [['Date', 'Category', 'Description', 'Amount', 'Paid from till'].join(',')]
  for (const r of rows) lines.push([r.date, r.category, r.description ?? '', r.amount, r.from_till ? 'Yes' : 'No'].map(esc).join(','))
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `expenses-${todayISO()}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

function ExpenditureModal({
  initial, onClose,
}: {
  initial: ApiExpenditure | null
  onClose: () => void
}) {
  const { data: branches = [] } = useBranches()
  const createMutation = useCreateExpenditure()
  const updateMutation = useUpdateExpenditure()

  const [form, setForm] = useState({
    category: initial?.category ?? 'other',
    amount: initial?.amount ? String(initial.amount) : '',
    description: initial?.description ?? '',
    date: initial?.date ?? todayISO(),
    branch_id: initial?.branch_id ? String(initial.branch_id) : '',
  })
  const [fromTill, setFromTill] = useState(initial?.from_till ?? false)
  const [error, setError] = useState<string | null>(null)

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }))

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const amount = parseFloat(form.amount)
    if (!form.amount || isNaN(amount) || amount <= 0) { setError('Enter a valid amount.'); return }
    const payload = {
      category: form.category,
      amount,
      description: form.description.trim() || undefined,
      date: form.date,
      branch_id: form.branch_id ? parseInt(form.branch_id) : undefined,
      from_till: fromTill,
    }
    try {
      if (initial) {
        await updateMutation.mutateAsync({ id: initial.id, ...payload })
        toast.success('Expenditure updated')
      } else {
        await createMutation.mutateAsync(payload)
        toast.success('Expenditure recorded')
      }
      onClose()
    } catch {
      setError('Failed to save. Please try again.')
    }
  }

  const isPending = createMutation.isPending || updateMutation.isPending

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit Expenditure' : 'Record Expenditure'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 mt-1">
          <div>
            <Label className="text-xs text-gray-500 mb-1.5 block">What was it for?</Label>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => set('category', c)}
                  className={cn(
                    'px-3 py-1.5 rounded-full text-xs font-semibold capitalize border transition-colors',
                    form.category === c ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400',
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div>
            <Label className="text-xs text-gray-500 mb-1.5 block">Amount (KES) *</Label>
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              autoFocus
              className="text-lg font-semibold h-11"
              placeholder="0"
              value={form.amount}
              onChange={(e) => set('amount', e.target.value)}
            />
          </div>
          <div>
            <Label className="text-xs text-gray-500 mb-1.5 block">Date *</Label>
            <div className="flex gap-2 items-center">
              <Input type="date" max={todayISO()} value={form.date} onChange={(e) => set('date', e.target.value)} />
              <button type="button" onClick={() => set('date', todayISO())} className="text-xs font-semibold text-gray-600 border border-gray-200 rounded-lg px-3 h-9 hover:bg-gray-50 shrink-0">Today</button>
            </div>
          </div>
          <div>
            <Label className="text-xs text-gray-500 mb-1.5 block">Description</Label>
            <Input placeholder="e.g. Shop rent for December, paid to landlord" value={form.description} onChange={(e) => set('description', e.target.value)} />
          </div>
          <label className="flex items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm cursor-pointer">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={fromTill} onChange={(e) => setFromTill(e.target.checked)} />
            <span>
              <span className="font-medium text-gray-800">Paid from the till cash</span>
              <span className="block text-xs text-gray-500">Tick this when the money came out of the cash drawer. It lowers the cash expected when you close the till.</span>
            </span>
          </label>
          {branches.length > 1 && (
            <div>
              <Label className="text-xs text-gray-500 mb-1.5 block">Branch</Label>
              <Select value={form.branch_id} onValueChange={(v) => set('branch_id', v ?? '')}>
                <SelectTrigger>
                  <SelectValue placeholder="All branches">
                    {form.branch_id ? (branches.find((b) => String(b.id) === form.branch_id)?.name ?? 'All branches') : 'All branches'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All branches</SelectItem>
                  {branches.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {error && <p className="text-xs text-red-500 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
          <div className="flex gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" className="flex-1" onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" disabled={isPending} className="flex-1">
              {isPending && <Loader2 size={14} className="animate-spin mr-1" />}
              {initial ? 'Save changes' : 'Record'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ExpendituresTab() {
  const hasExpenditure = useFeature('expenditure_tracking')
  const { user } = useAuthStore()
  const isAdmin = user?.role === 'admin' || user?.role === 'manager'

  const { from: defaultFrom, to: defaultTo } = thisMonthRange()
  const [dateFrom, setDateFrom] = useState(defaultFrom)
  const [dateTo, setDateTo] = useState(defaultTo)
  const [rangeKey, setRangeKey] = useState<RangeKey>('month')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<'create' | ApiExpenditure | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ApiExpenditure | null>(null)

  const params = {
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    category: categoryFilter || undefined,
  }

  const { data: allRows = [], isLoading } = useExpenditures(params)
  const deleteMutation = useDeleteExpenditure()

  if (!hasExpenditure) {
    return <UpgradeWall feature="Expenditure Tracking" description="Record rent, utilities, salaries and other business expenses. Get a clear picture of your spending." />
  }

  async function handleDelete(exp: ApiExpenditure) {
    try {
      await deleteMutation.mutateAsync(exp.id)
      toast.success('Expenditure deleted')
      setDeleteTarget(null)
    } catch {
      toast.error('Failed to delete')
    }
  }

  // Search is applied here; the cards, table and breakdown all come from the same list so they always agree
  const q = search.trim().toLowerCase()
  const expenditures = (q
    ? allRows.filter((x) => x.category.toLowerCase().includes(q) || (x.description ?? '').toLowerCase().includes(q) || String(x.amount).includes(q))
    : allRows
  ).slice().sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1))
  const byCategory: Record<string, number> = {}
  let total = 0
  let tillTotal = 0
  for (const x of expenditures) {
    total += x.amount
    byCategory[x.category] = (byCategory[x.category] ?? 0) + x.amount
    if (x.from_till) tillTotal += x.amount
  }
  const summary = { total, by_category: byCategory }
  const topCategory = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0] ?? null

  function pickRange(key: Exclude<RangeKey, 'custom'>) {
    const r = rangeFor(key)
    setRangeKey(key); setDateFrom(r.from); setDateTo(r.to)
  }

  return (
    <div className="p-4 sm:p-6">
      {modal !== null && (
        <ExpenditureModal
          initial={modal === 'create' ? null : modal}
          onClose={() => setModal(null)}
        />
      )}

      {isAdmin && (
        <div className="flex justify-end mb-5">
          <Button size="sm" onClick={() => setModal('create')} className="flex items-center gap-2">
            <Plus size={15} /> New Expenditure
          </Button>
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
        <SummaryCard
          label="Total this period"
          value={fmt(summary.total)}
          icon={Wallet}
          accent="#6366F1"
        />
        <SummaryCard
          label={`${expenditures.length} ${expenditures.length === 1 ? 'entry' : 'entries'}`}
          value={tillTotal > 0 ? `${fmt(tillTotal)} from till` : 'None from till'}
          icon={TrendingDown}
          accent="#EF4444"
        />
        <SummaryCard
          label="Top category"
          value={topCategory ? `${topCategory[0]} · ${fmt(topCategory[1])}` : '—'}
          icon={Tag}
          accent="#F59E0B"
          capitalize
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-1.5 mb-2">
        {RANGES.map((r) => (
          <button
            key={r.key}
            onClick={() => pickRange(r.key)}
            className={cn(
              'px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors',
              rangeKey === r.key ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400',
            )}
          >
            {r.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 mb-4">
        <input
          type="date"
          value={dateFrom}
          max={dateTo || undefined}
          onChange={(e) => { setDateFrom(e.target.value); setRangeKey('custom') }}
          className="text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-gray-300"
        />
        <input
          type="date"
          value={dateTo}
          min={dateFrom || undefined}
          onChange={(e) => { setDateTo(e.target.value); setRangeKey('custom') }}
          className="text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-gray-300"
        />
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white capitalize focus:outline-none focus:ring-2 focus:ring-gray-300"
        >
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className="relative flex-1 min-w-[160px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search notes or amount"
            className="w-full text-sm border border-gray-200 rounded-lg pl-8 pr-8 py-2 focus:outline-none focus:ring-2 focus:ring-gray-300"
          />
          <ClearButton show={!!search} onClear={() => setSearch('')} />
        </div>
        {(categoryFilter || search || rangeKey !== 'month') && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => { setCategoryFilter(''); setSearch(''); pickRange('month') }}
            className="flex items-center gap-1 text-gray-500 h-9"
          >
            <X size={13} /> Reset
          </Button>
        )}
        <Button variant="outline" size="sm" className="h-9 flex items-center gap-1" disabled={expenditures.length === 0} onClick={() => downloadCsv(expenditures)}>
          <Download size={13} /> Export
        </Button>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {isLoading ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 size={20} className="animate-spin text-gray-400" />
          </div>
        ) : expenditures.length === 0 ? (
          <div className="py-16 text-center">
            <TrendingDown size={32} className="mx-auto text-gray-300 mb-3" />
            <p className="text-sm text-gray-500">No expenditures in this period.</p>
            {isAdmin && (
              <Button variant="outline" size="sm" className="mt-4" onClick={() => setModal('create')}>
                <Plus size={13} className="mr-1" /> Record first expenditure
              </Button>
            )}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Date</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Category</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Description</th>
                <th className="text-right px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Amount</th>
                {isAdmin && <th className="px-4 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {expenditures.map((exp) => (
                <tr key={exp.id} className="group hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3 text-gray-500 tabular-nums whitespace-nowrap">{prettyDate(exp.date)}</td>
                  <td className="px-4 py-3">
                    <span className={cn('text-xs font-semibold px-2 py-0.5 rounded-full capitalize', CATEGORY_COLORS[exp.category] ?? CATEGORY_COLORS.other)}>
                      {exp.category}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-600 max-w-xs">
                    <div className="truncate">{exp.description ?? <span className="text-gray-300">—</span>}</div>
                    {exp.from_till && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded-full mt-0.5"><Wallet size={10} />Paid from till</span>}
                    {exp.id < 0 && <span className="ml-1 text-[10px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded-full">Not sent yet</span>}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-gray-900 tabular-nums">{fmt(exp.amount)}</td>
                  {isAdmin && (
                    <td className="px-4 py-3">
                      {deleteTarget?.id === exp.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleDelete(exp)}
                            disabled={deleteMutation.isPending}
                            className="text-xs font-semibold text-red-600 hover:text-red-700 px-2 py-1 rounded"
                          >
                            {deleteMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : 'Confirm'}
                          </button>
                          <button onClick={() => setDeleteTarget(null)} className="text-xs text-gray-400 hover:text-gray-600 px-1 py-1 rounded">
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 justify-end opacity-50 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => setModal(exp)}
                            title="Edit"
                            className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            onClick={() => setDeleteTarget(exp)}
                            title="Delete"
                            className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-gray-200 bg-gray-50">
              <tr>
                <td colSpan={isAdmin ? 3 : 3} className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Total</td>
                <td className="px-4 py-3 text-right font-bold text-gray-900 tabular-nums">{fmt(summary.total)}</td>
                {isAdmin && <td />}
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Category breakdown */}
      {Object.keys(summary.by_category).length > 0 && (
        <div className="mt-5 bg-white rounded-xl border border-gray-200 p-5">
          <h3 className="text-sm font-semibold text-gray-900 mb-4">Breakdown by Category</h3>
          <div className="space-y-3">
            {Object.entries(summary.by_category)
              .sort((a, b) => b[1] - a[1])
              .map(([cat, total]) => {
                const pct = summary.total > 0 ? (total / summary.total) * 100 : 0
                return (
                  <div key={cat}>
                    <div className="flex items-center justify-between mb-1">
                      <span className={cn('text-xs font-semibold px-2 py-0.5 rounded-full capitalize', CATEGORY_COLORS[cat] ?? CATEGORY_COLORS.other)}>{cat}</span>
                      <span className="text-sm font-semibold text-gray-900">{fmt(total)} <span className="text-xs font-normal text-gray-400">({pct.toFixed(1)}%)</span></span>
                    </div>
                    <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full bg-amber-500 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )
              })}
          </div>
        </div>
      )}
    </div>
  )
}

function SummaryCard({ label, value, icon: Icon, accent, capitalize }: {
  label: string; value: string; icon: React.ElementType; accent: string; capitalize?: boolean
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-center justify-between">
      <div>
        <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1">{label}</div>
        <div className={cn('text-xl font-bold text-gray-900 leading-none', capitalize && 'capitalize')}>{value}</div>
      </div>
      <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: accent + '18' }}>
        <Icon size={18} style={{ color: accent }} />
      </div>
    </div>
  )
}
