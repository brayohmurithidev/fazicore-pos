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
]

/** The server-side part of a settings change, or null when it holds nothing shared. */
export function toServerSwitches(patch: Partial<Settings>): Record<string, boolean> | null {
  const out: Record<string, boolean> = {}
  for (const [local, server] of MAP) {
    const v = patch[local]
    if (typeof v === 'boolean') out[server] = v
  }
  return Object.keys(out).length ? out : null
}

/** What the server says, as a settings patch (only keys the server has). */
export function fromServerSwitches(bs: Record<string, boolean> | null | undefined): Partial<Settings> {
  const out: Record<string, boolean> = {}
  if (!bs) return {}
  for (const [local, server] of MAP) {
    if (typeof bs[server] === 'boolean') out[local as string] = bs[server]
  }
  return out as Partial<Settings>
}
