import { ClearButton } from '@/components/shared/ClearButton'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router'
import {
  LayoutDashboard, Monitor, Package, Receipt, Building2, Settings,
  ChevronLeft, ChevronRight, LogOut, BarChart3, UserCheck, Menu, X, Clock, UserCircle, Search, Plus,
} from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Toaster } from '@/components/ui/Toaster'
import { PrintPreviewModal } from '@/components/shared/PrintPreviewModal'
import { UpdateBanner } from '@/components/shared/UpdateBanner'
import { RoleBadge } from '@/components/shared/RoleBadge'
import { NotificationBell } from '@/components/shared/NotificationBell'
import { OutboxStatus } from '@/components/shared/OutboxStatus'
import { useAuthStore } from '@/stores/auth'
import { useSettingsStore } from '@/stores/settings'
import { useCan } from '@/lib/can'
import { isLocalMode } from '@/lib/local-mode'
import { useThemeStore } from '@/stores/theme'
import { useBranchStore, useSeesAllBranches } from '@/stores/branch'
import { usePlanStore } from '@/stores/plan'
import { useBranches, useDashboard, useOrgInfo, useClockOut, useSetOpeningFloat } from '@/lib/queries'
import { useQueryClient } from '@tanstack/react-query'
import { useFeatureFlags } from '@/hooks/useFeature'
import { useInactivityLogout } from '@/hooks/useInactivityLogout'
import { useOfflineSync } from '@/hooks/useOfflineSync'
import { isTauri } from '@/hooks/useTauri'
import { autoBackupIfDue } from '@/lib/backup'
import { useOfflineStore } from '@/stores/offline'
import { TitleBar } from '@/components/layout/TitleBar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TillCashDialog } from '@/components/shared/TillCashDialog'
import type { Role } from '@/types'
import { cn } from '@/lib/utils'

interface NavItem {
  id: string
  label: string
  icon: React.ElementType
  path: string
  roles: Role[]
}

// Kept to the handful of pages used daily. Expenditures, Suppliers, Purchase
// Orders, Stock Transfers, eTIMS, Loyalty, Attendance, and Branches moved to
// tabs under Inventory/Settings (see InventoryPage.tsx / SettingsPage.tsx) —
// they're occasional-use, not separate destinations someone navigates to all day.
const NAV: NavItem[] = [
  { id: 'dashboard',  label: 'Dashboard',  icon: LayoutDashboard, path: '/dashboard',  roles: ['admin', 'manager'] },
  { id: 'pos',        label: 'POS',        icon: Monitor,         path: '/pos',        roles: ['admin', 'manager', 'cashier'] },
  { id: 'inventory',  label: 'Inventory',  icon: Package,         path: '/inventory',  roles: ['admin', 'manager', 'stock'] },
  { id: 'sales',      label: 'Sales',      icon: Receipt,         path: '/sales',      roles: ['admin', 'manager', 'cashier'] },
  { id: 'customers',  label: 'Customers',  icon: UserCheck,       path: '/customers',  roles: ['admin', 'manager', 'cashier'] },
  { id: 'reports',    label: 'Reports',    icon: BarChart3,       path: '/reports',    roles: ['admin', 'manager', 'stock'] },
  { id: 'settings',   label: 'Settings',   icon: Settings,        path: '/settings',   roles: ['admin', 'manager', 'cashier', 'stock'] },
]

function fmtTime(iso: string | null): string | null {
  if (!iso) return null
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

export function AppShell() {
  const { user, logout, attendanceId, clockInTime, setClockOut } = useAuthStore()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const location = useLocation()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [topSearch, setTopSearch] = useState('')
  const profileCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const profileRef = useRef<HTMLDivElement>(null)

  const openProfile = () => {
    if (profileCloseTimer.current) clearTimeout(profileCloseTimer.current)
    setProfileOpen(true)
  }
  const closeProfile = () => {
    profileCloseTimer.current = setTimeout(() => setProfileOpen(false), 150)
  }
  const toggleProfile = () => {
    if (profileCloseTimer.current) clearTimeout(profileCloseTimer.current)
    setProfileOpen((v) => !v)
  }

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false)
      }
    }
    if (profileOpen) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [profileOpen])

  const { data: liveBranches = [] } = useBranches()
  const seesAll = useSeesAllBranches()
  const activeBranchId = useBranchStore((s) => s.branchId)
  const setActiveBranchId = useBranchStore((s) => s.setBranchId)
  const switchableBranches = liveBranches.filter((b) => b.is_active !== false)
  const { data: dashData } = useDashboard()
  const { data: orgInfo } = useOrgInfo()
  const can = useCan()
  const seedFromOrg = useSettingsStore((s) => s.seedFromOrg)
  const syncProfile = useSettingsStore((s) => s.syncProfile)
  const shopName = useSettingsStore((s) => s.settings.businessName)
  const dark = useThemeStore((s) => s.chrome === 'dark')
  const featureFlags = useFeatureFlags()
  const clockOutMutation = useClockOut()
  const setOpeningFloat = useSetOpeningFloat()
  const [closingTill, setClosingTill] = useState(false)
  const [signOutAsk, setSignOutAsk] = useState(false)
  const signingOutAfter = useRef(false)
  // Ask for the starting cash once per shift (cashiers and managers; owners often just look in)
  const [floatAsked, setFloatAsked] = useState(false)

  useInactivityLogout(15 * 60 * 1000)
  useEffect(() => { if (isTauri) autoBackupIfDue() }, [])
  useOfflineSync()
  const { isOnline, syncStatus, syncNow, isSyncing } = useOfflineStore()

  useEffect(() => {
    if (orgInfo) {
      seedFromOrg(orgInfo)
      if (!isLocalMode) syncProfile(orgInfo)
      // Persist plan limits so they stay enforceable offline.
      usePlanStore.getState().setFromOrg(orgInfo)
    }
  }, [orgInfo, seedFromOrg, syncProfile])

  if (!user) return null

  const isAdmin = user.role === 'admin'
  const canSell = ['admin', 'manager', 'cashier'].includes(user.role)
  const isMultiBranch = liveBranches.length > 1
  const userBranchId = user.branch ? Number(user.branch) : null

  const branchName = (isAdmin || !isMultiBranch)
    ? null
    : (liveBranches.find((b) => b.id === userBranchId)?.name ?? user.branch_name ?? null)

  // Always show a branch line in the profile card (admins span every branch).
  const profileBranch =
    liveBranches.find((b) => b.id === userBranchId)?.name ??
    user.branch_name ??
    (isMultiBranch ? (isAdmin ? 'All branches' : null) : (liveBranches[0]?.name ?? null))

  const allowedNav = NAV.filter((n) => {
    if (!n.roles.includes(user.role)) return false
    // The owner can switch these off per role (Settings > Permissions).
    if (user.role === 'manager' && (n.id === 'dashboard' || n.id === 'reports') && !can('view_reports')) return false
    if (n.id === 'pos' && !can('process_sales')) return false
    if (n.id === 'customers' && featureFlags.credit_system === false) return false
    if (n.id === 'reports' && featureFlags.advanced_reports === false) return false
    return true
  })

  const lowStockCount = dashData?.low_stock_count ?? 0
  const clockDisplay = fmtTime(clockInTime)
  const isClockedIn = attendanceId != null && clockInTime != null

  const doLogout = () => {
    logout()
    queryClient.clear()
    navigate('/login')
  }
  // Signing out while clocked in asks what to do with the shift first
  const handleLogout = () => {
    if (isClockedIn) setSignOutAsk(true)
    else doLogout()
  }

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const q = topSearch.trim()
    if (!q) return
    navigate(`/inventory?q=${encodeURIComponent(q)}`)
  }

  const floatKey = attendanceId ? `till-float-asked-${attendanceId}` : null
  const askFloat =
    !!attendanceId && !!user && user.role !== 'admin' && !floatAsked &&
    !!floatKey && !sessionStorage.getItem(floatKey)
  const markFloatAsked = () => {
    if (floatKey) sessionStorage.setItem(floatKey, '1')
    setFloatAsked(true)
  }

  // Clock Out opens the cash count first; it can be skipped
  const handleClockOut = () => {
    if (!attendanceId) return
    if (user?.role === 'admin') return finishClockOut()
    setSignOutAsk(false)
    setClosingTill(true)
  }

  const finishClockOut = (closingCash?: number) => {
    if (!attendanceId) return
    clockOutMutation.mutate(
      { attendance_id: attendanceId, closing_cash: closingCash },
      {
        onSettled: () => {
          setClosingTill(false)
          setClockOut()
          if (signingOutAfter.current) doLogout()
        },
      }
    )
  }

  return (
    // Use 100vh (h-screen). Dynamic viewport units need Chromium >=108 and break on old WebView2.
    <div className="flex flex-col h-screen overflow-hidden bg-white">
      {/* Native title bar — only in Tauri desktop */}
      {isTauri && <TitleBar />}

      {/* Offline / pending-sync banner — Tauri only */}
      {isTauri && (!isOnline || (syncStatus?.pending_count ?? 0) > 0) && (
        <div className={cn(
          'flex items-center justify-between px-4 py-1.5 text-xs font-semibold shrink-0',
          !isOnline ? 'bg-amber-500 text-white' : 'bg-blue-50 text-blue-700 border-b border-blue-100'
        )}>
          <span>
            {!isOnline
              ? syncStatus?.products_last_sync
                ? `Offline — last synced ${new Date(syncStatus.products_last_sync).toLocaleTimeString()}`
                : 'Offline — no local data yet, connect to sync'
              : `${syncStatus!.pending_count} order${syncStatus!.pending_count === 1 ? '' : 's'} pending sync`}
          </span>
          {isOnline && (
            <button
              onClick={() => syncNow()}
              disabled={isSyncing}
              className="underline underline-offset-2 disabled:opacity-50"
            >
              {isSyncing ? 'Syncing…' : 'Sync now'}
            </button>
          )}
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          dark ? 'bg-[#12151C] text-gray-300' : 'bg-white text-gray-600 border-r border-gray-200',
          'flex flex-col flex-shrink-0 transition-all duration-200 overflow-hidden',
          'fixed inset-y-0 left-0 z-50 md:relative md:z-auto md:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
          collapsed ? 'w-72 md:w-[76px]' : 'w-72'
        )}
      >
        {/* Brand + shop */}
        <div className={cn('px-4 pt-5 pb-4 flex items-center gap-3 overflow-hidden', collapsed && 'md:justify-center md:px-0')}>
          <img src="/assets/fazistore-icon.svg" alt="Fazistore POS" className="w-11 h-11 flex-shrink-0 rounded-xl ring-1 ring-white/10" />
          {!collapsed && (
            <div className="flex-1 min-w-0">
              <div className="text-[20px] font-extrabold tracking-tight leading-none">
                <span className={dark ? 'text-white' : 'text-gray-900'}>fazi</span><span className="text-amber-400">store</span>
              </div>
              <div
                className={cn('text-[13px] font-medium mt-1.5 truncate', dark ? 'text-gray-400' : 'text-gray-500')}
                title={shopName || undefined}
              >
                {shopName || 'Point of Sale & Inventory'}
              </div>
            </div>
          )}
          <button
            onClick={() => setMobileOpen(false)}
            className="md:hidden ml-auto text-gray-400 hover:text-white p-1 flex-shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-3 overflow-y-auto space-y-1">
          {allowedNav.map((item) => {
            const Icon = item.icon
            const showBadge = item.id === 'inventory' && lowStockCount > 0
            return (
              <NavLink
                key={item.id}
                to={item.path}
                onClick={() => setMobileOpen(false)}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    'relative w-full flex items-center gap-3.5 px-4 h-12 rounded-xl text-[15px] font-semibold transition-colors',
                    collapsed ? 'md:justify-center md:px-0' : '',
                    isActive
                      ? (dark ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-50 text-amber-700')
                      : (dark ? 'text-gray-400 hover:bg-white/5 hover:text-white' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900')
                  )
                }
              >
                {({ isActive }: { isActive: boolean }) => (
                  <>
                    {isActive && (
                      <span className="absolute -left-3 top-1/2 -translate-y-1/2 h-6 w-1 rounded-r-full bg-amber-400" />
                    )}
                    <Icon size={22} className={cn('flex-shrink-0', isActive ? (dark ? 'text-amber-400' : 'text-amber-600') : 'text-gray-500')} />
                    {!collapsed && <span className="flex-1 whitespace-nowrap">{item.label}</span>}
                    {showBadge && !collapsed && (
                      <span className="bg-amber-500 text-[#12151C] text-[10px] font-bold px-1.5 py-px rounded-full">
                        {lowStockCount}
                      </span>
                    )}
                    {showBadge && collapsed && (
                      <span className="absolute top-2 right-3 w-2 h-2 bg-amber-400 rounded-full" />
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* Shift + account */}
        <div className={cn('px-3 pt-3 pb-4 border-t space-y-2', dark ? 'border-white/5' : 'border-gray-200')}>
          {/* Shift status */}
          {!collapsed && isClockedIn && clockDisplay && (
            <div className={cn('flex items-center justify-between rounded-xl px-3 py-2', dark ? 'bg-white/5' : 'bg-gray-100')}>
              <div className={cn('flex items-center gap-2 text-[12px] whitespace-nowrap', dark ? 'text-gray-300' : 'text-gray-700')}>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0" />
                On shift · {clockDisplay}
              </div>
              <button
                onClick={handleClockOut}
                disabled={clockOutMutation.isPending}
                className={cn('text-[11px] font-semibold disabled:opacity-50 flex items-center gap-1 whitespace-nowrap', dark ? 'text-amber-300 hover:text-amber-200' : 'text-amber-700 hover:text-amber-600')}
              >
                <Clock size={10} />
                Clock out
              </button>
            </div>
          )}

          {/* User row */}
          <div className={cn('flex items-center gap-2.5', collapsed && 'md:flex-col')}>
            <Avatar className="w-9 h-9 flex-shrink-0">
              {user.photo_url && <AvatarImage src={user.photo_url} alt={user.name} />}
              <AvatarFallback className="bg-amber-500/20 text-amber-300 text-sm font-bold">
                {user.avatar}
              </AvatarFallback>
            </Avatar>
            {!collapsed && (
              <div className="overflow-hidden flex-1 min-w-0">
                <div className={cn('text-[14px] font-semibold truncate', dark ? 'text-white' : 'text-gray-900')}>{user.name}</div>
                <div className="text-[12px] text-gray-500 truncate capitalize">{branchName ?? user.role}</div>
              </div>
            )}
            <button
              onClick={handleLogout}
              title="Sign out"
              className={cn('w-8 h-8 flex items-center justify-center rounded-lg text-gray-500 transition-colors flex-shrink-0', dark ? 'hover:bg-white/5 hover:text-white' : 'hover:bg-gray-100 hover:text-gray-900')}
            >
              <LogOut size={15} />
            </button>
            <button
              onClick={() => setCollapsed((v) => !v)}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={cn('hidden md:flex w-8 h-8 items-center justify-center rounded-lg text-gray-500 transition-colors flex-shrink-0', dark ? 'hover:bg-white/5 hover:text-white' : 'hover:bg-gray-100 hover:text-gray-900')}
            >
              {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 bg-gray-50">
        {/* Topbar */}
        <header className={'h-14 border-b flex items-center px-4 sm:px-5 gap-3 flex-shrink-0 bg-white border-gray-200'}>
          <button
            onClick={() => setMobileOpen(true)}
            className="md:hidden p-1.5 rounded-md text-gray-600 hover:bg-gray-100"
          >
            <Menu size={17} />
          </button>

          {/* Branch switcher — admins / head managers only */}
          {seesAll && switchableBranches.length > 1 && (
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <Building2 size={15} className="text-gray-400" />
              <select
                value={activeBranchId ?? ''}
                onChange={(e) => {
                  setActiveBranchId(e.target.value ? Number(e.target.value) : null)
                  queryClient.invalidateQueries()
                }}
                className="h-8 max-w-[11rem] rounded-md border border-gray-200 bg-white px-2 text-sm font-medium text-gray-800 focus:outline-none focus:border-amber-400"
                aria-label="Branch"
              >
                <option value="">All branches</option>
                {switchableBranches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          )}

          <OutboxStatus />

          {/* Global product search */}
          <form onSubmit={submitSearch} className={cn('hidden md:flex items-center relative flex-1 max-w-sm', location.pathname.startsWith('/pos') && '!hidden')}>
            <Search size={15} className="absolute left-3 text-gray-400 pointer-events-none" />
            <input
              value={topSearch}
              onChange={(e) => setTopSearch(e.target.value)}
              placeholder="Search products…"
              className="w-full h-9 pl-9 pr-8 rounded-lg text-[13px] placeholder:text-gray-500 outline-none focus:ring-2 focus:ring-amber-500/40 transition-all bg-gray-100 text-gray-900 focus:bg-white"
            />
            <ClearButton show={!!topSearch} onClear={() => setTopSearch('')} />
          </form>

          <div className="flex-1" />

          {/* New Sale — primary action, always within reach */}
          {canSell && (
            <button
              onClick={() => navigate('/pos')}
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[13px] font-semibold transition-colors"
            >
              <Plus size={15} />
              New Sale
            </button>
          )}

          {isClockedIn && clockDisplay && (
            <div className="hidden sm:flex items-center gap-1.5 text-[12px] text-gray-500">
              <div className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span>In since {clockDisplay}</span>
            </div>
          )}
          {branchName && (
            <div className="hidden sm:flex items-center gap-1.5 text-[12px] text-gray-500">
              <Building2 size={13} />
              <span>{branchName}</span>
            </div>
          )}
          <NotificationBell />
          <div className="w-px h-5 bg-gray-200" />
          <div
            ref={profileRef}
            className="relative"
            onMouseEnter={openProfile}
            onMouseLeave={closeProfile}
          >
            <div
              className="flex items-center gap-2 cursor-pointer select-none"
              onClick={toggleProfile}
            >
              <Avatar className="w-8 h-8">
                {user.photo_url && <AvatarImage src={user.photo_url} alt={user.name} />}
                <AvatarFallback className="bg-amber-100 text-amber-700 text-xs font-bold">
                  {user.avatar}
                </AvatarFallback>
              </Avatar>
              <span className="hidden sm:inline text-[14px] font-semibold text-gray-900">{user.name.split(' ')[0]}</span>
              <RoleBadge role={user.role} />
            </div>

            {profileOpen && (
              <div
                className="absolute right-0 top-[calc(100%+6px)] w-64 bg-white border border-gray-200 rounded-xl shadow-lg z-50 overflow-hidden"
                onMouseEnter={openProfile}
                onMouseLeave={closeProfile}
              >
                {/* Header */}
                <div className="px-4 py-4 border-b border-gray-100">
                  <div className="flex items-center gap-3">
                    <Avatar className="w-11 h-11 flex-shrink-0">
                      {user.photo_url && <AvatarImage src={user.photo_url} alt={user.name} />}
                      <AvatarFallback className="bg-amber-100 text-amber-700 text-base font-bold">
                        {user.avatar}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-gray-900 truncate">{user.name}</div>
                      <div className="mt-1"><RoleBadge role={user.role} /></div>
                    </div>
                  </div>
                </div>

                {/* Info */}
                {(profileBranch || isClockedIn) && (
                  <div className="px-4 py-3 space-y-2.5 border-b border-gray-100">
                    {profileBranch && (
                      <div className="flex items-center gap-2 text-xs text-gray-500">
                        <Building2 size={12} className="text-gray-400 flex-shrink-0" />
                        <span>{profileBranch}</span>
                      </div>
                    )}
                    {isClockedIn && clockDisplay && (
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-xs text-gray-500">
                          <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                          <span>In since {clockDisplay}</span>
                        </div>
                        <button
                          onClick={handleClockOut}
                          disabled={clockOutMutation.isPending}
                          className="text-[11px] text-gray-400 hover:text-amber-600 transition-colors disabled:opacity-50 flex items-center gap-1"
                        >
                          <Clock size={10} />
                          <span>Clock out</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Actions */}
                <div className="px-3 py-2 space-y-0.5">
                  <button
                    onClick={() => { setProfileOpen(false); navigate('/profile') }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[13px] text-gray-600 hover:bg-gray-50 hover:text-gray-900 transition-colors"
                  >
                    <UserCircle size={14} className="text-gray-400" />
                    My Profile
                  </button>
                  <button
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[13px] text-gray-600 hover:bg-gray-50 hover:text-gray-900 transition-colors"
                  >
                    <LogOut size={14} className="text-gray-400" />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-hidden flex flex-col">
          <div key={location.pathname} className="flex-1 flex flex-col overflow-hidden animate-page-in">
            <Outlet />
          </div>
        </main>
      </div>
      <Toaster />
      {askFloat && !closingTill && (
        <TillCashDialog
          mode="open"
          isPending={setOpeningFloat.isPending}
          onSkip={markFloatAsked}
          onConfirm={(amount) =>
            setOpeningFloat.mutate({ opening_float: amount }, { onSettled: markFloatAsked })
          }
        />
      )}
      {signOutAsk && (
        <Dialog open onOpenChange={(v) => !v && setSignOutAsk(false)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Clock out before signing out?</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-gray-500">
              Your shift is still open. Clock out to count the drawer and end your shift, or just sign out and keep it running.
            </p>
            <div className="flex flex-col gap-2">
              <Button
                disabled={clockOutMutation.isPending}
                onClick={() => { signingOutAfter.current = true; handleClockOut() }}
              >
                Clock out and sign out
              </Button>
              <Button variant="outline" onClick={() => { setSignOutAsk(false); doLogout() }}>
                Sign out only
              </Button>
              <Button variant="ghost" onClick={() => setSignOutAsk(false)}>Cancel</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {closingTill && (
        <TillCashDialog
          mode="close"
          isPending={clockOutMutation.isPending}
          onSkip={() => finishClockOut()}
          onCancel={() => { setClosingTill(false); signingOutAfter.current = false }}
          onConfirm={(amount) => finishClockOut(amount)}
        />
      )}
      <PrintPreviewModal />
      <UpdateBanner />
      </div>
    </div>
  )
}
