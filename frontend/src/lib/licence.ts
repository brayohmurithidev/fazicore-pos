import { invoke } from '@tauri-apps/api/core'
import { verifyAsync } from '@noble/ed25519'
import { isCompactLicence, parseCompactLicence, shortRequestCode } from '@/lib/licenceCodec'

// The offline edition is switched on by a licence: <payload>.<signature>, both base64url, signed
// by Fazilabs with Ed25519 (see backend/app/licensing). The app holds only the public key, so a
// licence can be checked with no internet. It is tied to this computer.

export const LICENCE_PUBLIC_KEY = (import.meta.env.VITE_LICENCE_PUBLIC_KEY as string | undefined) ?? ''
const BUILD_DATE = (import.meta.env.VITE_BUILD_DATE as string | undefined) ?? ''
const STORE_KEY = 'fazi-licence'

const b64d = (s: string): Uint8Array => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0))
}

/** A short stable id for this computer. Never the raw machine id. */
export async function deviceFingerprint(): Promise<string> {
  const raw = await invoke<string>('machine_id')
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fazistore:${raw}`))
  return Array.from(new Uint8Array(h)).slice(0, 10).map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** What the customer sends to Fazilabs (e.g. on WhatsApp) to get an activation code. */
export async function requestCode(): Promise<string> {
  return shortRequestCode(await deviceFingerprint())
}

export type LicenceStatus =
  | { ok: true; business: string; updatesUntil: string }
  | { ok: false; reason: string }

export async function checkLicence(code: string): Promise<LicenceStatus> {
  if (!LICENCE_PUBLIC_KEY) return { ok: false, reason: 'This build has no licence key set.' }
  let body: Uint8Array
  let sig: Uint8Array
  let compact: ReturnType<typeof parseCompactLicence> | null = null
  try {
    if (isCompactLicence(code)) {
      compact = parseCompactLicence(code)
      body = compact.body
      sig = compact.sig
    } else {
      const [b, s] = code.trim().split('.')
      body = b64d(b)
      sig = b64d(s)
    }
  } catch {
    return { ok: false, reason: 'This is not a licence.' }
  }
  let valid = false
  try {
    valid = await verifyAsync(sig, body, b64d(LICENCE_PUBLIC_KEY))
  } catch {
    valid = false
  }
  if (!valid) return { ok: false, reason: 'This licence was not issued by Fazilabs.' }
  const p = compact
    ? { v: 1, business: compact.business, fp: compact.fp, platform: compact.platform, updates_until: compact.updates_until }
    : (JSON.parse(new TextDecoder().decode(body)) as {
        v: number; business: string; fp: string; platform: string; updates_until: string
      })
  if (p.v !== 1) return { ok: false, reason: 'Unsupported licence version.' }
  if (p.platform !== 'windows') return { ok: false, reason: 'This licence is for a different kind of device.' }
  if (p.fp !== (await deviceFingerprint())) return { ok: false, reason: 'This licence is for a different computer.' }
  if (BUILD_DATE && BUILD_DATE > p.updates_until) {
    return { ok: false, reason: `Your updates ended on ${p.updates_until}. This version was released later. Install the version you bought, or renew.` }
  }
  return { ok: true, business: p.business, updatesUntil: p.updates_until }
}

export const saveLicence = (code: string) => localStorage.setItem(STORE_KEY, code.trim())
export const savedLicence = () => localStorage.getItem(STORE_KEY) ?? ''

/** Business name written in the saved licence (already checked at start-up), for receipts and headers. */
export function licenceBusiness(): string | null {
  try {
    const saved = savedLicence()
    if (isCompactLicence(saved)) return parseCompactLicence(saved).business
    const body = saved.split('.')[0]
    return (JSON.parse(new TextDecoder().decode(b64d(body))) as { business?: string }).business ?? null
  } catch {
    return null
  }
}

export interface LicenceDetails {
  business: string
  licenceId: string
  issued: string
  updatesUntil: string
  buildDate: string
}

/** Fields written in the saved licence, for the Settings > Licence card. Not a validity check. */
export function licenceDetails(): LicenceDetails | null {
  try {
    const saved = savedLicence()
    if (!saved) return null
    if (isCompactLicence(saved)) {
      const c = parseCompactLicence(saved)
      return { business: c.business, licenceId: c.id, issued: c.issued, updatesUntil: c.updates_until, buildDate: BUILD_DATE }
    }
    const p = JSON.parse(new TextDecoder().decode(b64d(saved.split('.')[0]))) as {
      business?: string; id?: string; issued?: string; updates_until?: string
    }
    return { business: p.business ?? '', licenceId: p.id ?? '', issued: p.issued ?? '', updatesUntil: p.updates_until ?? '', buildDate: BUILD_DATE }
  } catch {
    return null
  }
}
