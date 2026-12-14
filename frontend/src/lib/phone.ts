// Kenyan numbers: 0712 345 678 / 712345678 / 254712345678 / +254712345678 all become +254712345678.
// Anything we cannot read as a Kenyan number is kept as typed.
export function normalisePhone(raw: string): string {
  const d = raw.replace(/[^\d+]/g, '')
  if (!d) return ''
  const digits = d.replace(/\D/g, '')
  if (d.startsWith('+254') && digits.length === 12) return `+${digits}`
  if (digits.startsWith('254') && digits.length === 12) return `+${digits}`
  if (digits.startsWith('0') && digits.length === 10) return `+254${digits.slice(1)}`
  if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) return `+254${digits}`
  return raw.trim()
}

/** For display: +254 707 750 879 */
export function formatPhone(raw: string | null | undefined): string {
  if (!raw) return ''
  const n = normalisePhone(raw)
  const m = /^\+254(\d{3})(\d{3})(\d{3})$/.exec(n)
  return m ? `+254 ${m[1]} ${m[2]} ${m[3]}` : raw
}
