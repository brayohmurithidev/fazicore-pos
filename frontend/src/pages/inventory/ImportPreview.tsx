import { Fragment, useMemo } from 'react'
import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { ApiProduct } from '@/types/api'

/** One spreadsheet row, kept as text so the person can fix it before saving. */
export interface DraftRow {
  key: number
  name: string; price: string; category: string; cost: string; stock: string; unit: string
  sku: string; barcode: string; vat: string; minStock: string; units: string; variantOf: string
  description: string
  /** Set after a failed save: why this row was not imported */
  failure?: string
}

export const parseUnits = (text: string) =>
  text.split(';').map((u) => u.trim()).filter(Boolean).map((u) => {
    const [name, factor, price] = u.split(':').map((x) => x.trim())
    const f = parseFloat(factor)
    const p = price === undefined || price === '' ? null : parseFloat(price)
    return { name, conversion_factor: f, price: p, ok: !!name && f > 0 && (p === null || !Number.isNaN(p)) }
  })

const isNum = (v: string) => v.trim() !== '' && !Number.isNaN(Number(v))

/** What is wrong with each row (empty list = ready). */
export function checkRows(rows: DraftRow[], existing: ApiProduct[]): Map<number, string[]> {
  const out = new Map<number, string[]>()
  const names = new Map<string, number>()
  const skus = new Map<string, number>()
  for (const r of rows) {
    if (!r.variantOf.trim()) names.set(r.name.trim().toLowerCase(), (names.get(r.name.trim().toLowerCase()) ?? 0) + 1)
    if (r.sku.trim()) skus.set(r.sku.trim().toLowerCase(), (skus.get(r.sku.trim().toLowerCase()) ?? 0) + 1)
  }
  const inFile = new Set(rows.filter((r) => !r.variantOf.trim()).map((r) => r.name.trim().toLowerCase()))
  const inShop = new Set(existing.filter((p) => !p.is_variant && p.is_active).map((p) => p.name.trim().toLowerCase()))
  const shopSkus = new Set(existing.map((p) => (p.sku ?? '').trim().toLowerCase()).filter(Boolean))
  for (const r of rows) {
    const bad: string[] = []
    if (!r.name.trim()) bad.push('Name is missing')
    if (!isNum(r.price) || Number(r.price) < 0) bad.push('Price must be a number')
    if (r.cost.trim() && (!isNum(r.cost) || Number(r.cost) < 0)) bad.push('Cost must be a number')
    if (r.stock.trim() && (!isNum(r.stock) || Number(r.stock) < 0)) bad.push('Stock must be a number')
    if (r.minStock.trim() && !isNum(r.minStock)) bad.push('Min stock must be a number')
    if (r.vat.trim() && (!isNum(r.vat) || Number(r.vat) < 0 || Number(r.vat) > 1)) bad.push('VAT must be like 0.16 (or 0)')
    if (parseUnits(r.units).some((u) => !u.ok)) bad.push('Units must look like Crate:24:1300;Pack:6:340')
    if (r.variantOf.trim()) {
      const k = r.variantOf.trim().toLowerCase()
      if (!inFile.has(k) && !inShop.has(k)) bad.push(`No product called "${r.variantOf.trim()}"`)
    } else {
      const k = r.name.trim().toLowerCase()
      if (k && (names.get(k) ?? 0) > 1) bad.push('Same name appears twice')
      if (k && inShop.has(k)) bad.push('A product with this name already exists')
    }
    const sk = r.sku.trim().toLowerCase()
    if (sk && (skus.get(sk) ?? 0) > 1) bad.push('Same SKU appears twice')
    if (sk && shopSkus.has(sk)) bad.push('This SKU is already used by another product')
    if (r.failure) bad.push(r.failure)
    out.set(r.key, bad)
  }
  return out
}

const COLS: { key: keyof DraftRow; label: string; w: string; list?: boolean }[] = [
  { key: 'name', label: 'Name', w: 'w-56' },
  { key: 'category', label: 'Category', w: 'w-32', list: true },
  { key: 'price', label: 'Price', w: 'w-20' },
  { key: 'cost', label: 'Cost', w: 'w-20' },
  { key: 'stock', label: 'Stock', w: 'w-20' },
  { key: 'unit', label: 'Unit', w: 'w-20' },
  { key: 'sku', label: 'SKU', w: 'w-28' },
  { key: 'barcode', label: 'Barcode', w: 'w-32' },
  { key: 'vat', label: 'VAT', w: 'w-16' },
  { key: 'minStock', label: 'Min stock', w: 'w-20' },
  { key: 'units', label: 'Extra units', w: 'w-44' },
  { key: 'variantOf', label: 'Variant of', w: 'w-40' },
]

export function ImportPreview({
  open, rows, existing, categories, saving, onChange, onRemove, onClose, onConfirm,
}: {
  open: boolean
  rows: DraftRow[]
  existing: ApiProduct[]
  categories: string[]
  saving: boolean
  onChange: (key: number, field: keyof DraftRow, value: string) => void
  onRemove: (key: number) => void
  onClose: () => void
  onConfirm: () => void
}) {
  const problems = useMemo(() => checkRows(rows, existing), [rows, existing])
  const badCount = rows.filter((r) => (problems.get(r.key) ?? []).length > 0).length
  const newCats = useMemo(() => {
    const have = new Set(categories.map((c) => c.toLowerCase()))
    return [...new Set(rows.map((r) => r.category.trim()).filter((c) => c && !have.has(c.toLowerCase())))]
  }, [rows, categories])

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v && !saving) onClose() }}>
      <DialogContent className="sm:max-w-[1180px] w-[96vw] max-h-[92vh] flex flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Check your import</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-gray-500 -mt-1">
          Fix anything marked red, then save. Nothing is added to your shop until you press Save.
        </p>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold text-gray-900">{rows.length} row{rows.length !== 1 ? 's' : ''}</span>
          {badCount > 0
            ? <span className="inline-flex items-center gap-1 text-red-600 font-medium"><AlertTriangle size={14} />{badCount} need{badCount === 1 ? 's' : ''} attention</span>
            : <span className="inline-flex items-center gap-1 text-emerald-600 font-medium"><CheckCircle2 size={14} />All rows look good</span>}
          {newCats.length > 0 && (
            <span className="text-gray-500">· New categories will be created: <span className="font-medium text-gray-700">{newCats.join(', ')}</span></span>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-auto rounded-lg border border-gray-200">
          <table className="text-sm border-separate border-spacing-0">
            <thead className="sticky top-0 z-10 bg-gray-50">
              <tr>
                <th className="w-10 px-2 py-2 border-b border-gray-200" />
                {COLS.map((c) => (
                  <th key={c.key} className="px-1.5 py-2 text-left text-xs font-semibold text-gray-500 border-b border-gray-200 whitespace-nowrap">{c.label}</th>
                ))}
                <th className="w-10 border-b border-gray-200" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const bad = problems.get(r.key) ?? []
                return (
                  <Fragment key={r.key}>
                    <tr className={bad.length ? 'bg-red-50' : ''}>
                      <td className="px-2 text-xs text-gray-400 text-center align-middle">{bad.length ? <AlertTriangle size={14} className="text-red-500 mx-auto" /> : i + 1}</td>
                      {COLS.map((c) => (
                        <td key={c.key} className="px-1 py-1">
                          <input
                            value={String(r[c.key] ?? '')}
                            list={c.list ? 'import-categories' : undefined}
                            onChange={(e) => onChange(r.key, c.key, e.target.value)}
                            className={`${c.w} h-8 rounded-md border px-2 text-sm bg-white ${bad.length ? 'border-red-200' : 'border-gray-200'} focus:outline-none focus:ring-2 focus:ring-amber-300`}
                          />
                        </td>
                      ))}
                      <td className="px-1">
                        <button aria-label="Remove row" title="Remove this row" onClick={() => onRemove(r.key)} className="p-1.5 text-gray-300 hover:text-red-500">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                    {bad.length > 0 && (
                      <tr key={`${r.key}-msg`} className="bg-red-50">
                        <td />
                        <td colSpan={COLS.length + 1} className="px-2 pb-2 text-xs text-red-600">{bad.join(' · ')}</td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          <datalist id="import-categories">
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={onConfirm} disabled={saving || rows.length === 0 || badCount > 0}>
            {saving ? 'Saving…' : `Save ${rows.length} row${rows.length !== 1 ? 's' : ''}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
