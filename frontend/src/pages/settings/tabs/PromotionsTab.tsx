import { ClearButton } from '@/components/shared/ClearButton'
import { useMemo, useState } from 'react'
import { Loader2, Plus, Pencil, Trash2, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import {
  usePromotions, useSavePromotion, useDeletePromotion, useCategories, useProducts, type PromotionInput,
} from '@/lib/queries'
import { describe, type Promotion, type PromoType } from '@/lib/promotions'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

const TYPES: { id: PromoType; title: string; hint: string }[] = [
  { id: 'percent_off', title: 'Percent off', hint: 'e.g. 10% off' },
  { id: 'amount_off', title: 'Shillings off each', hint: 'e.g. KES 20 off every item' },
  { id: 'buy_x_get_y', title: 'Buy some, get some free', hint: 'e.g. buy 2, get 1 free' },
  { id: 'bundle_price', title: 'Bundle price', hint: 'e.g. 3 for KES 100' },
  { id: 'spend_discount', title: 'Spend more, save', hint: 'e.g. 5% off when you spend KES 2,000' },
]
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const errMsg = (e: unknown, fallback: string) => {
  const d = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof d === 'string') return d
  if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg).replace(/^Value error, /, '')
  return fallback
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button" onClick={() => onChange(!value)} aria-pressed={value}
      className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors', value ? 'bg-amber-500' : 'bg-gray-300')}
    >
      <span className={cn('inline-block h-4 w-4 rounded-full bg-white shadow transition-transform', value ? 'translate-x-6' : 'translate-x-1')} />
    </button>
  )
}

const BLANK: PromotionInput = {
  name: '', type: 'percent_off', scope: 'all', category_ids: [], product_ids: [],
  value: 10, buy_qty: null, get_qty: null, min_spend: null, starts_on: null, ends_on: null, days: [], start_time: null, end_time: null, is_active: true,
}

export function PromotionsTab() {
  const { data: promos = [], isLoading } = usePromotions()
  const { data: categories = [] } = useCategories()
  const save = useSavePromotion()
  const del = useDeletePromotion()
  const [editing, setEditing] = useState<{ id?: number; form: PromotionInput } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)

  const catName = (id: number) => categories.find((c) => c.id === id)?.name ?? `#${id}`
  const where = (p: Promotion) =>
    p.type === 'spend_discount' ? 'Whole sale'
      : p.scope === 'all' ? 'All items'
      : p.scope === 'category' ? p.category_ids.map(catName).join(', ')
      : `${p.product_ids.length} product${p.product_ids.length === 1 ? '' : 's'}`
  const when = (p: Promotion) => {
    const parts: string[] = []
    if (p.days.length) parts.push(p.days.map((d) => DAYS[d]).join(', '))
    if (p.start_time && p.end_time) parts.push(`${p.start_time}–${p.end_time}`)
    if (p.starts_on || p.ends_on) parts.push(`${p.starts_on ?? 'now'} to ${p.ends_on ?? 'no end'}`)
    return parts.length ? parts.join(' · ') : 'Every day'
  }

  const toForm = ({ id: _id, ...rest }: Promotion): PromotionInput => rest

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-gray-900">Offers</h2>
          <p className="text-sm text-gray-500">Set up a discount once and the till applies it by itself when a sale qualifies.</p>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => setEditing({ form: BLANK })}>
          <Plus size={14} /> New offer
        </Button>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-gray-400"><Loader2 size={16} className="animate-spin" /> Loading…</div>
      ) : promos.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <Tag className="mx-auto mb-2 text-amber-600" size={24} />
          <p className="text-sm font-medium text-gray-800">No offers yet</p>
          <p className="mt-1 text-sm text-gray-500">Try "10% off everything on Saturdays" or "Buy 2 get 1 free" on a product.</p>
        </div>
      ) : (
        <div className="divide-y rounded-lg border bg-white">
          {promos.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className={cn('truncate text-sm font-semibold', p.is_active ? 'text-gray-900' : 'text-gray-400')}>{p.name}</p>
                <p className="text-xs text-gray-500">{describe(p)} · {where(p)} · {when(p)}</p>
              </div>
              <div className="flex items-center gap-3">
                <Toggle
                  value={p.is_active}
                  onChange={(v) =>
                    save.mutate({ id: p.id, body: { ...toForm(p), is_active: v } }, { onError: (e) => toast.error(errMsg(e, 'Could not update')) })
                  }
                />
                <Button variant="outline" size="sm" className="gap-1" onClick={() => setEditing({ id: p.id, form: toForm(p) })}>
                  <Pencil size={12} /> Edit
                </Button>
                {confirmDelete === p.id ? (
                  <>
                    <Button
                      variant="destructive" size="sm" disabled={del.isPending}
                      onClick={() => del.mutate(p.id, { onSettled: () => setConfirmDelete(null), onError: (e) => toast.error(errMsg(e, 'Could not delete')) })}
                    >
                      Delete
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setConfirmDelete(null)}>Keep</Button>
                  </>
                ) : (
                  <Button variant="ghost" size="sm" className="text-gray-400 hover:text-red-600" onClick={() => setConfirmDelete(p.id)}>
                    <Trash2 size={14} />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <OfferDialog
          initial={editing.form}
          isEdit={editing.id != null}
          isPending={save.isPending}
          onClose={() => setEditing(null)}
          onSave={(body) =>
            save.mutate({ id: editing.id, body }, {
              onSuccess: () => { toast.success('Offer saved'); setEditing(null) },
              onError: (e) => toast.error(errMsg(e, 'Could not save the offer')),
            })
          }
        />
      )}
    </div>
  )
}

function OfferDialog({ initial, isEdit, isPending, onClose, onSave }: {
  initial: PromotionInput
  isEdit: boolean
  isPending: boolean
  onClose: () => void
  onSave: (b: PromotionInput) => void
}) {
  const [f, setF] = useState<PromotionInput>(initial)
  const [q, setQ] = useState('')
  const { data: categories = [] } = useCategories()
  const { data: products = [] } = useProducts()
  const set = <K extends keyof PromotionInput>(k: K, v: PromotionInput[K]) => setF((s) => ({ ...s, [k]: v }))
  const num = (s: string) => (s.trim() === '' ? 0 : Number(s))
  const toggleIn = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

  const shownProducts = useMemo(() => {
    const t = q.trim().toLowerCase()
    return products.filter((p) => p.is_active && (!t || p.name.toLowerCase().includes(t))).slice(0, 60)
  }, [products, q])

  const isSpend = f.type === 'spend_discount'
  const valueLabel =
    f.type === 'percent_off' || isSpend ? 'Percent off (%)'
      : f.type === 'amount_off' ? 'KES off each item'
      : f.type === 'bundle_price' ? 'Bundle price (KES)'
      : null

  return (
    <Dialog open onOpenChange={(v) => !v && !isPending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{isEdit ? 'Edit offer' : 'New offer'}</DialogTitle></DialogHeader>

        <div className="space-y-4">
          <div>
            <Label className="mb-1 block text-xs text-gray-500">Name (shown to the cashier)</Label>
            <Input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Saturday sale" autoFocus />
          </div>

          <div>
            <Label className="mb-1 block text-xs text-gray-500">What kind of offer?</Label>
            <div className="grid gap-2 sm:grid-cols-2">
              {TYPES.map((t) => (
                <button
                  key={t.id} type="button" onClick={() => set('type', t.id)}
                  className={cn('rounded-md border px-3 py-2 text-left', f.type === t.id ? 'border-amber-500 bg-amber-50' : 'hover:bg-gray-50')}
                >
                  <p className="text-sm font-semibold text-gray-900">{t.title}</p>
                  <p className="text-xs text-gray-500">{t.hint}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {valueLabel && (
              <div>
                <Label className="mb-1 block text-xs text-gray-500">{valueLabel}</Label>
                <Input type="number" inputMode="decimal" min={0} value={f.value || ''} onChange={(e) => set('value', num(e.target.value))} />
              </div>
            )}
            {(f.type === 'buy_x_get_y' || f.type === 'bundle_price') && (
              <div>
                <Label className="mb-1 block text-xs text-gray-500">{f.type === 'bundle_price' ? 'Items in the bundle' : 'Customer buys'}</Label>
                <Input type="number" inputMode="numeric" min={1} value={f.buy_qty ?? ''} onChange={(e) => set('buy_qty', e.target.value ? Math.floor(num(e.target.value)) : null)} />
              </div>
            )}
            {f.type === 'buy_x_get_y' && (
              <div>
                <Label className="mb-1 block text-xs text-gray-500">And gets free</Label>
                <Input type="number" inputMode="numeric" min={1} value={f.get_qty ?? ''} onChange={(e) => set('get_qty', e.target.value ? Math.floor(num(e.target.value)) : null)} />
              </div>
            )}
            {isSpend && (
              <div>
                <Label className="mb-1 block text-xs text-gray-500">When they spend at least (KES)</Label>
                <Input type="number" inputMode="decimal" min={0} value={f.min_spend ?? ''} onChange={(e) => set('min_spend', e.target.value ? num(e.target.value) : null)} />
              </div>
            )}
          </div>

          {!isSpend && (
            <div>
              <Label className="mb-1 block text-xs text-gray-500">Which items?</Label>
              <div className="flex flex-wrap gap-2">
                {([['all', 'Everything'], ['category', 'Some categories'], ['product', 'Some products']] as const).map(([id, label]) => (
                  <button
                    key={id} type="button" onClick={() => set('scope', id)}
                    className={cn('rounded-full border px-3 py-1 text-xs font-semibold', f.scope === id ? 'border-amber-500 bg-amber-50 text-amber-800' : 'text-gray-600 hover:bg-gray-50')}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {f.scope === 'category' && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {categories.map((c) => (
                    <button
                      key={c.id} type="button" onClick={() => set('category_ids', toggleIn(f.category_ids, c.id))}
                      className={cn('rounded-md border px-2.5 py-1 text-xs', f.category_ids.includes(c.id) ? 'border-gray-900 bg-gray-900 text-white' : 'hover:bg-gray-50')}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
              {f.scope === 'product' && (
                <div className="mt-2">
                  <div className="relative mb-2">
                    <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products…" className="h-8 pr-8" />
                    <ClearButton show={!!q} onClear={() => setQ('')} />
                  </div>
                  <div className="max-h-40 divide-y overflow-y-auto rounded-md border">
                    {shownProducts.map((p) => (
                      <label key={p.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm">
                        <input type="checkbox" checked={f.product_ids.includes(p.id)} onChange={() => set('product_ids', toggleIn(f.product_ids, p.id))} />
                        <span className="truncate">{p.name}</span>
                      </label>
                    ))}
                    {shownProducts.length === 0 && <p className="p-3 text-xs text-gray-400">No products found.</p>}
                  </div>
                  {f.product_ids.length > 0 && <p className="mt-1 text-xs text-gray-500">{f.product_ids.length} selected</p>}
                </div>
              )}
            </div>
          )}

          <div>
            <Label className="mb-1 block text-xs text-gray-500">Which days? <span className="text-gray-400">(none picked = every day)</span></Label>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d, i) => (
                <button
                  key={d} type="button"
                  onClick={() => set('days', f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i].sort())}
                  className={cn('h-8 w-11 rounded-md border text-xs font-semibold', f.days.includes(i) ? 'border-gray-900 bg-gray-900 text-white' : 'hover:bg-gray-50')}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1 block text-xs text-gray-500">Happy hour from <span className="text-gray-400">(optional)</span></Label>
              <Input type="time" value={f.start_time ?? ''} onChange={(e) => set('start_time', e.target.value || null)} />
            </div>
            <div>
              <Label className="mb-1 block text-xs text-gray-500">Until <span className="text-gray-400">(leave both empty = all day)</span></Label>
              <Input type="time" value={f.end_time ?? ''} onChange={(e) => set('end_time', e.target.value || null)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1 block text-xs text-gray-500">Starts <span className="text-gray-400">(optional)</span></Label>
              <Input type="date" value={f.starts_on ?? ''} onChange={(e) => set('starts_on', e.target.value || null)} />
            </div>
            <div>
              <Label className="mb-1 block text-xs text-gray-500">Ends <span className="text-gray-400">(optional)</span></Label>
              <Input type="date" value={f.ends_on ?? ''} onChange={(e) => set('ends_on', e.target.value || null)} />
            </div>
          </div>

          <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-500">
            If several offers fit the same item, the one that saves the customer most is used. An item the cashier discounts by hand is left out of offers.
          </p>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={onClose} disabled={isPending}>Cancel</Button>
          <Button size="sm" onClick={() => onSave(f)} disabled={isPending}>
            {isPending && <Loader2 size={13} className="mr-1 animate-spin" />}
            Save offer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
