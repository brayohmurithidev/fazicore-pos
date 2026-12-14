import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

function detailOf(e: unknown): string {
  const d = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  return typeof d === 'string' ? d : 'Something went wrong. Check your internet and try again.'
}

/** Online PIN reset. Admins get a 6-digit code by SMS on the business phone; everyone else asks an admin. */
export function ForgotPinDialog({
  orgSlug, userId, isAdmin, onClose, onDone,
}: { orgSlug: string; userId: number; isAdmin: boolean; onClose: () => void; onDone: () => void }) {
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const send = async () => {
    setBusy(true); setError('')
    try {
      const r = await api.post('/auth/pin-reset/request', { org_slug: orgSlug, user_id: userId })
      setSentTo(r.data?.sent_to ?? 'the business phone')
    } catch (e) { setError(detailOf(e)) } finally { setBusy(false) }
  }

  const confirm = async () => {
    if (code.length !== 6) { setError('Enter the 6-digit code'); return }
    if (pin.length < 4) { setError('New PIN must be at least 4 digits'); return }
    setBusy(true); setError('')
    try {
      await api.post('/auth/pin-reset/confirm', { org_slug: orgSlug, user_id: userId, code, new_pin: pin })
      setDone(true)
    } catch (e) { setError(detailOf(e)) } finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>{done ? 'PIN changed' : 'Forgot your PIN?'}</DialogTitle></DialogHeader>
        {done ? (
          <>
            <p className="text-sm text-gray-600">Your PIN was changed. Sign in with the new PIN.</p>
            <DialogFooter><Button onClick={onDone}>OK</Button></DialogFooter>
          </>
        ) : !isAdmin ? (
          <>
            <p className="text-sm text-gray-600">Ask your admin to set a new PIN for you. They can do it from the Staff page.</p>
            <DialogFooter><Button onClick={onClose}>OK</Button></DialogFooter>
          </>
        ) : (
          <>
            {sentTo == null ? (
              <p className="text-sm text-gray-600">We will text a 6-digit code to the business phone saved in Business info.</p>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-gray-600">Code sent to {sentTo}. It works for 10 minutes.</p>
                <Input inputMode="numeric" maxLength={6} placeholder="6-digit code" value={code}
                  onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError('') }} />
                <Input type="password" inputMode="numeric" maxLength={8} placeholder="New PIN (4-8 digits)" value={pin}
                  onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 8)); setError('') }} />
              </div>
            )}
            {error && <p className="text-xs text-red-500 font-medium">{error}</p>}
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button onClick={sentTo == null ? send : confirm} disabled={busy}>
                {busy ? 'Please wait…' : sentTo == null ? 'Send code' : 'Set new PIN'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
