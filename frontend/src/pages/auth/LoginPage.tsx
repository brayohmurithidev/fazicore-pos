import { ClearButton } from '@/components/shared/ClearButton'
import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router'
import { ChevronLeft, Building2, Lock, AlertCircle, Loader2, Delete, HardDrive } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { RoleBadge } from '@/components/shared/RoleBadge'
import { useAuthStore } from '@/stores/auth'
import { useBranchStore } from '@/stores/branch'
import { useOfflineAuthStore, type CachedRosterUser } from '@/stores/offlineAuth'
import { hashPin } from '@/lib/pinHash'
import { useOrgUsers, usePinLogin, useClockIn } from '@/lib/queries'
import { isLocalMode } from '@/lib/local-mode'
import { LocalForgotPinDialog } from '@/components/auth/LocalForgotPinDialog'
import { lockMinutesLeft, recordWrongPin, clearWrongPins } from '@/lib/pinLock'
import { ForgotPinDialog } from '@/components/auth/ForgotPinDialog'
import { localCountUsers, localGetUsers, localVerifyPin, localCreateUser, localSetSetting } from '@/lib/local-commands'
import type { LocalUser } from '@/lib/local-commands'
import type { ApiUser } from '@/types/api'
import type { User } from '@/types'

const MAX_ATTEMPTS = 5

type SelectableUser = {
  id: string | number
  name: string
  role: User['role']
  branch_id: number | null
  branch_name: string | null
  avatar: string
  _api: ApiUser
}

function getInitials(name: string) {
  return name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
}

const LONG_LIST = 6

function formatLastLogin(iso: string | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  const now = new Date()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === now.toDateString()) return `Today ${time}`
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ` ${time}`
}

function PageLogo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const iconH = size === 'lg' ? 'h-20' : size === 'sm' ? 'h-14' : 'h-16'
  const nameSize = size === 'lg' ? 'text-3xl' : size === 'sm' ? 'text-xl' : 'text-2xl'
  const tagSize = size === 'sm' ? 'text-[9px]' : 'text-[10px]'
  return (
    <div className="flex flex-col items-center gap-2">
      <img src="/assets/fazistore-icon.svg" alt="Fazistore POS" className={`${iconH} w-auto`} />
      <div className="text-center leading-none">
        <div className={`${nameSize} font-extrabold tracking-tight`}>
          <span className="text-gray-900">fazi</span><span className="text-amber-500">store</span>
        </div>
        <div className={`${tagSize} font-semibold tracking-[0.18em] text-gray-400 uppercase mt-1`}>
          Point of Sale &amp; Inventory
        </div>
      </div>
    </div>
  )
}

// ── Local (standalone) login ───────────────────────────────────────────────────

function LocalSetupScreen({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const handleCreate = async () => {
    if (!name.trim()) { setErr('Enter your name'); return }
    if (pin.length < 4) { setErr('PIN must be at least 4 digits'); return }
    if (pin !== confirm) { setErr('PINs do not match'); return }
    setBusy(true)
    try {
      await localCreateUser(name.trim(), pin, 'admin')
      onDone()
    } catch (e) {
      setErr(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6">
      <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-sm shadow-sm overflow-hidden">
        <div className="flex justify-center px-8 py-7 border-b border-gray-100">
          <PageLogo size="md" />
        </div>
        <div className="p-8">
          <div className="flex items-center gap-2 mb-1">
            <HardDrive size={16} className="text-amber-500" />
            <h2 className="font-bold text-lg text-gray-900">First-time Setup</h2>
          </div>
          <p className="text-sm text-gray-400 mb-5">Create your admin account to get started in offline mode.</p>

          <div className="space-y-3">
            <div>
              <label className="text-xs text-gray-500 font-medium mb-1 block">Your Name</label>
              <input
                autoFocus
                className="w-full text-sm border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 transition-colors"
                placeholder="e.g. Jane Wanjiku"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-gray-500 font-medium mb-1 block">PIN (4–8 digits)</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                className="w-full text-sm border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 transition-colors"
                placeholder="••••"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              />
            </div>
            <div>
              <label className="text-xs text-gray-500 font-medium mb-1 block">Confirm PIN</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                className="w-full text-sm border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 transition-colors"
                placeholder="••••"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))}
              />
            </div>
            {err && <p className="text-xs text-red-500">{err}</p>}
            <button
              onClick={handleCreate}
              disabled={busy}
              className="w-full text-sm font-semibold px-4 py-3 bg-amber-500 text-white rounded-lg hover:bg-amber-600 active:bg-amber-700 transition-colors disabled:opacity-50 mt-1"
            >
              {busy ? 'Creating…' : 'Create Account & Start'}
            </button>
          </div>
        </div>
      </div>
      <p className="text-xs text-gray-300 mt-8">Standalone mode · No internet required</p>
    </div>
  )
}

function LocalLoginPage() {
  const [users, setUsers] = useState<LocalUser[]>([])
  const [selectedUser, setSelectedUser] = useState<LocalUser | null>(null)
  const [pin, setPin] = useState('')
  const [pinAttempts, setPinAttempts] = useState(0)
  const [pinLocked, setPinLocked] = useState(false)
  const [shakeKey, setShakeKey] = useState(0)
  const [error, setError] = useState('')
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null)
  const [lockMsg, setLockMsg] = useState('')
  const [forgotOpen, setForgotOpen] = useState(false)
  const { login, setClockedIn } = useAuthStore()
  const clockIn = useClockIn()
  const navigate = useNavigate()

  const load = async () => {
    const count = await localCountUsers()
    if (count === 0) { setNeedsSetup(true); return }
    setNeedsSetup(false)
    setUsers(await localGetUsers())
  }

  useEffect(() => { load() }, [])

  const roleHome = (role: string) =>
    role === 'cashier' ? '/pos' : role === 'stock' ? '/inventory' : '/dashboard'

  const handlePinKey = async (k: string) => {
    if (pinLocked || !selectedUser) return
    if (k === 'del') { setPin((p) => p.slice(0, -1)); setError(''); return }
    if (pin.length >= 8) return
    const next = pin + k
    setPin(next)
    if (next.length < 4) return

    const left = await lockMinutesLeft(selectedUser.id)
    if (left > 0) {
      setPin('')
      setLockMsg(`Too many wrong PINs. Try again in ${left} minute${left === 1 ? '' : 's'}.`)
      setPinLocked(true)
      return
    }
    const verified = await localVerifyPin(selectedUser.id, next)
    if (verified) {
      void clearWrongPins(selectedUser.id).catch(() => {})
      // the audit trail names whoever is signed in
      void localSetSetting('audit_actor', `${verified.id}|${verified.name}`).catch(() => {})
      const user: User = {
        id: String(verified.id),
        name: verified.name,
        role: verified.role as User['role'],
        branch: '',
        avatar: getInitials(verified.name),
        pin: '',
      }
      setTimeout(() => {
        login(user, 'local', 'local')
        // start the till shift (the cash-up prompts in the app shell pick it up)
        clockIn.mutate(undefined, {
          onSuccess: (att) => setClockedIn(att.id, att.clock_in),
          onSettled: () => navigate(roleHome(user.role)),
        })
      }, 200)
    } else if (next.length >= 4) {
      const rem = await recordWrongPin(selectedUser.id, selectedUser.name)
      setTimeout(() => {
        setPin('')
        setShakeKey((k) => k + 1)
        if (rem === 0) {
          setLockMsg('Too many wrong PINs. Try again in 15 minutes.')
          setPinLocked(true)
          setError('')
        } else {
          setError(`Wrong PIN. ${rem} ${rem === 1 ? 'try' : 'tries'} left.`)
        }
      }, 300)
    }
  }

  useEffect(() => {
    if (!selectedUser || pinLocked) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') handlePinKey(e.key)
      else if (e.key === 'Backspace') handlePinKey('del')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUser, pinLocked, pin, pinAttempts])

  if (needsSetup === null) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 size={26} className="animate-spin text-amber-500" />
      </div>
    )
  }

  if (needsSetup) {
    return <LocalSetupScreen onDone={load} />
  }

  const pageBase = 'min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6'

  // PIN screen
  if (selectedUser) {
    return (
      <div className={pageBase}>
        <div className="bg-white border border-gray-200 rounded-2xl w-full sm:max-w-sm shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
            <button onClick={() => { setSelectedUser(null); setPin(''); setError('') }} className="flex items-center gap-1 text-sm text-gray-400 hover:text-gray-700 transition-colors">
              <ChevronLeft size={15} /> Back
            </button>
            <PageLogo size="sm" />
            <div className="w-14" />
          </div>
          <div className="px-8 py-7">
            {pinLocked ? (
              <div className="text-center py-4">
                <div className="w-14 h-14 mx-auto mb-4 bg-red-50 rounded-full flex items-center justify-center">
                  <Lock size={24} className="text-red-500" />
                </div>
                <div className="font-bold text-lg text-gray-900 mb-2">Account Locked</div>
                <div className="text-sm text-gray-500 mb-7">{lockMsg || 'Too many failed attempts. Try again later.'}</div>
                <button onClick={() => { setPinAttempts(0); setPinLocked(false); setLockMsg(''); setSelectedUser(null) }} className="w-full py-3 px-4 bg-amber-500 text-white text-sm font-semibold rounded-xl hover:bg-amber-600 transition-colors">
                  Back to users
                </button>
                <button onClick={() => setForgotOpen(true)} className="block mx-auto mt-4 text-xs font-semibold text-amber-600 hover:text-amber-700">Forgot PIN?</button>
              </div>
            ) : (
              <>
                <div className="text-center mb-6">
                  <Avatar className="w-16 h-16 mx-auto mb-3">
                    <AvatarFallback className="bg-amber-100 text-amber-700 text-xl font-bold">
                      {getInitials(selectedUser.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="font-bold text-xl text-gray-900">{selectedUser.name}</div>
                  <div className="mt-2"><RoleBadge role={selectedUser.role as User['role']} /></div>
                </div>
                <div className="text-[13px] font-semibold text-gray-500 text-center mb-4 uppercase tracking-widest">Enter PIN</div>
                <div key={shakeKey} className={`flex justify-center gap-4 mb-1 ${shakeKey > 0 ? 'animate-shake' : ''}`}>
                  {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
                    <div key={i} className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${pin.length > i ? 'bg-amber-500 scale-110' : 'bg-gray-200'}`} />
                  ))}
                </div>
                <div className="h-7 flex items-center justify-center mb-3">
                  {error && <p className="text-xs text-red-500 text-center font-medium">{error}</p>}
                </div>
                <div className="grid grid-cols-3 gap-2.5 md:hidden">
                  {['1','2','3','4','5','6','7','8','9','','0','del'].map((k, i) =>
                    k === '' ? <div key={i} /> : (
                      <button key={i} onClick={() => handlePinKey(k)}
                        className={`py-4 text-xl font-semibold rounded-xl border transition-colors active:scale-95 ${k === 'del' ? 'bg-red-50 text-red-500 border-red-100 hover:bg-red-100' : 'bg-gray-50 text-gray-900 border-gray-100 hover:bg-gray-100'}`}>
                        {k === 'del' ? <Delete size={18} /> : k}
                      </button>
                    )
                  )}
                </div>
                <p className="hidden md:block text-[12px] text-gray-400 text-center mt-3">Type your PIN using the keyboard</p>
                <button onClick={() => setForgotOpen(true)} className="block mx-auto mt-3 text-xs font-semibold text-amber-600 hover:text-amber-700">Forgot PIN?</button>
              </>
            )}
          </div>
        </div>
        <p className="text-xs text-gray-300 mt-8">Standalone mode · No internet required</p>
        {forgotOpen && (
          <LocalForgotPinDialog
            userId={Number(selectedUser.id)}
            isAdmin={selectedUser.role === 'admin'}
            onClose={() => setForgotOpen(false)}
            onDone={() => { setForgotOpen(false); setPin(''); setError(''); setPinLocked(false); setLockMsg('') }}
          />
        )}
      </div>
    )
  }

  // User selection
  return (
    <div className={pageBase}>
      <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-lg sm:max-w-xl shadow-sm overflow-hidden">
        <div className="flex justify-center px-8 py-6 border-b border-gray-100">
          <PageLogo size="sm" />
        </div>
        <div className="p-8">
          <div className="flex items-center gap-2 mb-1">
            <HardDrive size={15} className="text-amber-500" />
            <h2 className="font-bold text-xl text-gray-900">Who's working today?</h2>
          </div>
          <p className="text-sm text-gray-400 mb-6">Select your profile to sign in</p>
          <div className="flex flex-col gap-2">
            {users.filter((u) => u.is_active).map((u) => (
              <button key={u.id} onClick={() => { setSelectedUser(u); setPin(''); setPinAttempts(0); setPinLocked(false); setError('') }}
                className="group flex items-center gap-4 p-4 border border-gray-200 rounded-xl bg-gray-50 text-left hover:border-amber-300 hover:bg-amber-50 transition-colors">
                <Avatar className="w-12 h-12 flex-shrink-0">
                  <AvatarFallback className="bg-gray-100 group-hover:bg-amber-100 text-gray-700 group-hover:text-amber-700 text-base font-bold transition-colors">
                    {getInitials(u.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-gray-900 text-[15px]">{u.name}</div>
                </div>
                <RoleBadge role={u.role as User['role']} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="text-xs text-gray-300 mt-8">Standalone mode · No internet required</p>
    </div>
  )
}

// ── Online login ───────────────────────────────────────────────────────────────

export function LoginPage() {
  return isLocalMode ? <LocalLoginPage /> : <OnlineLoginPage />
}

function OnlineLoginPage() {

  const deviceBranchId = useBranchStore((st) => st.deviceBranchId)
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [selectedBranch, setSelectedBranch] = useState<{ id: string | number; name: string } | null>(null)
  const [selectedUser, setSelectedUser] = useState<SelectableUser | null>(null)
  const [overrideMode, setOverrideMode] = useState(false)
  const [pin, setPin] = useState('')
  const [pinAttempts, setPinAttempts] = useState(0)
  const [pinLocked, setPinLocked] = useState(false)
  const [shakeKey, setShakeKey] = useState(0)
  const [lockMsg, setLockMsg] = useState('')
  const [forgotOpen, setForgotOpen] = useState(false)
  const [error, setError] = useState('')
  const [editingSlug, setEditingSlug] = useState(false)
  const [slugInput, setSlugInput] = useState('')

  const { login, orgSlug, setOrgSlug, lastLogin, setClockedIn } = useAuthStore()
  const navigate = useNavigate()

  const { data: apiUsers, isError: usersError, error: usersErr, isLoading: usersLoading, refetch: refetchUsers } = useOrgUsers(orgSlug)
  // Tell a wrong slug (server answered 404) from an unreachable server (no response).
  const usersStatus = (usersErr as { response?: { status?: number } } | null)?.response?.status
  const slugNotFound = usersStatus === 404
  const pinLogin = usePinLogin()
  const clockIn = useClockIn()

  // Offline fallback: cached roster + per-user PIN hashes (see offlineAuth store)
  const setRoster = useOfflineAuthStore((s) => s.setRoster)
  const rememberCred = useOfflineAuthStore((s) => s.rememberCred)
  const cachedRoster = useOfflineAuthStore((s) => (orgSlug ? s.roster[orgSlug] : undefined))

  // Cache the roster whenever we successfully fetch it online.
  useEffect(() => {
    if (apiUsers && orgSlug) {
      setRoster(orgSlug, apiUsers.map((u) => ({
        id: u.id, name: u.name, role: u.role,
        branch_id: u.branch_id ?? null, branch_name: u.branch_name ?? null,
        avatar: u.avatar ?? null, photo_url: u.photo_url ?? null,
      })))
    }
  }, [apiUsers, orgSlug, setRoster])

  // Use the live roster when online; fall back to the cached roster when offline.
  const rosterSource: CachedRosterUser[] = apiUsers
    ? apiUsers.map((u) => ({
        id: u.id, name: u.name, role: u.role,
        branch_id: u.branch_id ?? null, branch_name: u.branch_name ?? null,
        avatar: u.avatar ?? null, photo_url: u.photo_url ?? null,
      }))
    : (cachedRoster ?? [])

  const allUsers: SelectableUser[] = rosterSource.map((u) => ({
    id: u.id,
    name: u.name,
    role: u.role as User['role'],
    branch_id: u.branch_id,
    branch_name: u.branch_name,
    avatar: u.avatar ?? getInitials(u.name),
    _api: { ...u, branch_name: u.branch_name ?? undefined, avatar: u.avatar ?? undefined, photo_url: u.photo_url ?? undefined } as unknown as ApiUser,
  }))
  // True when we're showing the locally cached roster (offline) rather than live.
  const usingCachedRoster = !apiUsers && allUsers.length > 0

  const branches: { id: string | number; name: string }[] = [
    ...new Map(
      rosterSource
        .filter((u) => u.branch_id != null)
        .map((u) => [u.branch_id, { id: u.branch_id!, name: u.branch_name ?? `Branch ${u.branch_id}` }])
    ).values(),
  ]

  const isMultiBranch = branches.length > 1

  const visibleUsers = (() => {
    if (overrideMode) return allUsers.filter((u) => u.role === 'admin' || u.role === 'manager')
    const q = query.trim().toLowerCase()
    if (q) return allUsers.filter((u) => u.name.toLowerCase().includes(q))
    // Big team: show who signed in on this device lately, the rest behind "Show all staff"
    if (allUsers.length > LONG_LIST && !showAll) {
      // A till pinned to a branch lists that branch's staff plus anyone not tied to a branch (owners, head managers)
      if (deviceBranchId != null) {
        const here = allUsers.filter((u) => u.branch_id === deviceBranchId || u.branch_id == null || u.role === 'admin')
        if (here.length > 0) return here
      }
      const recent = allUsers
        .filter((u) => lastLogin[String(u.id)])
        .sort((a, b) => (lastLogin[String(b.id)] ?? '').localeCompare(lastLogin[String(a.id)] ?? ''))
        .slice(0, 6)
      if (recent.length > 0) return recent
    }
    return allUsers
  })()
  const hiddenCount = allUsers.length - visibleUsers.length
  const showSearch = !overrideMode && allUsers.length > LONG_LIST

  const handleSelectUser = (u: SelectableUser) => {
    setSelectedUser(u)
    setOverrideMode(false)
    setPin('')
    setPinAttempts(0)
    setPinLocked(false)
    setError('')
  }

  const handleBack = () => {
    if (selectedUser) {
      setSelectedUser(null)
      setPin('')
      setError('')
    } else if (overrideMode) {
      setOverrideMode(false)
      setSelectedUser(null)
    } else if (selectedBranch) {
      setSelectedBranch(null)
    }
  }

  const roleHome = (role: string) =>
    role === 'cashier' ? '/pos' : role === 'stock' ? '/inventory' : '/dashboard'

  const doSuccessLogin = (user: User, accessToken: string, refreshToken: string) => {
    login(user, accessToken, refreshToken)
    // First branch staff member to sign in here tells this till which branch it belongs to
    const bs = useBranchStore.getState()
    if (bs.deviceBranchId == null && user.role !== 'admin' && user.branch && Number(user.branch)) {
      bs.setDeviceBranchId(Number(user.branch))
    }
    clockIn.mutate(undefined, {
      onSuccess: (att) => setClockedIn(att.id, att.clock_in),
      onSettled: () => navigate(roleHome(user.role)),
    })
  }

  const registerFailedAttempt = (serverMsg?: string, status?: number) => {
    setTimeout(() => {
      setPin('')
      const attempts = pinAttempts + 1
      setPinAttempts(attempts)
      setShakeKey((k) => k + 1)
      if (status === 429) {
        // Server lockout (5 wrong PINs = 15 minutes)
        setLockMsg(serverMsg ?? 'Too many wrong PINs. Try again in 15 minutes.')
        setPinLocked(true)
        setError('')
      } else if (serverMsg && status === 401) {
        setError(serverMsg)
      } else if (attempts >= MAX_ATTEMPTS) {
        setPinLocked(true)
        setError('')
      } else {
        const rem = MAX_ATTEMPTS - attempts
        setError(`Incorrect PIN · ${rem} attempt${rem === 1 ? '' : 's'} remaining`)
      }
    }, 300)
  }

  // Verify the PIN against the locally cached hash and start an offline session.
  const tryOfflineLogin = async (enteredPin: string): Promise<boolean> => {
    if (!selectedUser) return false
    const cred = useOfflineAuthStore.getState().creds[orgSlug]?.[Number(selectedUser.id)]
    if (!cred) {
      setTimeout(() => { setPin(''); setShakeKey((k) => k + 1); setError('First login for this user needs internet') }, 300)
      return true // handled (don't also count as wrong PIN)
    }
    const entered = await hashPin(enteredPin)
    if (entered === cred.pinHash) {
      const u = selectedUser
      const user: User = {
        id: String(u.id), name: u.name, role: u.role as User['role'],
        branch: String(u.branch_id ?? ''), branch_name: u.branch_name ?? undefined,
        avatar: u.avatar ?? getInitials(u.name), photo_url: u._api?.photo_url ?? undefined, pin: '',
      }
      setTimeout(() => doSuccessLogin(user, cred.accessToken, cred.refreshToken), 200)
    } else {
      registerFailedAttempt()
    }
    return true
  }

  const handlePinKey = (k: string) => {
    if (pinLocked || !selectedUser) return
    if (k === 'del') { setPin((p) => p.slice(0, -1)); setError(''); return }
    if (pin.length >= 4) return
    const next = pin + k
    setPin(next)
    if (next.length < 4) return

    // Offline (or roster came from cache): verify locally without hitting the API.
    if (!navigator.onLine || usersError) { void tryOfflineLogin(next); return }

    pinLogin.mutate(
      { org_slug: orgSlug, user_id: Number(selectedUser.id), pin: next },
      {
        onSuccess: async (data) => {
          // Cache the hash + tokens so this user can log in offline next time.
          try {
            const ph = await hashPin(next)
            rememberCred(orgSlug, data.user.id, ph, data.access_token, data.refresh_token)
          } catch { /* hashing unsupported — skip offline caching */ }
          const user: User = {
            id: String(data.user.id),
            name: data.user.name,
            role: data.user.role as User['role'],
            branch: String(data.user.branch_id ?? ''),
            branch_name: data.user.branch_name ?? undefined,
            avatar: data.user.avatar ?? getInitials(data.user.name),
            photo_url: data.user.photo_url ?? undefined,
            pin: '',
          }
          setTimeout(() => doSuccessLogin(user, data.access_token, data.refresh_token), 200)
        },
        onError: (err) => {
          // No HTTP response → network/offline, not a wrong PIN: fall back to local verify.
          const noResponse = !(err as { response?: unknown })?.response
          if (noResponse) { void tryOfflineLogin(next); return }
          const r = (err as { response?: { status?: number; data?: { detail?: unknown } } }).response
          const detail = typeof r?.data?.detail === 'string' ? r.data.detail : undefined
          registerFailedAttempt(detail, r?.status)
        },
      }
    )
  }

  useEffect(() => {
    if (!selectedUser || pinLocked) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') handlePinKey(e.key)
      else if (e.key === 'Backspace') handlePinKey('del')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUser, pinLocked, pin, pinAttempts, pinLogin.isPending])

  const SlugSwitcher = () =>
    editingSlug ? (
      <form
        className="flex gap-2 mb-6"
        onSubmit={(e) => {
          e.preventDefault()
          const s = slugInput.trim()
          if (s) { setOrgSlug(s); setSelectedBranch(null); setSelectedUser(null) }
          setEditingSlug(false)
          setSlugInput('')
        }}
      >
        <input
          autoFocus
          className="flex-1 text-sm border border-gray-300 rounded-lg px-3 py-2 outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/20"
          placeholder="your-business-slug"
          value={slugInput}
          onChange={(e) => setSlugInput(e.target.value)}
        />
        <button type="submit" className="text-sm font-semibold px-4 py-2 bg-amber-500 text-white rounded-lg hover:bg-amber-600 transition-colors">Go</button>
        <button type="button" onClick={() => setEditingSlug(false)} className="text-sm px-4 py-2 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors">Cancel</button>
      </form>
    ) : (
      <button
        onClick={() => { setEditingSlug(true); setSlugInput(orgSlug) }}
        className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-gray-700 mb-6 transition-colors"
      >
        <Building2 size={13} />
        <span className="font-medium text-gray-600">{orgSlug}</span>
        <span>· Switch</span>
      </button>
    )

  const pageBase = 'min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6'

  // ── No slug yet ────────────────────────────────────────────────────────
  if (!orgSlug || editingSlug) {
    return (
      <div className={pageBase}>
        <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-sm shadow-sm overflow-hidden">
          <div className="flex justify-center px-8 py-7 border-b border-gray-100">
            <PageLogo size="md" />
          </div>
          <div className="p-8">
            <h2 className="font-bold text-lg text-gray-900 mb-1">Welcome</h2>
            <p className="text-sm text-gray-400 mb-5">Enter your business slug to get started</p>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const s = slugInput.trim()
                if (s) { setOrgSlug(s); setEditingSlug(false); setSlugInput('') }
              }}
            >
              <input
                autoFocus
                className="w-full text-sm border border-gray-200 rounded-lg px-3.5 py-3 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 mb-3 transition-colors"
                placeholder="your-business-slug"
                value={slugInput}
                onChange={(e) => setSlugInput(e.target.value)}
              />
              <button
                type="submit"
                className="w-full text-sm font-semibold px-4 py-3 bg-amber-500 text-white rounded-lg hover:bg-amber-600 active:bg-amber-700 transition-colors"
              >
                Continue
              </button>
            </form>
            {!isLocalMode && (
              <p className="text-sm text-gray-400 text-center mt-5">
                New here?{' '}
                <Link to="/signup" className="font-semibold text-amber-600 hover:text-amber-700">Start a free trial</Link>
              </p>
            )}
          </div>
        </div>

        <p className="text-xs text-gray-300 mt-8">Fazilabs Business Solutions</p>
      </div>
    )
  }

  // ── PIN screen ─────────────────────────────────────────────────────────
  if (selectedUser) {
    return (
      <div className={pageBase}>
        <div className="bg-white border border-gray-200 rounded-2xl w-full sm:max-w-sm shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
            <button
              onClick={handleBack}
              className="flex items-center gap-1 text-sm text-gray-400 hover:text-gray-700 transition-colors"
            >
              <ChevronLeft size={15} /> Back
            </button>
            <PageLogo size="sm" />
            <div className="w-14" />
          </div>

          <div className="px-8 py-7">
          {pinLocked ? (
            <div className="text-center py-4">
              <div className="w-14 h-14 mx-auto mb-4 bg-red-50 rounded-full flex items-center justify-center">
                <Lock size={24} className="text-red-500" />
              </div>
              <div className="font-bold text-lg text-gray-900 mb-2">Account Locked</div>
              <div className="text-sm text-gray-500 mb-7">
                {lockMsg || 'Too many failed attempts. Ask an admin to assist.'}
              </div>
              <button
                onClick={() => {
                  setPinAttempts(0)
                  setPinLocked(false)
                  setLockMsg('')
                  setSelectedUser(null)
                  setOverrideMode(true)
                }}
                className="w-full py-3 px-4 bg-amber-500 text-white text-sm font-semibold rounded-xl hover:bg-amber-600 transition-colors"
              >
                Admin Override
              </button>
            </div>
          ) : (
            <>
              <div className="text-center mb-6">
                <Avatar className="w-16 h-16 mx-auto mb-3">
                  <AvatarFallback className="bg-amber-100 text-amber-700 text-xl font-bold">
                    {selectedUser.avatar}
                  </AvatarFallback>
                </Avatar>
                <div className="font-bold text-xl text-gray-900">{selectedUser.name}</div>
                <div className="mt-2"><RoleBadge role={selectedUser.role} /></div>
              </div>

              <div className="text-[13px] font-semibold text-gray-500 text-center mb-4 uppercase tracking-widest">Enter PIN</div>

              <div key={shakeKey} className={`flex justify-center gap-4 mb-1 ${shakeKey > 0 ? 'animate-shake' : ''}`}>
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${pin.length > i ? 'bg-amber-500 scale-110' : 'bg-gray-200'}`}
                  />
                ))}
              </div>

              <div className="h-7 flex items-center justify-center mb-3">
                {error && <p className="text-xs text-red-500 text-center font-medium">{error}</p>}
              </div>

              <div className="grid grid-cols-3 gap-2.5 md:hidden">
                {['1','2','3','4','5','6','7','8','9','','0','del'].map((k, i) =>
                  k === '' ? <div key={i} /> : (
                    <button
                      key={i}
                      onClick={() => handlePinKey(k)}
                      disabled={pinLogin.isPending}
                      className={`py-4 text-xl font-semibold rounded-xl border transition-colors disabled:opacity-50 active:scale-95 ${
                        k === 'del'
                          ? 'bg-red-50 text-red-500 border-red-100 hover:bg-red-100'
                          : 'bg-gray-50 text-gray-900 border-gray-100 hover:bg-gray-100'
                      }`}
                    >
                      {k === 'del' ? <Delete size={18} /> : k}
                    </button>
                  )
                )}
              </div>

              <p className="hidden md:block text-[12px] text-gray-400 text-center mt-3">
                Type your PIN using the keyboard
              </p>

              <button
                onClick={() => setForgotOpen(true)}
                className="block mx-auto mt-3 text-xs font-semibold text-amber-600 hover:text-amber-700"
              >
                Forgot PIN?
              </button>

              {pinAttempts > 0 && (
                <div className="text-center text-[11px] text-gray-400 mt-3">
                  Attempt {pinAttempts} of {MAX_ATTEMPTS}
                </div>
              )}
            </>
          )}
          </div>
        </div>

        <p className="text-xs text-gray-300 mt-8">Fazilabs Business Solutions</p>
        {forgotOpen && (
          <ForgotPinDialog
            orgSlug={orgSlug}
            userId={Number(selectedUser.id)}
            isAdmin={selectedUser.role === 'admin'}
            onClose={() => setForgotOpen(false)}
            onDone={() => { setForgotOpen(false); setPin(''); setError(''); setPinAttempts(0); setPinLocked(false); setLockMsg('') }}
          />
        )}
      </div>
    )
  }

  // ── Branch or User selection ───────────────────────────────────────────

  const showBranchScreen = false

  return (
    <div className={pageBase}>
      <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-lg sm:max-w-xl shadow-sm overflow-hidden">
        <div className="flex justify-center px-8 py-6 border-b border-gray-100">
          <PageLogo size="sm" />
        </div>
        <div className="p-8">
        {(selectedBranch || overrideMode) && (
          <button onClick={handleBack} className="flex items-center gap-1 text-sm text-gray-400 hover:text-gray-700 mb-5 transition-colors">
            <ChevronLeft size={15} />
            {overrideMode ? 'Cancel' : selectedBranch?.name}
          </button>
        )}

        {!selectedBranch && !overrideMode && <SlugSwitcher />}

        {usersLoading && allUsers.length === 0 && (
          <div className="flex flex-col items-center py-12 text-gray-400">
            <Loader2 size={26} className="animate-spin mb-3 text-amber-500" />
            <span className="text-sm">Connecting to {orgSlug}…</span>
          </div>
        )}

        {!usersLoading && usersError && allUsers.length === 0 && (
          <div className="flex flex-col items-center py-8 text-center">
            <div className="w-12 h-12 bg-red-50 rounded-full flex items-center justify-center mb-3">
              <AlertCircle size={22} className="text-red-500" />
            </div>
            <div className="font-semibold text-gray-900 mb-1">
              {slugNotFound ? `No business named "${orgSlug}"` : `Can't reach "${orgSlug}"`}
            </div>
            <div className="text-sm text-gray-500 mb-5">
              {slugNotFound
                ? 'Check the spelling of the business slug, or ask your admin for the right one. The business may also be switched off.'
                : usersStatus
                  ? `The server answered with an error (${usersStatus}). Try again in a moment.`
                  : 'No internet and no saved sign-in for this business yet. Connect once to enable offline login.'}
            </div>
            {!slugNotFound && (
              <button
                onClick={() => { void refetchUsers() }}
                className="text-sm font-semibold px-5 py-2.5 mb-2 border border-gray-200 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Try again
              </button>
            )}
            <button
              onClick={() => { setEditingSlug(true); setSlugInput(orgSlug) }}
              className="text-sm font-semibold px-5 py-2.5 bg-amber-500 text-white rounded-lg hover:bg-amber-600 transition-colors"
            >
              Change Slug
            </button>
          </div>
        )}

        {usingCachedRoster && (
          <div className="mb-4 flex items-center gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <HardDrive size={13} />
            <span>Offline — showing saved staff. Only those who've signed in here before can log in.</span>
          </div>
        )}

        {allUsers.length > 0 && (
          showBranchScreen ? (
            <>
              <h2 className="font-bold text-xl text-gray-900 mb-1">Select your branch</h2>
              <p className="text-sm text-gray-400 mb-6">Choose the location you're working at today</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {branches.map((b) => (
                  <button
                    key={b.id}
                    onClick={() => setSelectedBranch(b)}
                    className="group flex flex-col items-center gap-3 p-5 border border-gray-200 rounded-xl bg-gray-50 hover:border-amber-300 hover:bg-amber-50 transition-colors text-center"
                  >
                    <div className="w-11 h-11 bg-gray-100 group-hover:bg-amber-100 rounded-xl flex items-center justify-center transition-colors">
                      <Building2 size={18} className="text-gray-500 group-hover:text-amber-600 transition-colors" />
                    </div>
                    <span className="text-sm font-semibold text-gray-900 leading-snug">{b.name}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <h2 className="font-bold text-xl text-gray-900 mb-1">
                {overrideMode ? 'Admin Override' : "Who's working today?"}
              </h2>
              <p className="text-sm text-gray-400 mb-6">
                {overrideMode
                  ? 'Select an admin or manager to continue'
                  : 'Select your profile to sign in'}
              </p>

              {showSearch && (
                <div className="relative mb-3">
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search staff by name"
                    className="w-full h-11 pl-4 pr-10 rounded-xl border border-gray-200 bg-white text-sm focus:outline-none focus:border-amber-400"
                  />
                  <ClearButton show={!!query} onClear={() => setQuery('')} />
                </div>
              )}
              <div className="flex flex-col gap-2">
                {visibleUsers.map((u) => {
                  const lastSeen = formatLastLogin(lastLogin[String(u.id)])
                  return (
                    <button
                      key={u.id}
                      onClick={() => handleSelectUser(u)}
                      className="group flex items-center gap-4 p-4 border border-gray-200 rounded-xl bg-gray-50 text-left hover:border-amber-300 hover:bg-amber-50 transition-colors"
                    >
                      <Avatar className="w-12 h-12 flex-shrink-0">
                        <AvatarFallback className="bg-gray-100 group-hover:bg-amber-100 text-gray-700 group-hover:text-amber-700 text-base font-bold transition-colors">
                          {u.avatar}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-gray-900 text-[15px]">{u.name}</div>
                        {isMultiBranch && (
                          <div className="text-xs text-gray-500 mt-0.5">{u.branch_name ?? 'All branches'}</div>
                        )}
                        {lastSeen && (
                          <div className="text-xs text-gray-400 mt-0.5">{lastSeen}</div>
                        )}
                      </div>
                      <RoleBadge role={u.role} />
                    </button>
                  )
                })}
                {query.trim() && visibleUsers.length === 0 && (
                  <p className="text-sm text-gray-400 text-center py-6">No one by that name</p>
                )}
              </div>
              {hiddenCount > 0 && !query.trim() && (
                <button
                  onClick={() => setShowAll(true)}
                  className="mt-3 w-full text-sm font-semibold text-amber-600 hover:text-amber-700 py-2"
                >
                  Show all staff ({allUsers.length})
                </button>
              )}
            </>
          )
        )}
        </div>
      </div>

      <p className="text-xs text-gray-300 mt-8">Fazilabs Business Solutions</p>
    </div>
  )
}
