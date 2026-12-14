import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { resetRequestCode, applyResetCode } from '@/lib/pinLock'

/** Offline edition: forgot PIN. The owner sends the request code to Fazilabs, gets a reset code back. */
export function LocalForgotPinDialog({
  userId, isAdmin, onClose, onDone,
}: { userId: number; isAdmin: boolean; onClose: () => void; onDone: () => void }) {
  const [request, setRequest] = useState('')
  const [code, setCode] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => { if (isAdmin) resetRequestCode(userId).then(setRequest).catch(() => setError('Could not make a request code.')) }, [userId, isAdmin])

  const apply = async () => {
    if (code.trim().length < 20) { setError('Paste the reset code you received'); return }
    if (pin.length < 4) { setError('New PIN must be at least 4 digits'); return }
    setBusy(true); setError('')
    try { await applyResetCode(userId, code, pin); setDone(true) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{done ? 'PIN changed' : 'Forgot your PIN?'}</DialogTitle></DialogHeader>
        {done ? (
          <>
            <p className="text-sm text-gray-600">Your PIN was changed. Sign in with the new PIN.</p>
            <DialogFooter><Button onClick={onDone}>OK</Button></DialogFooter>
          </>
        ) : !isAdmin ? (
          <>
            <p className="text-sm text-gray-600">Ask the owner (admin) to set a new PIN for you from the Staff page.</p>
            <DialogFooter><Button onClick={onClose}>OK</Button></DialogFooter>
          </>
        ) : (
          <>
            <ol className="text-sm text-gray-600 list-decimal pl-5 space-y-1">
              <li>Send this request code to Fazilabs on WhatsApp. We will confirm it is really you.</li>
              <li>Paste the reset code we send back, and choose a new PIN.</li>
            </ol>
            <div className="rounded-lg bg-gray-50 border border-gray-200 px-3 py-2 font-mono text-xs break-all select-all">{request || '…'}</div>
            <Input placeholder="Reset code from Fazilabs" value={code} onChange={(e) => { setCode(e.target.value); setError('') }} />
            <Input type="password" inputMode="numeric" maxLength={8} placeholder="New PIN (4-8 digits)" value={pin}
              onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 8)); setError('') }} />
            {error && <p className="text-xs text-red-500 font-medium">{error}</p>}
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button onClick={apply} disabled={busy}>{busy ? 'Please wait…' : 'Set new PIN'}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
