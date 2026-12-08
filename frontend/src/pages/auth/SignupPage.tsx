import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Loader2, ChevronLeft } from 'lucide-react'
import { useAuthStore } from '@/stores/auth'
import { useOfflineAuthStore } from '@/stores/offlineAuth'
import { hashPin } from '@/lib/pinHash'
import {
  signupErrorMessage, useSignupComplete, useSignupOtpRequest, useSignupOtpVerify,
  type BusinessType,
} from '@/lib/queries'
import type { User } from '@/types'

const TYPES: { value: BusinessType; label: string }[] = [
  { value: 'shop', label: 'General shop' },
  { value: 'minimart', label: 'Minimart' },
  { value: 'grocery', label: 'Grocery / mama mboga' },
  { value: 'supermarket', label: 'Supermarket' },
  { value: 'retail', label: 'Retail store' },
  { value: 'wholesale', label: 'Wholesale' },
  { value: 'boutique', label: 'Boutique / clothes' },
  { value: 'bar', label: 'Bar / liquor' },
  { value: 'restaurant', label: 'Restaurant / cafe' },
  { value: 'other', label: 'Other' },
]

const inputCls =
  'w-full text-sm border border-gray-200 rounded-lg px-3.5 py-3 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 transition-colors'
const btnCls =
  'w-full text-sm font-semibold px-4 py-3 bg-amber-500 text-white rounded-lg hover:bg-amber-600 active:bg-amber-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2'

function deviceId(): string {
  let id = localStorage.getItem('fazi-device-id')
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem('fazi-device-id', id)
  }
  return id
}

function initials(name: string) {
  return name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
}

export function SignupPage() {
  const navigate = useNavigate()
  const { login, setOrgSlug } = useAuthStore()
  const rememberCred = useOfflineAuthStore((s) => s.rememberCred)
  const otpRequest = useSignupOtpRequest()
  const otpVerify = useSignupOtpVerify()
  const complete = useSignupComplete()

  const [step, setStep] = useState<'phone' | 'code' | 'details'>('phone')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [token, setToken] = useState('')
  const [bizName, setBizName] = useState('')
  const [bizType, setBizType] = useState<BusinessType>('shop')
  const [ownerName, setOwnerName] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [resendIn, setResendIn] = useState(0)

  useEffect(() => {
    if (resendIn <= 0) return
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [resendIn])

  const sendCode = () => {
    setError('')
    otpRequest.mutate({ phone: phone.trim() }, {
      onSuccess: () => { setStep('code'); setResendIn(45) },
      onError: (e) => setError(signupErrorMessage(e)),
    })
  }

  const verify = () => {
    setError('')
    otpVerify.mutate({ phone: phone.trim(), code }, {
      onSuccess: (d) => { setToken(d.signup_token); setStep('details') },
      onError: (e) => { setCode(''); setError(signupErrorMessage(e)) },
    })
  }

  const finish = () => {
    setError('')
    if (bizName.trim().length < 2) return setError('Enter your business name')
    if (ownerName.trim().length < 2) return setError('Enter your name')
    if (!/^\d{4,6}$/.test(pin)) return setError('PIN must be 4 to 6 digits')
    complete.mutate(
      {
        signup_token: token, phone: phone.trim(), business_name: bizName.trim(),
        business_type: bizType, owner_name: ownerName.trim(), pin, device_id: deviceId(),
      },
      {
        onSuccess: async (d) => {
          try {
            rememberCred(d.org_slug, d.user.id, await hashPin(pin), d.access_token, d.refresh_token)
          } catch { /* offline caching unsupported; online login still works */ }
          const user: User = {
            id: String(d.user.id),
            name: d.user.name,
            role: d.user.role as User['role'],
            branch: String(d.user.branch_id ?? ''),
            branch_name: d.user.branch_name ?? undefined,
            avatar: d.user.avatar ?? initials(d.user.name),
            photo_url: d.user.photo_url ?? undefined,
            pin: '',
          }
          setOrgSlug(d.org_slug)
          login(user, d.access_token, d.refresh_token)
          navigate('/dashboard', { replace: true })
        },
        onError: (e) => setError(signupErrorMessage(e)),
      },
    )
  }

  const back = () => {
    setError('')
    if (step === 'code') setStep('phone')
    else if (step === 'details') setStep('code')
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6">
      <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-sm shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          {step === 'phone' ? (
            <Link to="/login" className="flex items-center gap-1 text-sm text-gray-400 hover:text-gray-700">
              <ChevronLeft size={15} /> Sign in
            </Link>
          ) : (
            <button onClick={back} className="flex items-center gap-1 text-sm text-gray-400 hover:text-gray-700">
              <ChevronLeft size={15} /> Back
            </button>
          )}
          <div className="text-lg font-extrabold tracking-tight">
            <span className="text-gray-900">fazi</span><span className="text-amber-500">store</span>
          </div>
          <div className="w-14 text-right text-[11px] text-gray-300">
            {step === 'phone' ? '1/3' : step === 'code' ? '2/3' : '3/3'}
          </div>
        </div>

        <div className="p-8 space-y-3">
          {step === 'phone' && (
            <form onSubmit={(e) => { e.preventDefault(); sendCode() }} className="space-y-3">
              <h2 className="font-bold text-lg text-gray-900">Start your free trial</h2>
              <p className="text-sm text-gray-400">No card needed. We will text you a code to confirm your number.</p>
              <input
                autoFocus type="tel" inputMode="tel" className={inputCls}
                placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)}
              />
              <button type="submit" className={btnCls} disabled={otpRequest.isPending || phone.trim().length < 9}>
                {otpRequest.isPending && <Loader2 size={15} className="animate-spin" />} Send code
              </button>
            </form>
          )}

          {step === 'code' && (
            <form onSubmit={(e) => { e.preventDefault(); verify() }} className="space-y-3">
              <h2 className="font-bold text-lg text-gray-900">Enter the code</h2>
              <p className="text-sm text-gray-400">We sent a 6-digit code to {phone}.</p>
              <input
                autoFocus inputMode="numeric" maxLength={6} className={`${inputCls} tracking-[0.4em] text-center text-lg`}
                placeholder="••••••" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <button type="submit" className={btnCls} disabled={otpVerify.isPending || code.length !== 6}>
                {otpVerify.isPending && <Loader2 size={15} className="animate-spin" />} Confirm
              </button>
              <button
                type="button" onClick={sendCode} disabled={resendIn > 0 || otpRequest.isPending}
                className="w-full text-xs text-gray-400 hover:text-gray-700 disabled:opacity-60 py-1"
              >
                {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
              </button>
            </form>
          )}

          {step === 'details' && (
            <form onSubmit={(e) => { e.preventDefault(); finish() }} className="space-y-3">
              <h2 className="font-bold text-lg text-gray-900">About your business</h2>
              <div>
                <label className="text-xs text-gray-500 font-medium mb-1 block">Business name</label>
                <input autoFocus className={inputCls} placeholder="e.g. Mama Njeri Shop" value={bizName}
                  onChange={(e) => setBizName(e.target.value)} />
              </div>
              <div>
                <label className="text-xs text-gray-500 font-medium mb-1 block">What do you sell?</label>
                <select className={inputCls} value={bizType} onChange={(e) => setBizType(e.target.value as BusinessType)}>
                  {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs text-gray-500 font-medium mb-1 block">Your name</label>
                <input className={inputCls} placeholder="e.g. Jane Wanjiku" value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)} />
              </div>
              <div>
                <label className="text-xs text-gray-500 font-medium mb-1 block">Choose a PIN (4 to 6 digits)</label>
                <input type="password" inputMode="numeric" maxLength={6} className={inputCls} placeholder="••••"
                  value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
              </div>
              <button type="submit" className={btnCls} disabled={complete.isPending}>
                {complete.isPending && <Loader2 size={15} className="animate-spin" />} Create my shop
              </button>
            </form>
          )}

          {error && <p className="text-xs text-red-500">{error}</p>}
        </div>
      </div>
      <p className="text-xs text-gray-300 mt-8">Fazilabs Business Solutions</p>
    </div>
  )
}
