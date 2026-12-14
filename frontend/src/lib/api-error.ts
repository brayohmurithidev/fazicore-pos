/**
 * Turns whatever an API call threw into a sentence a person can read.
 * FastAPI sends `detail` as a string for our own errors but as a list of
 * { loc, msg, ... } objects when a field fails validation; rendering that list
 * directly crashes React, so every error message goes through here.
 */
export function apiErrorText(e: unknown, fallback = 'Something went wrong'): string {
  if (typeof e === 'string') return e || fallback
  const d = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof d === 'string' && d) return d
  if (Array.isArray(d) && d.length > 0) {
    const parts = d.map((item) => {
      if (typeof item === 'string') return item
      const it = item as { loc?: unknown[]; msg?: string }
      const field = Array.isArray(it.loc) ? String(it.loc[it.loc.length - 1] ?? '').replace(/_/g, ' ') : ''
      const msg = it.msg ?? 'is not valid'
      return field && field !== 'body' ? `${field}: ${msg}` : msg
    })
    return parts.join('. ')
  }
  if (d && typeof d === 'object') {
    const m = (d as { msg?: string; message?: string }).msg ?? (d as { message?: string }).message
    if (m) return m
  }
  const m = (e as Error)?.message
  return m && typeof m === 'string' ? m : fallback
}
