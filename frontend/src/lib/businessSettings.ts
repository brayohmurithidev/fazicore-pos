import type { Settings } from '@/types'

// Switches that belong to the business, so every device shares them through the server.
// (Printer, paper, auto-print, theme and the like stay on each device.)
const MAP: Array<[keyof Settings, string]> = [
  ['cash', 'cash'],
  ['mpesaManual', 'mpesa_manual'],
  ['mpesaStk', 'mpesa_stk'],
  ['credit', 'credit'],
  ['other', 'other'],
  ['lowStockAlerts', 'low_stock_alerts'],
  ['expiryTracking', 'expiry_tracking'],
  ['showVat', 'show_vat'],
  ['receiptBranch', 'receipt_branch'],
  ['receiptPhone', 'receipt_phone'],
  ['receiptEmail', 'receipt_email'],
  ['receiptKraPin', 'receipt_kra_pin'],
  ['receiptVatNo', 'receipt_vat_no'],
  ['receiptCashier', 'receipt_cashier'],
  ['receiptFooter', 'receipt_footer'],
  ['logoData', 'receipt_logo'],
  ['showLogo', 'show_logo'],
  ['receiptWebsite', 'receipt_website'],
]

/** The server-side part of a settings change, or null when it holds nothing shared. */
export function toServerSwitches(patch: Partial<Settings>): Record<string, boolean | string> | null {
  const out: Record<string, boolean | string> = {}
  for (const [local, server] of MAP) {
    const v = patch[local]
    if (typeof v === 'boolean' || typeof v === 'string') out[server] = v
  }
  return Object.keys(out).length ? out : null
}

/** What the server says, as a settings patch (only keys the server has). */
export function fromServerSwitches(bs: Record<string, boolean | string> | null | undefined): Partial<Settings> {
  const out: Record<string, boolean | string> = {}
  if (!bs) return {}
  for (const [local, server] of MAP) {
    if (typeof bs[server] === 'boolean' || typeof bs[server] === 'string') out[local as string] = bs[server]
  }
  return out as Partial<Settings>
}
