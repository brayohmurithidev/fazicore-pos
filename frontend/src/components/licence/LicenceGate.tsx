import { useEffect, useState } from 'react'
import { isTauri } from '@/hooks/useTauri'
import { isLocalMode } from '@/lib/local-mode'
import { checkLicence, requestCode, saveLicence, savedLicence, type LicenceStatus } from '@/lib/licence'
import { TitleBar } from '@/components/layout/TitleBar'
import { Button } from '@/components/ui/button'

/** In the offline edition, nothing opens until a valid licence for this computer is entered. */
export function LicenceGate({ children }: { children: React.ReactNode }) {
  // Test-only: the Mac test build (release-offline-mac.yml) sets this so it opens without a licence.
  // The Windows release workflow never sets it, so customer builds always ask for a licence.
  const needed = isTauri && isLocalMode && import.meta.env.VITE_SKIP_LICENCE !== 'true'
  const [status, setStatus] = useState<LicenceStatus | 'checking'>(needed ? 'checking' : { ok: true, business: '', updatesUntil: '' })
  const [req, setReq] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!needed) return
    requestCode().then(setReq).catch(() => setReq(''))
    const have = savedLicence()
    if (!have) { setStatus({ ok: false, reason: '' }); return }
    checkLicence(have).then(setStatus)
  }, [needed])

  if (status === 'checking') return null
  if (status.ok) return <>{children}</>

  const activate = async () => {
    setBusy(true)
    const s = await checkLicence(code)
    if (s.ok) saveLicence(code)
    setStatus(s)
    setBusy(false)
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <TitleBar />
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-5">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Activate Fazistore POS</h1>
            <p className="text-sm text-gray-500 mt-1">
              Send the code below to Fazilabs on WhatsApp. You will get an activation code back. Paste it here. No internet needed.
            </p>
          </div>
          <div>
            <div className="text-xs font-semibold text-gray-500 mb-1">1. Your request code</div>
            <div className="flex gap-2">
              <input readOnly value={req} className="flex-1 min-w-0 text-xs font-mono border border-gray-200 rounded-md px-2 py-2 bg-gray-50" />
              <Button variant="outline" onClick={() => { navigator.clipboard.writeText(req); setCopied(true) }}>{copied ? 'Copied' : 'Copy'}</Button>
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold text-gray-500 mb-1">2. Activation code from Fazilabs</div>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={4}
              className="w-full text-xs font-mono border border-gray-200 rounded-md px-2 py-2"
              placeholder="Paste the activation code here (starts with FZ-)"
            />
          </div>
          {!status.ok && status.reason && <div className="text-sm text-red-600">{status.reason}</div>}
          <Button className="w-full" disabled={busy || !code.trim()} onClick={activate}>Activate</Button>
        </div>
      </div>
    </div>
  )
}
