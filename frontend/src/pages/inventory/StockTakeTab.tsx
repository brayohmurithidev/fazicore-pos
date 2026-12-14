import { ClearButton } from '@/components/shared/ClearButton'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ClipboardList, Loader2, Search, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { toast } from '@/lib/toast'
import { useOfflineStore } from '@/stores/offline'
import { isLocalMode } from '@/lib/local-mode'
import { useOfflineCount, offlineCountAsApi } from '@/stores/offlineCount'
import {
  useStockCounts, useStockCount, useStartStockCount, useSaveStockCounts,
  useCompleteStockCount, useCancelStockCount,
  type ApiStockCountLine, type ApiStockCount,
} from '@/lib/queries'

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? fallback

const fmtQty = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3))))

/** Count what is on the shelf; stock is only changed when you press "Update stock". */
export function StockTakeTab({ branchId }: { branchId?: number }) {
  const isOnline = useOfflineStore((s) => s.isOnline) && !isLocalMode
  const offline = useOfflineCount()
  const [starting, setStarting] = useState(false)
  const { data: counts = [], isLoading } = useStockCounts()
  const start = useStartStockCount()
  const open = counts.find((c) => c.status === 'open')

  // Started with no connection, or the connection dropped: count on this device and send it later
  if (offline.count) return <OfflineCountScreen />
  if (!isOnline) {
    return (
      <Card className="p-6 text-center">
        <ClipboardList className="mx-auto mb-3 text-amber-600" size={28} />
        <h2 className="text-base font-bold text-gray-900">{isLocalMode ? 'Count your stock' : 'You are offline'}</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-gray-500">
          {isLocalMode
            ? 'Count what is on the shelf. When you press Update stock, the numbers on this computer are corrected.'
            : 'You can still count your stock. We use the numbers saved on this computer, and your counts are sent and applied automatically when the internet is back.'}
        </p>
        <Button
          className="mx-auto mt-4 w-auto min-w-44 self-center"
          disabled={starting}
          onClick={async () => { setStarting(true); try { await offline.start(branchId ?? null) } finally { setStarting(false) } }}
        >
          {starting && <Loader2 size={14} className="mr-1 animate-spin" />}
          {isLocalMode ? 'Start stock take' : 'Start offline stock take'}
        </Button>
      </Card>
    )
  }

  if (isLoading) return <div className="flex items-center gap-2 text-gray-400"><Loader2 size={16} className="animate-spin" /> Loading…</div>
  if (open) return <ServerCountScreen countId={open.id} />

  const past = counts.filter((c) => c.status === 'completed')
  return (
    <div className="space-y-5">
      <Card className="p-6 text-center">
        <ClipboardList className="mx-auto mb-3 text-amber-600" size={28} />
        <h2 className="text-base font-bold text-gray-900">Count your stock</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-gray-500">
          Walk the shelves and type in how many of each product you see. When you finish, we show what is
          different and fix your stock for you. Nothing changes until you confirm.
        </p>
        <Button
          className="mx-auto mt-4 w-auto min-w-44 self-center"
          disabled={start.isPending}
          onClick={() =>
            start.mutate({ branch_id: branchId }, { onError: (e) => toast.error(errMsg(e, 'Could not start the stock take')) })
          }
        >
          {start.isPending && <Loader2 size={14} className="mr-1 animate-spin" />}
          Start stock take
        </Button>
      </Card>

      {past.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Earlier stock takes</h3>
          <div className="divide-y rounded-md border bg-white">
            {past.map((c) => (
              <div key={c.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span className="font-medium text-gray-800">
                  {new Date(c.completed_at ?? c.created_at).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
                <span className="text-gray-500">{c.lines_counted} {c.lines_counted === 1 ? 'product' : 'products'} counted · by {c.created_by_name ?? '—'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ServerCountScreen({ countId }: { countId: number }) {
  const { data: count, isLoading } = useStockCount(countId)
  const save = useSaveStockCounts(countId)
  const complete = useCompleteStockCount(countId)
  const cancel = useCancelStockCount(countId)
  return <CountView count={count} isLoading={isLoading} save={(lines) => save.mutateAsync(lines)} complete={complete} cancel={cancel} />
}

function OfflineCountScreen() {
  const c = useOfflineCount((s) => s.count)
  const { setCounts, finish, cancel } = useOfflineCount.getState()
  const [finishing, setFinishing] = useState(false)
  const qc = useQueryClient()
  const complete = {
    isPending: finishing,
    mutate: (_: undefined, o: { onSuccess?: () => void; onError?: (e: unknown) => void }) => {
      setFinishing(true)
      finish().then(() => { qc.invalidateQueries({ queryKey: ['products'] }); qc.invalidateQueries({ queryKey: ['inventory'] }); o.onSuccess?.() }, (e) => o.onError?.(e)).finally(() => setFinishing(false))
    },
  }
  const cancelObj = { isPending: false, mutate: (_: undefined, _o: unknown) => cancel() }
  if (!c) return null
  return (
    <CountView
      count={offlineCountAsApi(c)} isLoading={false} offline
      save={async (lines) => { setCounts(lines) }} complete={complete} cancel={cancelObj}
    />
  )
}

type Mut = { isPending: boolean; mutate: (v: undefined, o: { onSuccess?: () => void; onError?: (e: unknown) => void }) => void }

function CountView({ count, isLoading, save, complete, cancel, offline }: {
  count: ApiStockCount | undefined
  isLoading: boolean
  save: (lines: { line_id: number; counted_qty: number | null }[]) => Promise<unknown>
  complete: Mut
  cancel: { isPending: boolean; mutate: (v: undefined, o: { onError?: (e: unknown) => void }) => void }
  offline?: boolean
}) {
  const [entries, setEntries] = useState<Record<number, string>>({})
  const [dirty, setDirty] = useState<Set<number>>(new Set())
  const [query, setQuery] = useState('')
  const [onlyUncounted, setOnlyUncounted] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [saved, setSaved] = useState(true)
  const inputs = useRef<Record<number, HTMLInputElement | null>>({})
  const seeded = useRef(false)

  // Start from what is already saved on the server
  useEffect(() => {
    if (count?.lines && !seeded.current) {
      seeded.current = true
      setEntries(Object.fromEntries(count.lines.filter((l) => l.counted_qty != null).map((l) => [l.id, fmtQty(l.counted_qty as number)])))
    }
  }, [count])

  const toNumber = (v: string | undefined): number | null => {
    if (v == null || v.trim() === '') return null
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? n : null
  }

  async function flush(ids: Set<number> = dirty) {
    if (ids.size === 0) return true
    const lines = [...ids].map((id) => ({ line_id: id, counted_qty: toNumber(entries[id]) }))
    try {
      await save(lines)
      setDirty(new Set())
      setSaved(true)
      return true
    } catch (e) {
      toast.error(errMsg(e, 'Could not save your counts'))
      return false
    }
  }

  // Save a moment after the last keystroke
  useEffect(() => {
    if (dirty.size === 0) return
    setSaved(false)
    const t = setTimeout(() => { void flush() }, 900)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, entries])

  const lines = count?.lines ?? []
  const countedNow = lines.filter((l) => toNumber(entries[l.id]) != null).length

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return lines.filter((l) => {
      if (onlyUncounted && toNumber(entries[l.id]) != null) return false
      if (!q) return true
      return l.product_name.toLowerCase().includes(q) || (l.sku ?? '').toLowerCase().includes(q) || (l.barcode ?? '').toLowerCase().includes(q)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, query, onlyUncounted, entries])

  // A scanner types the barcode and presses Enter: jump to that product's box
  function onSearchEnter() {
    const q = query.trim()
    const exact = lines.find((l) => l.barcode === q || l.sku === q)
    const target = exact ?? (shown.length === 1 ? shown[0] : undefined)
    if (target) {
      inputs.current[target.id]?.focus()
      inputs.current[target.id]?.select()
      setQuery('')
    }
  }

  const changed = lines
    .map((l) => ({ l, counted: toNumber(entries[l.id]) }))
    .filter((x): x is { l: ApiStockCountLine; counted: number } => x.counted != null && x.counted !== x.l.expected_qty)

  async function openReview() {
    if (await flush()) setReviewing(true)
  }

  if (isLoading || !count) return <div className="flex items-center gap-2 text-gray-400"><Loader2 size={16} className="animate-spin" /> Loading…</div>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">{countedNow} of {lines.length} products counted</p>
          <p className="text-xs text-gray-400">
            {offline && !isLocalMode ? 'Offline: counted on this computer. It is sent when the internet is back. ' : ''}{saved ? 'All saved. You can leave and come back.' : 'Saving…'}
          </p>
        </div>
        <div className="flex gap-2">
          {confirmCancel ? (
            <>
              <span className="self-center text-xs text-gray-500">Throw away these counts?</span>
              <Button variant="outline" size="sm" onClick={() => setConfirmCancel(false)}>No, keep them</Button>
              <Button
                variant="destructive" size="sm" disabled={cancel.isPending}
                onClick={() => cancel.mutate(undefined, { onError: (e) => toast.error(errMsg(e, 'Could not cancel')) })}
              >
                Yes, cancel
              </Button>
            </>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)}>Cancel</Button>
          )}
          <Button size="sm" onClick={openReview} disabled={countedNow === 0}>Review and finish</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input
            className="pl-8 pr-8"
            placeholder="Search or scan a barcode…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onSearchEnter()}
          />
          <ClearButton show={!!query} onClear={() => setQuery('')} />
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={onlyUncounted} onChange={(e) => setOnlyUncounted(e.target.checked)} />
          Only not counted yet
        </label>
      </div>

      <div className="divide-y rounded-md border bg-white">
        {shown.length === 0 && <p className="p-6 text-center text-sm text-gray-400">Nothing to show.</p>}
        {shown.map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-gray-900">{l.product_name}</p>
              <p className="text-xs text-gray-400">{[l.sku, l.unit].filter(Boolean).join(' · ')}</p>
            </div>
            <Input
              ref={(el) => { inputs.current[l.id] = el }}
              type="number" inputMode="decimal" min={0}
              className="h-9 w-24 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              placeholder="—"
              value={entries[l.id] ?? ''}
              onChange={(e) => {
                setEntries((m) => ({ ...m, [l.id]: e.target.value }))
                setDirty((d) => new Set(d).add(l.id))
              }}
            />
          </div>
        ))}
      </div>

      {reviewing && (
        <Dialog open onOpenChange={(v) => !v && !complete.isPending && setReviewing(false)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader><DialogTitle>Review before updating stock</DialogTitle></DialogHeader>
            {changed.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-green-700">
                <CheckCircle2 size={16} /> Everything you counted matches your stock.
              </p>
            ) : (
              <>
                <p className="text-sm text-gray-500">{changed.length} product{changed.length === 1 ? '' : 's'} will be corrected:</p>
                <div className="max-h-72 divide-y overflow-y-auto rounded-md border">
                  {changed.map(({ l, counted }) => {
                    const diff = counted - l.expected_qty
                    return (
                      <div key={l.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0 truncate">{l.product_name}</span>
                        <span className="shrink-0 text-xs text-gray-500">
                          {fmtQty(l.expected_qty)} → <b className="text-gray-900">{fmtQty(counted)}</b>{' '}
                          <b className={diff < 0 ? 'text-red-600' : 'text-green-700'}>({diff > 0 ? '+' : ''}{fmtQty(diff)})</b>
                        </span>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
            {lines.length - countedNow > 0 && (
              <p className="text-xs text-gray-400">
                {lines.length - countedNow} products you did not count will be left as they are.
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button variant="outline" size="sm" onClick={() => setReviewing(false)} disabled={complete.isPending}>Keep counting</Button>
              <Button
                size="sm" disabled={complete.isPending}
                onClick={() =>
                  complete.mutate(undefined, {
                    onSuccess: () => { toast.success(offline && !isLocalMode ? 'Saved. Stock updates when the internet is back.' : 'Stock updated'); setReviewing(false) },
                    onError: (e) => toast.error(errMsg(e, 'Could not update stock')),
                  })
                }
              >
                {complete.isPending && <Loader2 size={13} className="mr-1 animate-spin" />}
                Update stock
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
