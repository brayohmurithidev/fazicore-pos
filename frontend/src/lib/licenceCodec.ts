// Readable licence codes. Must stay in step with backend/app/licensing/__init__.py.
// Letters and digits only (no I, L, O, U); case, dashes and spaces are ignored.

const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const EPOCH_MS = Date.UTC(2020, 0, 1)
const DAY_MS = 86_400_000

export function b32e(data: Uint8Array): string {
  let bits = ''
  for (const b of data) bits += b.toString(2).padStart(8, '0')
  bits += '0'.repeat((5 - (bits.length % 5)) % 5)
  let out = ''
  for (let i = 0; i < bits.length; i += 5) out += ALPHA[parseInt(bits.slice(i, i + 5), 2)]
  return out
}

export function b32d(text: string): Uint8Array {
  const t = text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  let bits = ''
  for (const ch of t) {
    const ix = ALPHA.indexOf(ch)
    if (ix < 0) throw new Error('Not a valid code')
    bits += ix.toString(2).padStart(5, '0')
  }
  const out = new Uint8Array(Math.floor(bits.length / 8))
  for (let i = 0; i < out.length; i++) out[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2)
  return out
}

const group = (s: string, n: number) => (s.match(new RegExp(`.{1,${n}}`, 'g')) ?? []).join('-')
const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const dayToIso = (days: number) => new Date(EPOCH_MS + days * DAY_MS).toISOString().slice(0, 10)

/** The short code a Windows PC shows, e.g. FZW-7K3M-9QPD-X2HT-84AB. `fp` is the 20-character fingerprint. */
export const shortRequestCode = (fp: string) => `FZW-${group(b32e(hexToBytes(fp)), 4)}`

export const isCompactLicence = (text: string) => /^fz[\s-]/i.test(text.trim())

export interface CompactLicence {
  body: Uint8Array
  sig: Uint8Array
  platform: 'windows' | 'android'
  fp: string
  issued: string
  updates_until: string
  id: string
  business: string
}

/** Split a compact licence into its signed bytes, signature and fields. Does not check the signature. */
export function parseCompactLicence(text: string): CompactLicence {
  const raw = b32d(text.trim().slice(3))
  const body = raw.slice(0, raw.length - 64)
  const sig = raw.slice(raw.length - 64)
  if (sig.length !== 64 || body.length < 17 || body[0] !== 2) throw new Error('bad licence')
  const n = body[16]
  const dec = new TextDecoder()
  return {
    body, sig,
    platform: body[1] === 1 ? 'windows' : 'android',
    fp: bytesToHex(body.slice(2, 12)),
    issued: dayToIso((body[12] << 8) | body[13]),
    updates_until: dayToIso((body[14] << 8) | body[15]),
    id: dec.decode(body.slice(17, 17 + n)),
    business: dec.decode(body.slice(17 + n)),
  }
}
