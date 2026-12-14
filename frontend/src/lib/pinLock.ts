import { verifyAsync } from '@noble/ed25519'
import { b32d, b32e } from '@/lib/licenceCodec'
import { LICENCE_PUBLIC_KEY, deviceFingerprint } from '@/lib/licence'
import { localGetSetting, localSetSetting, localGetUsers, localUpdateUser, localAuditEvent } from '@/lib/local-commands'

// Offline edition PIN safety. Everything lives in the local database settings, so it survives
// closing the app (and is covered by backups).

export const MAX_FAILS = 5
export const LOCK_MINUTES = 15

interface FailState { n: number; until: number }

const failKey = (userId: number) => `pin_fail_${userId}`

async function readFail(userId: number): Promise<FailState> {
  try {
    const raw = await localGetSetting(failKey(userId))
    if (raw) return JSON.parse(raw) as FailState
  } catch { /* none */ }
  return { n: 0, until: 0 }
}

/** Minutes left on a lockout, or 0 when the user may try. */
export async function lockMinutesLeft(userId: number): Promise<number> {
  const s = await readFail(userId)
  const ms = s.until - Date.now()
  return ms > 0 ? Math.ceil(ms / 60000) : 0
}

/** Count a wrong PIN. Returns tries left, or 0 when this one locked the account. */
export async function recordWrongPin(userId: number, userName = ''): Promise<number> {
  const s = await readFail(userId)
  const expired = s.until && s.until <= Date.now()
  const n = (expired ? 0 : s.n) + 1
  if (n >= MAX_FAILS) {
    await localSetSetting(failKey(userId), JSON.stringify({ n: 0, until: Date.now() + LOCK_MINUTES * 60000 }))
    void localAuditEvent('user.locked_out', userId, userName, { minutes: LOCK_MINUTES }).catch(() => {})
    return 0
  }
  await localSetSetting(failKey(userId), JSON.stringify({ n, until: 0 }))
  return MAX_FAILS - n
}

export const clearWrongPins = (userId: number) => localSetSetting(failKey(userId), JSON.stringify({ n: 0, until: 0 }))

// ── Forgotten PIN: owner shows a request code, Fazilabs signs a reset code ───────────────────────

const TAG = new TextEncoder().encode('fazistore-pin-reset-v1')
const nonceKey = (userId: number) => `pin_reset_nonce_${userId}`

const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
const b64d = (s: string): Uint8Array => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0))
}

async function requestBytes(userId: number, nonce: number[]): Promise<Uint8Array> {
  const out = new Uint8Array(18)
  out.set(hexToBytes(await deviceFingerprint()), 0) // 10 bytes
  new DataView(out.buffer).setUint32(10, userId)    // 4 bytes
  out.set(nonce, 14)                                // 4 bytes
  return out
}

/** The code the owner reads out. It stays the same until used, so it can be sent on WhatsApp and come back. */
export async function resetRequestCode(userId: number): Promise<string> {
  let nonce: number[] | null = null
  try { const raw = await localGetSetting(nonceKey(userId)); if (raw) nonce = JSON.parse(raw) } catch { /* new */ }
  if (!nonce || nonce.length !== 4) {
    nonce = Array.from(crypto.getRandomValues(new Uint8Array(4)))
    await localSetSetting(nonceKey(userId), JSON.stringify(nonce))
  }
  const g = b32e(await requestBytes(userId, nonce)).match(/.{1,4}/g)!.join('-')
  return `FZR-${g}`
}

/** Check the signed reset code and set the new PIN. Throws a readable message on failure. */
export async function applyResetCode(userId: number, code: string, newPin: string): Promise<void> {
  if (!LICENCE_PUBLIC_KEY) throw new Error('This build cannot check reset codes.')
  const raw = await localGetSetting(nonceKey(userId))
  if (!raw) throw new Error('Start again: ask for a new request code first.')
  const nonce = JSON.parse(raw) as number[]
  let ok = false
  try {
    const msg = new Uint8Array([...TAG, ...(await requestBytes(userId, nonce))])
    ok = await verifyAsync(b32d(code).slice(0, 64), msg, b64d(LICENCE_PUBLIC_KEY))
  } catch { ok = false }
  if (!ok) throw new Error('That reset code is not right for this request.')
  const u = (await localGetUsers()).find((x) => x.id === userId)
  if (!u) throw new Error('User not found.')
  await localUpdateUser(u.id, u.name, newPin, u.role, u.is_active)
  await localSetSetting(nonceKey(userId), '') // one use only
  await clearWrongPins(userId)
  void localAuditEvent('user.pin_reset', u.id, u.name, { how: 'reset code from Fazilabs' }).catch(() => {})
}
