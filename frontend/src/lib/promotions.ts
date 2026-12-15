/**
 * Automatic offers. Pure functions only, so the till can apply them offline
 * and the rules are easy to read:
 *  - one offer per item: the one that saves the customer the most wins;
 *  - an item the cashier already discounted by hand is left alone;
 *  - a "spend X, get Y% off" offer then looks at what is left to pay;
 *  - a hand-typed cart discount switches the spend offer off.
 */
import { lineAmount } from '@/lib/qty'

export type PromoType = 'percent_off' | 'amount_off' | 'buy_x_get_y' | 'bundle_price' | 'spend_discount'

export interface Promotion {
  id: number
  name: string
  type: PromoType
  scope: 'all' | 'category' | 'product'
  category_ids: number[]
  product_ids: number[]
  value: number
  buy_qty: number | null
  get_qty: number | null
  min_spend: number | null
  starts_on: string | null // YYYY-MM-DD
  ends_on: string | null
  days: number[] // 0 = Sunday … 6 = Saturday; empty = every day
  start_time?: string | null // happy hour 'HH:MM'; with end_time. Start after end runs past midnight
  end_time?: string | null
  is_active: boolean
}

export interface PromoLine {
  id: string
  productId: number
  /** a variant's parent: offers are set on the parent */
  parentId?: number | null
  categoryId: number | null
  unitPrice: number
  qty: number
  /** cashier typed a discount on this line */
  hasManualDiscount: boolean
  /** what the line costs after any manual discount */
  netBeforeOffers: number
}

export interface LineOffer { amount: number; label: string }

export interface PromoResult {
  lines: Record<string, LineOffer>
  cart: LineOffer | null
  linesTotal: number
}

const pad = (n: number) => String(n).padStart(2, '0')
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function isLive(p: Promotion, now: Date): boolean {
  if (!p.is_active) return false
  const today = localDate(now)
  if (p.starts_on && today < p.starts_on) return false
  if (p.ends_on && today > p.ends_on) return false
  if (p.days.length > 0 && !p.days.includes(now.getDay())) return false
  if (p.start_time && p.end_time) {
    const t = `${pad(now.getHours())}:${pad(now.getMinutes())}`
    const inside = p.start_time <= p.end_time
      ? t >= p.start_time && t < p.end_time
      : t >= p.start_time || t < p.end_time // runs past midnight
    if (!inside) return false
  }
  return true
}

function matches(p: Promotion, l: PromoLine): boolean {
  if (p.scope === 'all') return true
  if (p.scope === 'category') return l.categoryId != null && p.category_ids.includes(l.categoryId)
  return p.product_ids.includes(l.productId) || (l.parentId != null && p.product_ids.includes(l.parentId))
}

function lineSaving(p: Promotion, l: PromoLine): number {
  const gross = lineAmount(l.unitPrice, l.qty)
  let saving = 0
  switch (p.type) {
    case 'percent_off':
      saving = Math.round((gross * p.value) / 100)
      break
    case 'amount_off':
      saving = Math.min(gross, p.value * l.qty)
      break
    case 'buy_x_get_y': {
      const group = (p.buy_qty ?? 0) + (p.get_qty ?? 0)
      if (group > 0) saving = Math.floor(l.qty / group) * (p.get_qty ?? 0) * l.unitPrice
      break
    }
    case 'bundle_price': {
      const n = p.buy_qty ?? 0
      if (n >= 2) saving = Math.floor(l.qty / n) * Math.max(0, n * l.unitPrice - p.value)
      break
    }
    default:
      break
  }
  return Math.max(0, Math.min(gross, Math.round(saving * 100) / 100))
}

export function describe(p: Promotion): string {
  switch (p.type) {
    case 'percent_off': return `${p.value}% off`
    case 'amount_off': return `KES ${p.value} off each`
    case 'buy_x_get_y': return `Buy ${p.buy_qty} get ${p.get_qty} free`
    case 'bundle_price': return `${p.buy_qty} for KES ${p.value}`
    case 'spend_discount': return `${p.value}% off when you spend KES ${p.min_spend}`
  }
}

export function applyPromotions(
  lines: PromoLine[],
  promos: Promotion[],
  now: Date,
  opts: { manualCartDiscount: boolean },
): PromoResult {
  const live = promos.filter((p) => isLive(p, now))
  const lineOffers = live.filter((p) => p.type !== 'spend_discount')
  const result: PromoResult = { lines: {}, cart: null, linesTotal: 0 }

  let remaining = 0
  for (const l of lines) {
    let best: LineOffer | null = null
    if (!l.hasManualDiscount) {
      for (const p of lineOffers) {
        if (!matches(p, l)) continue
        const amount = lineSaving(p, l)
        if (amount > 0 && (!best || amount > best.amount)) best = { amount, label: `${p.name}` }
      }
    }
    if (best) {
      result.lines[l.id] = best
      result.linesTotal += best.amount
    }
    remaining += l.netBeforeOffers - (best?.amount ?? 0)
  }

  if (!opts.manualCartDiscount) {
    let bestCart: LineOffer | null = null
    for (const p of live) {
      if (p.type !== 'spend_discount' || !p.min_spend || remaining < p.min_spend) continue
      const amount = Math.round((remaining * p.value) / 100)
      if (amount > 0 && (!bestCart || amount > bestCart.amount)) bestCart = { amount, label: p.name }
    }
    result.cart = bestCart
  }
  return result
}
