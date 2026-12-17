import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router'
import { RefreshCw } from 'lucide-react'
import {
  CheckCircle2, XCircle, Pencil, X, Check, Zap, Loader2, Lock, Star, Tag,
  Settings, CreditCard, Users, Shield, ClipboardList, Sparkles,
  Usb, Printer as PrinterIcon, Bluetooth, UserCircle, ChevronRight,
  TrendingDown, CalendarClock, Building2,
} from 'lucide-react'
import { Separator } from '@/components/ui/separator'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useSettingsStore } from '@/stores/settings'
import { useThemeStore } from '@/stores/theme'
import { useBranchStore } from '@/stores/branch'
import { useBranches, useMyInvoices, useUpdateOrgSettings } from '@/lib/queries'
import { isLocalMode } from '@/lib/local-mode'
import { fileToLogo } from '@/lib/logo'
import { checkLicence, licenceDetails, requestCode, savedLicence, type LicenceStatus } from '@/lib/licence'
import {
  connectPrinter, forgetPort, getPort, getTauriPort, getAvailablePorts, getSystemPrinters, testPrint,
  connectBluetooth, forgetBluetooth, getBluetoothDevice,
} from '@/lib/escpos'
import { isTauriPortOpen } from '@/lib/tauri-serial'
import { isTauri } from '@/hooks/useTauri'
import { NeedsInternet } from '@/components/shared/NeedsInternet'
import { backupNow, restoreFromBackup, lastBackup } from '@/lib/backup'
import { invoke } from '@tauri-apps/api/core'
import {
  useSubscription, usePermissions, useUpdatePermissions, FEATURE_CATALOG,
  useMpesaCredentials, useSaveMpesaCredentials, useDeleteMpesaCredentials,
  useSetLiveMpesaEnvironment, useTestMpesaCredentials, useRegisterC2bUrls, useSimulateC2b,
  useOrgInfo, useUpgradeSubscription, useStkStatus, useQueryUpgradeStatus,
  useBillingConfig, usePaystackCheckout, useVerifyPaystack,
  usePaystackCredentials, useSavePaystackCredentials, useDeletePaystackCredentials,
  type MpesaCredentialsOut, type UpgradeInitiated,
} from '@/lib/queries'
import { useFeatureFlags } from '@/hooks/useFeature'
import { useAuthStore } from '@/stores/auth'
import { UsersPage } from '@/pages/users/UsersPage'
import { AuditPage } from '@/pages/audit/AuditPage'
import { EtimsTab } from '@/pages/settings/tabs/EtimsTab'
import { AttendanceTab } from '@/pages/settings/tabs/AttendanceTab'
import { LoyaltyTab } from '@/pages/settings/tabs/LoyaltyTab'
import { PromotionsTab } from '@/pages/settings/tabs/PromotionsTab'
import { BranchesTab } from '@/pages/settings/tabs/BranchesTab'
import { ExpendituresTab } from '@/pages/settings/tabs/ExpendituresTab'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'
import { apiErrorText } from '@/lib/api-error'
import type { Settings as SettingsType } from '@/types'
import type { ApiPlanInfo } from '@/types/api'

// ── Tab definitions ───────────────────────────────────────────────────────────

type TabId = 'general' | 'payments' | 'users' | 'permissions' | 'audit' | 'plan' | 'etims' | 'attendance' | 'loyalty' | 'promotions' | 'branches' | 'expenditures'

// ── Shared primitives ─────────────────────────────────────────────────────────

function Toggle({ label, sub, value, onChange, locked, lockedReason = 'Upgrade', badge }: {
  label: string; sub?: string; value: boolean; onChange: (v: boolean) => void
  locked?: boolean; lockedReason?: string; badge?: React.ReactNode
}) {
  return (
    <div className={`flex justify-between items-center py-3.5 border-b border-gray-100 last:border-0 ${locked ? 'opacity-60' : ''}`}>
      <div>
        <div className="flex items-center gap-2">
          <div className="text-sm font-medium text-gray-900">{label}</div>
          {locked && (
            <span className="flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded-full">
              <Lock size={9} /> {lockedReason}
            </span>
          )}
          {badge}
        </div>
        {sub && <div className="text-xs text-gray-400 mt-0.5">{sub}</div>}
      </div>
      <button
        onClick={() => !locked && onChange(!value)}
        disabled={locked}
        className={`w-11 h-6 rounded-full relative transition-colors flex-shrink-0 ${locked ? 'cursor-not-allowed bg-gray-200' : value ? 'bg-gray-900' : 'bg-gray-300'}`}
      >
        <div className={`w-[18px] h-[18px] rounded-full bg-white absolute top-[3px] transition-all ${value && !locked ? 'left-[23px]' : 'left-[3px]'}`} />
      </button>
    </div>
  )
}

function Section({ title, children, action }: {
  title: string; children: React.ReactNode; action?: React.ReactNode
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-5 mb-4">
      <div className="flex items-center justify-between mb-1">
        <div className="font-bold text-sm text-gray-900">{title}</div>
        {action}
      </div>
      <Separator className="mb-3" />
      {children}
    </div>
  )
}

function Group({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={`gen-${id}`} className="mb-8 scroll-mt-4">
      <div className="mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500">{title}</h2>
        {hint && <p className="text-xs text-gray-400 mt-0.5">{hint}</p>}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-4 items-start [&>*]:min-w-0">{children}</div>
    </section>
  )
}

// ── Business Information ───────────────────────────────────────────────────────

const BUSINESS_TYPES = [
  'Minimart / Supermarket', 'Bar / Restaurant', 'Pharmacy', 'Hardware Store',
  'Clothing & Fashion', 'Electronics', 'Bakery', 'Other',
]
const CURRENCIES = [
  'KES — Kenyan Shilling', 'UGX — Ugandan Shilling', 'TZS — Tanzanian Shilling',
  'USD — US Dollar', 'GBP — British Pound',
]

function BusinessInfoSection() {
  const { settings, update } = useSettingsStore()
  const { user } = useAuthStore()
  const updateOrg = useUpdateOrgSettings()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Partial<SettingsType>>({})

  // Online app: name, phone and email live on the server (one copy for desktop + phone), admin only.
  // Offline edition keeps everything on this computer.
  const saveProfile = async () => {
    if (!isLocalMode) {
      if (user?.role !== 'admin') {
        toast.error('Only the owner (admin) can change the business name, phone or email')
        return
      }
      if (!(draft.businessName ?? '').trim()) { toast.error('Business name is required'); return }
      try {
        await updateOrg.mutateAsync({
          name: (draft.businessName ?? '').trim(),
          phone: (draft.businessPhone ?? '').trim(),
          email: (draft.businessEmail ?? '').trim(),
        })
      } catch {
        toast.error('Could not save. Check your internet and try again.')
        return
      }
    }
    update(draft)
    setEditing(false)
  }

  const startEdit = () => {
    setDraft({
      businessName: settings.businessName, businessType: settings.businessType,
      country: settings.country, currency: settings.currency,
      kraPin: settings.kraPin, vatNumber: settings.vatNumber,
      businessEmail: settings.businessEmail, businessPhone: settings.businessPhone,
    })
    setEditing(true)
  }

  const f = (k: keyof SettingsType) => (editing ? (draft[k] as string ?? '') : (settings[k] as string ?? ''))
  const setF = (k: keyof SettingsType) => (v: string) => setDraft((d) => ({ ...d, [k]: v }))

  if (editing) {
    return (
      <Section
        title="Business Information"
        action={
          <div className="flex gap-1.5">
            <button onClick={() => setEditing(false)} className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-900 px-2 py-1 rounded border border-gray-200 hover:border-gray-400 transition-colors">
              <X size={12} /> Cancel
            </button>
            <button onClick={saveProfile} disabled={updateOrg.isPending} className="flex items-center gap-1 text-xs text-white bg-gray-900 hover:bg-gray-700 px-2 py-1 rounded transition-colors">
              <Check size={12} /> Save
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4">
          <div className="col-span-1 sm:col-span-2">
            <Label className="text-xs text-gray-500 mb-1.5 block">Business Name</Label>
            <Input value={f('businessName')} onChange={(e) => setF('businessName')(e.target.value)} placeholder="Your business name" />
          </div>
          <div>
            <Label className="text-xs text-gray-500 mb-1.5 block">Business Type</Label>
            {(() => {
              const knownType = BUSINESS_TYPES.includes(f('businessType')) ? f('businessType') : 'Other'
              return (
                <div className="flex flex-col gap-2">
                  <Select value={knownType} onValueChange={(v) => { if (v && v !== 'Other') setF('businessType')(v); else setF('businessType')('') }}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{BUSINESS_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                  {knownType === 'Other' && (
                    <Input value={f('businessType')} onChange={(e) => setF('businessType')(e.target.value)} placeholder="Describe your business type" autoFocus />
                  )}
                </div>
              )
            })()}
          </div>
          <div>
            <Label className="text-xs text-gray-500 mb-1.5 block">Currency</Label>
            <Select value={f('currency')} onValueChange={(v) => setF('currency')(v ?? '')}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label className="text-xs text-gray-500 mb-1.5 block">Country</Label><Input value={f('country')} onChange={(e) => setF('country')(e.target.value)} placeholder="e.g. Kenya" /></div>
          <div><Label className="text-xs text-gray-500 mb-1.5 block">Phone</Label><Input value={f('businessPhone')} onChange={(e) => setF('businessPhone')(e.target.value)} placeholder="+254 712 000 001" /></div>
          <div><Label className="text-xs text-gray-500 mb-1.5 block">Email</Label><Input value={f('businessEmail')} onChange={(e) => setF('businessEmail')(e.target.value)} placeholder="info@mybusiness.co.ke" /></div>
          <div><Label className="text-xs text-gray-500 mb-1.5 block">KRA PIN</Label><Input value={f('kraPin')} onChange={(e) => setF('kraPin')(e.target.value)} placeholder="P051234567W" /></div>
          <div><Label className="text-xs text-gray-500 mb-1.5 block">VAT Number</Label><Input value={f('vatNumber')} onChange={(e) => setF('vatNumber')(e.target.value)} placeholder="VAT/2024/KE/001" /></div>
        </div>
      </Section>
    )
  }

  const rows: [string, string][] = [
    ['Business Name', settings.businessName], ['Business Type', settings.businessType],
    ['Country', settings.country], ['Currency', settings.currency],
    ...(settings.businessPhone ? [['Phone', settings.businessPhone] as [string, string]] : []),
    ...(settings.businessEmail ? [['Email', settings.businessEmail] as [string, string]] : []),
    ...(settings.kraPin ? [['KRA PIN', settings.kraPin] as [string, string]] : []),
    ['VAT Number', settings.vatNumber || 'Not set — VAT won\'t print on receipts'],
  ]

  return (
    <Section title="Business Information" action={
      <button onClick={startEdit} className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-900 px-2 py-1 rounded border border-gray-200 hover:border-gray-400 transition-colors">
        <Pencil size={11} /> Edit
      </button>
    }>
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between items-center py-2.5 border-b border-gray-100 last:border-0 text-sm">
          <span className="text-gray-500">{k}</span>
          <span className="font-medium text-right max-w-[60%] truncate">{v || <span className="text-gray-300">—</span>}</span>
        </div>
      ))}
    </Section>
  )
}

// ── Printer Setup ─────────────────────────────────────────────────────────────

type PrinterStatus = 'idle' | 'connecting' | 'connected' | 'testing' | 'error'
type CupsStatus    = 'idle' | 'testing' | 'ok' | 'error'

function PrinterSetupSection() {
  const { settings, update } = useSettingsStore()

  // Active mode: cups (macOS system printer) or serial (USB/raw)
  const printerMode = settings.printerMode ?? (isTauri ? 'cups' : 'serial')
  const isCupsMode  = isTauri && printerMode === 'cups'

  // ── CUPS state ──
  const [cupsPrinters, setCupsPrinters] = useState<string[]>([])
  const [cupsLoading,  setCupsLoading]  = useState(false)
  const [cupsStatus,   setCupsStatus]   = useState<CupsStatus>('idle')
  const [cupsMsg,      setCupsMsg]      = useState('')

  const loadCupsPrinters = async () => {
    setCupsLoading(true)
    try {
      const printers = await getSystemPrinters()
      setCupsPrinters(printers)
      if (printers.length > 0 && !settings.cupsName) update({ cupsName: printers[0] })
    } finally {
      setCupsLoading(false)
    }
  }

  // ── USB / Serial state ──
  const serialSupported = isTauri || ('serial' in navigator)
  const [usbStatus, setUsbStatus] = useState<PrinterStatus>(
    () => (isTauri ? isTauriPortOpen() : !!getPort()) ? 'connected' : 'idle'
  )
  const [usbMsg, setUsbMsg] = useState('')

  const [tauriPorts, setTauriPorts]     = useState<string[]>([])
  const [selectedPort, setSelectedPort] = useState(getTauriPort() ?? '')

  const loadTauriPorts = async () => {
    const ports = await getAvailablePorts()
    setTauriPorts(ports)
    if (ports.length > 0 && !selectedPort) setSelectedPort(ports[0])
  }

  useEffect(() => {
    if (isTauri) {
      loadCupsPrinters()
      loadTauriPorts()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Bluetooth state ──
  const bleSupported = !!navigator.bluetooth
  const [bleStatus, setBleStatus] = useState<PrinterStatus>(() => getBluetoothDevice() ? 'connected' : 'idle')
  const [bleMsg, setBleMsg]       = useState('')

  // ── Handlers ──
  async function handleUsbConnect() {
    setUsbStatus('connecting'); setUsbMsg('')
    const ok = await connectPrinter(isTauri ? selectedPort : undefined, settings.printerBaudRate ?? 9600)
    if (ok) { setUsbStatus('connected'); setUsbMsg(isTauri ? `Connected to ${selectedPort}.` : 'USB printer connected.') }
    else    { setUsbStatus('error');     setUsbMsg('Could not connect. Make sure the printer is plugged in.') }
  }

  async function handleBleConnect() {
    setBleStatus('connecting'); setBleMsg('')
    const ok = await connectBluetooth()
    if (ok) { setBleStatus('connected'); setBleMsg(`Connected to "${getBluetoothDevice()?.name ?? 'BLE printer'}".`) }
    else    { setBleStatus('error');     setBleMsg('Could not connect. Ensure the printer is powered on and paired.') }
  }

  async function handleTest() {
    if (isCupsMode) {
      setCupsStatus('testing'); setCupsMsg('')
      const ok = await testPrint(settings)
      if (ok) { setCupsStatus('ok');    setCupsMsg('Test print sent!') }
      else    { setCupsStatus('error'); setCupsMsg('Print failed. Is the printer online?') }
      return
    }
    const active = bleStatus === 'connected' ? 'ble' : 'usb'
    if (active === 'ble') { setBleStatus('testing'); setBleMsg('') }
    else                  { setUsbStatus('testing'); setUsbMsg('') }
    const ok = await testPrint(settings)
    if (active === 'ble') {
      if (ok) { setBleStatus('connected'); setBleMsg('Test print sent!') }
      else    { setBleStatus('error');     setBleMsg('Print failed. Try reconnecting.') }
    } else {
      if (ok) { setUsbStatus('connected'); setUsbMsg('Test print sent!') }
      else    { setUsbStatus('error');     setUsbMsg('Print failed. Try disconnecting and reconnecting.') }
    }
  }

  const cupsReady    = isCupsMode && !!settings.cupsName
  const usbConnected = usbStatus === 'connected'
  const bleConnected = bleStatus === 'connected'
  const anyConnected = cupsReady || usbConnected || bleConnected
  const cupsBusy     = cupsStatus === 'testing'
  const usbBusy      = usbStatus === 'connecting' || usbStatus === 'testing'
  const bleBusy      = bleStatus === 'connecting' || bleStatus === 'testing'
  const anyBusy      = cupsBusy || usbBusy || bleBusy

  return (
    <Section title="Thermal Printer">

      {/* Tauri: printer mode selector */}
      {isTauri && (
        <div className="flex items-center justify-between py-2.5 border-b border-gray-100">
          <div>
            <div className="text-sm font-medium text-gray-900">Connection Mode</div>
            <div className="text-xs text-gray-400 mt-0.5">How the app talks to the printer</div>
          </div>
          <select
            value={printerMode}
            onChange={(e) => update({ printerMode: e.target.value as 'cups' | 'serial' })}
            className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-gray-300"
          >
            <option value="cups">System Printer (USB / installed driver)</option>
            <option value="serial">Serial / COM port (raw)</option>
          </select>
        </div>
      )}

      {/* ── CUPS mode ── */}
      {isCupsMode && (
        <>
          <div className="flex items-center justify-between py-2.5 border-b border-gray-100">
            <div>
              <div className="text-sm font-medium text-gray-900 flex items-center gap-1.5">
                <PrinterIcon size={13} className="text-gray-400" /> Receipt Printer
              </div>
              <div className="text-xs text-gray-400 mt-0.5">
                Where sales receipts print (your thermal printer)
              </div>
            </div>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${cupsReady ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
              {cupsReady ? 'Ready' : 'Not selected'}
            </span>
          </div>
          <div className="flex items-center gap-2 mt-2 mb-1">
            <select
              value={settings.cupsName ?? ''}
              onChange={(e) => update({ cupsName: e.target.value })}
              className="flex-1 text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-gray-300"
            >
              {cupsPrinters.length === 0
                ? <option value="">No system printers found</option>
                : cupsPrinters.map((p) => <option key={p} value={p}>{p}</option>)
              }
            </select>
            <Button
              size="sm"
              variant="outline"
              onClick={loadCupsPrinters}
              disabled={cupsLoading}
              title="Refresh printer list"
              className="px-2"
            >
              {cupsLoading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            </Button>
          </div>
          {cupsMsg && (
            <p className={`text-xs mt-1 px-0.5 ${cupsStatus === 'error' ? 'text-red-500' : 'text-green-600'}`}>{cupsMsg}</p>
          )}

          {/* Invoice printer (optional, separate from receipts) */}
          <div className="flex items-center justify-between py-2.5 border-t border-gray-100 mt-3">
            <div>
              <div className="text-sm font-medium text-gray-900 flex items-center gap-1.5">
                <PrinterIcon size={13} className="text-gray-400" /> Invoice Printer
              </div>
              <div className="text-xs text-gray-400 mt-0.5">
                Where credit-sale invoices print. Leave as “Same as receipt” to use the receipt printer.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-2 mb-1">
            <select
              value={settings.invoiceCupsName ?? ''}
              onChange={(e) => update({ invoiceCupsName: e.target.value })}
              className="flex-1 text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-gray-300"
            >
              <option value="">Same as receipt printer</option>
              {cupsPrinters.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        </>
      )}

      {/* ── Serial mode (Tauri serial) or browser serial ── */}
      {(!isTauri || printerMode === 'serial') && (
        <>
          <div className="flex items-center justify-between py-2.5 border-b border-gray-100">
            <div>
              <div className="text-sm font-medium text-gray-900 flex items-center gap-1.5">
                <Usb size={13} className="text-gray-400" /> USB / Serial
              </div>
              <div className="text-xs text-gray-400 mt-0.5">
                {isTauri ? 'ESC/POS via USB cable — native desktop serial' : 'ESC/POS via USB cable (Chrome / Edge only)'}
              </div>
            </div>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${usbConnected ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
              {usbConnected ? (isTauri ? selectedPort : 'Connected') : 'Not connected'}
            </span>
          </div>

          {isTauri && (
            <div className="mt-2 mb-1">
              <div className="flex items-center gap-2 mb-2">
                <select
                  value={selectedPort}
                  onChange={(e) => { setSelectedPort(e.target.value); setUsbStatus('idle'); setUsbMsg('') }}
                  disabled={usbConnected || usbBusy}
                  className="flex-1 text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-50"
                >
                  {tauriPorts.length === 0
                    ? <option value="">No serial ports found</option>
                    : tauriPorts.map((p) => <option key={p} value={p}>{p}</option>)
                  }
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={loadTauriPorts}
                  disabled={usbBusy}
                  title="Refresh port list"
                  className="px-2"
                >
                  <RefreshCw size={13} />
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {!usbConnected ? (
                  <Button
                    size="sm"
                    onClick={handleUsbConnect}
                    disabled={usbBusy || bleConnected || !selectedPort}
                    className="flex items-center gap-1.5"
                  >
                    {usbBusy ? <Loader2 size={13} className="animate-spin" /> : <Usb size={13} />}
                    {usbStatus === 'connecting' ? 'Connecting…' : 'Connect'}
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => { forgetPort(); setUsbStatus('idle'); setUsbMsg('') }} disabled={anyBusy}>
                    Disconnect
                  </Button>
                )}
              </div>
            </div>
          )}

          {!isTauri && !serialSupported && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 mt-2">
              Web Serial requires Chrome or Edge.
            </p>
          )}
          {!isTauri && serialSupported && (
            <div className="flex flex-wrap gap-2 mt-2 mb-1">
              {!usbConnected ? (
                <Button size="sm" onClick={handleUsbConnect} disabled={usbBusy || bleConnected} className="flex items-center gap-1.5">
                  {usbBusy ? <Loader2 size={13} className="animate-spin" /> : <Usb size={13} />}
                  {usbStatus === 'connecting' ? 'Connecting…' : 'Connect USB'}
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => { forgetPort(); setUsbStatus('idle'); setUsbMsg('') }} disabled={anyBusy}>
                  Disconnect
                </Button>
              )}
            </div>
          )}

          {usbMsg && (
            <p className={`text-xs mt-1 px-0.5 ${usbStatus === 'error' ? 'text-red-500' : 'text-green-600'}`}>{usbMsg}</p>
          )}

          {/* Baud rate */}
          <div className="flex items-center justify-between py-2 border-b border-gray-100">
            <div>
              <div className="text-sm font-medium text-gray-900">Baud Rate</div>
              <div className="text-xs text-gray-400 mt-0.5">Must match your printer's setting (9600 is default)</div>
            </div>
            <select
              value={settings.printerBaudRate ?? 9600}
              onChange={(e) => update({ printerBaudRate: Number(e.target.value) as SettingsType['printerBaudRate'] })}
              className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-gray-300"
            >
              <option value={9600}>9600</option>
              <option value={19200}>19200</option>
              <option value={38400}>38400</option>
              <option value={57600}>57600</option>
              <option value={115200}>115200</option>
            </select>
          </div>
        </>
      )}

      {/* Bluetooth — only shown in browser */}
      {!isTauri && (
        <>
          <div className="flex items-center justify-between py-2.5 border-b border-gray-100 mt-2">
            <div>
              <div className="text-sm font-medium text-gray-900 flex items-center gap-1.5">
                <Bluetooth size={13} className="text-gray-400" /> Bluetooth (BLE)
              </div>
              <div className="text-xs text-gray-400 mt-0.5">Wireless ESC/POS — P58E and similar BLE printers</div>
            </div>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${bleConnected ? 'bg-gray-100 text-gray-700' : 'bg-gray-100 text-gray-500'}`}>
              {bleConnected ? (getBluetoothDevice()?.name ?? 'Connected') : 'Not connected'}
            </span>
          </div>
          {!bleSupported && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 mt-2">
              Web Bluetooth requires Chrome on Android, or Chrome with the Experimental Web Platform features flag enabled.
            </p>
          )}
          {bleMsg && (
            <p className={`text-xs mt-1.5 px-0.5 ${bleStatus === 'error' ? 'text-red-500' : 'text-green-600'}`}>{bleMsg}</p>
          )}
          {bleSupported && (
            <div className="flex flex-wrap gap-2 mt-2">
              {!bleConnected ? (
                <Button size="sm" onClick={handleBleConnect} disabled={bleBusy || usbConnected} className="flex items-center gap-1.5">
                  {bleBusy ? <Loader2 size={13} className="animate-spin" /> : <Bluetooth size={13} />}
                  {bleStatus === 'connecting' ? 'Connecting…' : 'Connect Bluetooth'}
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => { forgetBluetooth(); setBleStatus('idle'); setBleMsg('') }} disabled={anyBusy}>
                  Disconnect
                </Button>
              )}
            </div>
          )}
        </>
      )}

      {/* Shared test button */}
      {anyConnected && (
        <div className="mt-3 pt-3 border-t border-gray-100">
          <Button size="sm" onClick={handleTest} disabled={anyBusy} className="flex items-center gap-1.5">
            {anyBusy ? <Loader2 size={13} className="animate-spin" /> : <PrinterIcon size={13} />}
            {anyBusy ? 'Printing…' : 'Test Print'}
          </Button>
        </div>
      )}
    </Section>
  )
}

// ── General tab ───────────────────────────────────────────────────────────────

function BackupSection() {
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const last = lastBackup()
  const run = async (fn: () => Promise<string>) => {
    setBusy(true)
    try { setMsg(await fn()) } catch (e) { setMsg(`That did not work: ${e instanceof Error ? e.message : String(e)}`) }
    setBusy(false)
  }
  return (
    <Section title="Backup">
      <div className="text-xs text-gray-400 mb-3">
        Save a copy of everything on this computer to a USB stick or another drive. Do this weekly,
        and before a computer is repaired or replaced. The app also keeps a daily copy on this computer, which does not help if the disk fails.
        {last ? ` Last backup: ${new Date(last).toLocaleString()}.` : ' No backup made yet.'}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => run(async () => {
          const p = await backupNow()
          return p ? `Saved to ${p}` : ''
        })}>Back up now</Button>
        <Button variant="outline" disabled={busy} onClick={() => {
          if (!window.confirm('Restoring replaces what is on this computer with the backup. The current data is kept as a safety copy. Continue?')) return
          run(async () => (await restoreFromBackup()) ? 'Backup ready. Close the app completely and open it again to finish.' : '')
        }}>Restore from backup</Button>
      </div>
      {msg && <div className="text-xs text-gray-600 mt-3 break-all">{msg}</div>}
    </Section>
  )
}

const HELP_LINKS = [
  { label: 'Fazistore web platform', url: 'https://fazistore.fazilabs.com' },
  { label: 'Fazilabs', url: 'https://fazilabs.com' },
]

async function openLink(url: string) {
  try {
    if ('__TAURI_INTERNALS__' in window) {
      const { open } = await import('@tauri-apps/plugin-shell')
      await open(url)
    } else {
      window.open(url, '_blank', 'noopener')
    }
  } catch {
    toast.error('Could not open the link. Check your internet connection.')
  }
}

function LicenceSection() {
  const [status, setStatus] = useState<LicenceStatus | 'checking'>('checking')
  const [req, setReq] = useState('')
  const [copied, setCopied] = useState(false)
  const d = licenceDetails()
  const skipped = import.meta.env.VITE_SKIP_LICENCE === 'true'

  useEffect(() => {
    requestCode().then(setReq).catch(() => setReq(''))
    const saved = savedLicence()
    if (!saved) { setStatus({ ok: false, reason: 'No licence saved on this computer.' }); return }
    checkLicence(saved).then(setStatus)
  }, [])

  const Row = ({ k, v, mono }: { k: string; v: string; mono?: boolean }) => (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="text-gray-600">{k}</span>
      <span className={`text-gray-900 text-right break-all ${mono ? 'font-mono text-xs' : ''}`}>{v || '-'}</span>
    </div>
  )

  return (
    <Section title="Licence">
      <div className="text-sm">
        <div className="flex items-center justify-between py-1">
          <span className="text-gray-600">Status</span>
          {skipped ? (
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700">Test build (no licence)</span>
          ) : status === 'checking' ? (
            <span className="text-gray-400">Checking...</span>
          ) : status.ok ? (
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-green-50 text-green-700">Active</span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-red-50 text-red-700">Not active</span>
          )}
        </div>
        {status !== 'checking' && !status.ok && !skipped && status.reason && (
          <div className="text-xs text-red-600 pb-1">{status.reason}</div>
        )}
        {d && (
          <>
            <Row k="Licensed to" v={d.business} />
            <Row k="Licence ID" v={d.licenceId} mono />
            <Row k="Issued" v={d.issued} />
            <Row k="Updates included until" v={d.updatesUntil} />
          </>
        )}
        {d?.buildDate && <Row k="This version released" v={d.buildDate} />}
        <div className="flex items-center justify-between gap-2 pt-2">
          <span className="text-gray-600 shrink-0">Request code</span>
          <span className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-xs text-gray-900 truncate">{req || '-'}</span>
            {req && (
              <button type="button" className="text-amber-600 hover:underline text-xs" onClick={() => { navigator.clipboard.writeText(req); setCopied(true) }}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
          </span>
        </div>
        <p className="text-xs text-gray-400 pt-2">Renewals: send the request code to Fazilabs on WhatsApp.</p>
      </div>
    </Section>
  )
}

function HelpSection() {
  return (
    <Section title="Help & Support">
      <div className="space-y-2 text-sm">
        {HELP_LINKS.map((l) => (
          <div key={l.url} className="flex items-center justify-between">
            <span className="text-gray-600">{l.label}</span>
            <button type="button" onClick={() => openLink(l.url)} className="text-amber-600 hover:underline">
              {l.url.replace('https://', '')}
            </button>
          </div>
        ))}
        <div className="flex items-center justify-between">
          <span className="text-gray-600">Email</span>
          <span className="text-gray-900">support@fazilabs.com</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-gray-600">Call or WhatsApp</span>
          <span className="text-gray-900">+254 786 839 604</span>
        </div>
      </div>
    </Section>
  )
}

function AppearanceSection() {
  const chrome = useThemeStore((s) => s.chrome)
  const setChrome = useThemeStore((s) => s.setChrome)
  const options: { id: 'dark' | 'light'; label: string; sub: string }[] = [
    { id: 'dark', label: 'Dark', sub: 'Dark sidebar and title bar' },
    { id: 'light', label: 'Light', sub: 'Bright and clean' },
  ]
  return (
    <Section title="Appearance">
      <div className="text-xs text-gray-400 mb-3">Applies to this device only.</div>
      <div className="grid grid-cols-2 gap-3">
        {options.map((o) => {
          const on = chrome === o.id
          const d = o.id === 'dark'
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => setChrome(o.id)}
              className={`rounded-xl border-2 p-3 text-left transition-colors ${on ? 'border-amber-500 bg-amber-50/40' : 'border-gray-200 hover:border-gray-300'}`}
            >
              <div className={`flex h-14 rounded-lg overflow-hidden border ${d ? 'border-gray-800' : 'border-gray-200'}`}>
                <div className={`w-1/4 ${d ? 'bg-[#12151C]' : 'bg-white border-r border-gray-200'}`} />
                <div className="flex-1 bg-gray-50">
                  <div className="h-3 bg-white border-b border-gray-200" />
                </div>
              </div>
              <div className="mt-2 text-sm font-semibold text-gray-900">{o.label}</div>
              <div className="text-xs text-gray-400">{o.sub}</div>
            </button>
          )
        })}
      </div>
    </Section>
  )
}

function TillBranchSection() {
  const { user } = useAuthStore()
  const { data: branches = [] } = useBranches()
  const deviceBranchId = useBranchStore((s) => s.deviceBranchId)
  const setDeviceBranchId = useBranchStore((s) => s.setDeviceBranchId)
  const active = branches.filter((b) => b.is_active !== false)
  const canChange = user?.role === 'admin' || (user?.role === 'manager' && !user?.branch)
  if (active.length < 2) return null
  const current = active.find((b) => b.id === deviceBranchId)
  return (
    <Section title="This till's branch">
      <div className="text-xs text-gray-400 mb-3">
        The sign-in screen on this device lists this branch's staff first. Applies to this device only.
      </div>
      {canChange ? (
        <select
          value={deviceBranchId ?? ''}
          onChange={(e) => setDeviceBranchId(e.target.value ? Number(e.target.value) : null)}
          className="h-10 w-full max-w-xs rounded-lg border border-gray-200 bg-white px-3 text-sm focus:outline-none focus:border-amber-400"
        >
          <option value="">Not set (show recent staff)</option>
          {active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      ) : (
        <div className="text-sm text-gray-700">
          {current ? current.name : 'Not set yet'} <span className="text-gray-400">· only an admin can change this</span>
        </div>
      )}
    </Section>
  )
}

function LogoSection() {
  const { settings, update } = useSettingsStore()
  const [busy, setBusy] = useState(false)
  const logo = settings.logoData ?? ''

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      const data = await fileToLogo(file)
      update({ logoData: data, showLogo: true })
      toast.success('Logo saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not use that picture.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Business logo">
      <div className="text-xs text-gray-400 mb-2">Shown on invoices, the receipt preview and, if you turn it on below, thermal receipts.{!isLocalMode && ' Shared with every device.'}</div>
      <div className="flex items-center gap-4">
        <div className="w-28 h-20 rounded-lg border border-dashed border-gray-300 bg-gray-50 flex items-center justify-center overflow-hidden">
          {logo ? <img src={logo} alt="Logo" className="max-w-full max-h-full" /> : <span className="text-[11px] text-gray-400">No logo</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className={`px-3 py-1.5 rounded-md text-xs font-semibold border border-gray-300 bg-white hover:border-gray-500 cursor-pointer ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
            {logo ? 'Change logo' : 'Upload logo'}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onPick} />
          </label>
          {logo && (
            <button type="button" onClick={() => { update({ logoData: '' }); toast.success('Logo removed') }} className="px-3 py-1.5 rounded-md text-xs font-semibold text-red-600 border border-red-200 hover:bg-red-50">
              Remove
            </button>
          )}
        </div>
      </div>
      {logo && (
        <div className="mt-3 border-t border-gray-100 pt-2">
          <Toggle label="Show logo on receipts and invoices" sub="Business-wide" value={settings.showLogo} onChange={(v) => { update({ showLogo: v }); toast.success('Saved') }} />
          <Toggle label="Print the logo on this computer's thermal printer" sub="This computer only. Some printers, especially 58mm Bluetooth ones, print it slowly or not at all, so test with Print Test Receipt first." value={settings.thermalLogo === true} onChange={(v) => { update({ thermalLogo: v }); toast.success('Saved') }} />
        </div>
      )}
    </Section>
  )
}

function ReceiptDetailsSection({ isAdmin }: { isAdmin: boolean }) {
  const { settings, update } = useSettingsStore()
  const on = (v: boolean | undefined) => v !== false
  const set = (k: 'receiptBranch' | 'receiptPhone' | 'receiptEmail' | 'receiptKraPin' | 'receiptVatNo' | 'receiptCashier', v: boolean) => {
    update({ [k]: v }); toast.success('Saved')
  }
  const rows: Array<[Parameters<typeof set>[0], string, string]> = [
    ['receiptBranch', 'Branch name and location', 'Shown under the business name'],
    ['receiptPhone', 'Phone number', 'The business phone from Business Information'],
    ['receiptEmail', 'Email', 'The business email from Business Information'],
    ['receiptKraPin', 'KRA PIN', 'The business KRA PIN'],
    ['receiptVatNo', 'VAT number', 'The business VAT number'],
    ['receiptCashier', 'Cashier name', 'Who served the customer'],
  ]
  return (
    <Section title="Receipt details">
      <div className="text-xs text-gray-400 mb-1">Choose what the business shows on receipts and invoices.{!isLocalMode && ' Shared with every device.'}</div>
      {rows.map(([k, label, sub]) => (
        <Toggle key={k} label={label} sub={sub} value={on(settings[k])} onChange={(v) => set(k, v)} locked={!isAdmin} lockedReason="Admin only" />
      ))}
      <div className="py-2">
        <div className="text-sm font-medium text-gray-900">Website or social handle</div>
        <div className="text-xs text-gray-400 mt-0.5 mb-1.5">Printed under the contact lines. Leave empty to print nothing.</div>
        <Input
          key={`w-${settings.receiptWebsite ?? ''}`}
          defaultValue={settings.receiptWebsite ?? ''}
          maxLength={120}
          disabled={!isAdmin}
          placeholder="e.g. www.myshop.co.ke or @myshop"
          onBlur={(e) => { const v = e.target.value.trim(); if (v !== (settings.receiptWebsite ?? '')) { update({ receiptWebsite: v }); toast.success('Saved') } }}
        />
      </div>
      <div className="py-2">
        <div className="text-sm font-medium text-gray-900">Footer message</div>
        <div className="text-xs text-gray-400 mt-0.5 mb-1.5">Printed at the bottom. Leave empty for "Thank you for your purchase!"</div>
        <Input
          key={settings.receiptFooter ?? ''}
          defaultValue={settings.receiptFooter ?? ''}
          maxLength={120}
          disabled={!isAdmin}
          placeholder="Thank you for your purchase!"
          onBlur={(e) => { const v = e.target.value.trim(); if (v !== (settings.receiptFooter ?? '')) { update({ receiptFooter: v }); toast.success('Saved') } }}
        />
      </div>
    </Section>
  )
}

function GeneralTab() {
  const { settings, update } = useSettingsStore()
  const { user } = useAuthStore()
  const flags = useFeatureFlags()
  const patch = <K extends keyof SettingsType>(k: K, v: SettingsType[K]) => update({ [k]: v })
  const isAdmin = user?.role === 'admin'

  const patchSaved = <K extends keyof SettingsType>(k: K, v: SettingsType[K]) => { patch(k, v); toast.success('Saved') }
  const showBranches = isAdmin && !isLocalMode
  const showPrinter = isTauri || flags.thermal_printing !== false
  const jump = [
    ...(isAdmin ? [{ id: 'business', label: 'Business' }] : []),
    { id: 'selling', label: 'Selling & receipts' },
    ...(showPrinter ? [{ id: 'printer', label: 'Printer' }] : []),
    ...(showBranches ? [{ id: 'branches', label: 'Branches' }] : []),
    { id: 'device', label: 'This device' },
  ]

  return (
    <div className="p-4 sm:p-6 max-w-5xl">
      <div className="flex flex-wrap gap-1.5 mb-6">
        {jump.map((j) => (
          <button
            key={j.id}
            onClick={() => document.getElementById(`gen-${j.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="px-3 py-1.5 rounded-full text-xs font-semibold border border-gray-200 bg-white text-gray-600 hover:border-gray-400"
          >
            {j.label}
          </button>
        ))}
      </div>

      {isAdmin && (
        <Group id="business" title="Business" hint="Printed on receipts and invoices.">
          <div className="xl:col-span-2"><BusinessInfoSection /></div>
          <div className="xl:col-span-2"><LogoSection /></div>
        </Group>
      )}

      <Group id="selling" title="Selling & receipts" hint="Changes save as you tap them.">
        <Section title="POS Behaviour">
          <Toggle label="Require Cashier PIN" sub="Cashier must enter PIN to start a shift" value={settings.requirePin} onChange={(v) => patchSaved('requirePin', v)} locked={!isAdmin} lockedReason="Admin only" />
          <Toggle label="Auto-print on Sale Complete" sub="Prints on the thermal printer as soon as a sale is paid" value={settings.autoPrint} onChange={(v) => patchSaved('autoPrint', v)} locked={!isAdmin} lockedReason="Admin only" />
          {settings.autoPrint && (
            <Toggle label="Show receipt window after each sale" sub="Off: the sale prints and the till is ready for the next customer. The window still opens if there is no printer." value={settings.showReceiptAfterSale !== false} onChange={(v) => patchSaved('showReceiptAfterSale', v)} locked={!isAdmin} lockedReason="Admin only" />
          )}
          <Toggle label="Low Stock Alerts" sub="Show warnings when stock is below minimum" value={settings.lowStockAlerts} onChange={(v) => patchSaved('lowStockAlerts', v)} locked={!isAdmin} lockedReason="Admin only" />
          <Toggle label="Expiry Date Tracking" sub="Alert when products near expiry" value={settings.expiryTracking} onChange={(v) => patchSaved('expiryTracking', v)} locked={!isAdmin} lockedReason="Admin only" />
          <Toggle label="Barcode Scanner Mode" sub="Enable barcode input field on POS screen" value={settings.barcodeMode} onChange={(v) => patchSaved('barcodeMode', v)} locked={!isAdmin || flags.barcode_mode === false} lockedReason={!isAdmin ? 'Admin only' : 'Upgrade'} />
        </Section>
        <Section title="Receipt Settings">
          <div className="flex items-center justify-between py-2">
            <div>
              <div className="text-sm font-medium text-gray-900">Receipt Paper</div>
              <div className="text-xs text-gray-400 mt-0.5">Match your printer's paper size</div>
            </div>
            <select
              value={settings.receiptPaper ?? '80mm'}
              onChange={(e) => patchSaved('receiptPaper', e.target.value as SettingsType['receiptPaper'])}
              className="text-sm border border-gray-200 rounded-md px-2.5 py-1.5 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-gray-300"
            >
              <option value="58mm">58mm Thermal</option>
              <option value="80mm">80mm Thermal</option>
              <option value="a4">A4 / Letter</option>
            </select>
          </div>
          <Toggle label="Show VAT Breakdown" sub="Print VAT amounts on receipts (only when a VAT number is set)" value={settings.showVat} onChange={(v) => patchSaved('showVat', v)} locked={!isAdmin} lockedReason="Admin only" />
          <Toggle label="Show Business Logo" sub="Include logo on printed receipts" value={settings.showLogo} onChange={(v) => patchSaved('showLogo', v)} locked={!isAdmin} lockedReason="Admin only" />
          {!isLocalMode && <Toggle label="Digital Receipt (SMS)" sub="Send receipt via SMS to customer" value={settings.smsReceipt} onChange={(v) => patchSaved('smsReceipt', v)} locked={!isAdmin || flags.sms_receipts === false} lockedReason={!isAdmin ? 'Admin only' : 'Upgrade'} />}
        </Section>
        <ReceiptDetailsSection isAdmin={isAdmin} />
      </Group>

      {(showPrinter || (isTauri && !isLocalMode)) && (
        <Group id="printer" title="Printer" hint="Choose the printer, then press Test Print.">
          {showPrinter && <PrinterSetupSection />}
          {isTauri && !isLocalMode && <MultiTerminalSection />}
        </Group>
      )}

      {showBranches && (
        <Group id="branches" title="Branches">
          <Section title="Branches">
            <Toggle label="Branch-level Inventory" sub="Each branch tracks its own stock separately" value={settings.branchInventory} onChange={(v) => patchSaved('branchInventory', v)} locked={flags.multi_branch === false} />
            <Toggle label="Consolidated Reports" sub="Combined reports across all branches" value={settings.consolidatedReports} onChange={(v) => patchSaved('consolidatedReports', v)} locked={flags.multi_branch === false} />
            <Toggle label="Inter-branch Stock Transfer" sub="Allow moving stock between branches" value={settings.stockTransfer} onChange={(v) => patchSaved('stockTransfer', v)} locked={flags.multi_branch === false} />
          </Section>
        </Group>
      )}

      <Group id="device" title="This device" hint="These apply to this computer only.">
        {!isLocalMode && <TillBranchSection />}
        <AppearanceSection />
        {isTauri && <BackupSection />}
        {isTauri && isLocalMode && <LicenceSection />}
        <HelpSection />
      </Group>
    </div>
  )
}

// ── Multi-terminal section ────────────────────────────────────────────────────

function MultiTerminalSection() {
  const { settings, update } = useSettingsStore()
  const [serverStatus, setServerStatus] = useState<{ running: boolean; ip: string; port: number } | null>(null)
  const [isStarting, setIsStarting] = useState(false)
  const [testResult, setTestResult] = useState<string | null>(null)

  useEffect(() => {
    if (settings.terminalMode !== 'branch_server') return
    const check = async () => {
      try {
        const s = await invoke<{ running: boolean; ip: string; port: number }>('get_branch_server_status')
        setServerStatus(s)
      } catch {}
    }
    check()
    const id = setInterval(check, 5_000)
    return () => clearInterval(id)
  }, [settings.terminalMode])

  const handleMode = async (mode: 'standalone' | 'branch_server' | 'client') => {
    if (mode === 'branch_server') {
      setIsStarting(true)
      try { await invoke('start_branch_server', { port: settings.serverPort || 8765 }) } catch (e) { console.error(e) }
      setIsStarting(false)
    } else {
      try { await invoke('stop_branch_server') } catch {}
    }
    update({ terminalMode: mode })
  }

  const testConnection = async () => {
    const url = settings.branchServerUrl.replace(/\/$/, '')
    try {
      const res = await fetch(`${url}/status`, { signal: AbortSignal.timeout(3000) })
      setTestResult(res.ok ? 'Connected' : 'Server error')
    } catch {
      setTestResult('Cannot reach server')
    }
    setTimeout(() => setTestResult(null), 4000)
  }

  const modes = [
    { value: 'standalone', label: 'Standalone', sub: 'This terminal manages its own stock independently' },
    { value: 'branch_server', label: 'Branch Server', sub: 'Host shared stock for all terminals in this branch' },
    { value: 'client', label: 'Client Terminal', sub: 'Connect to the branch server for live stock data' },
  ] as const

  return (
    <Section title="Multi-terminal">
      <div className="py-1 space-y-3">
        {modes.map(({ value, label, sub }) => (
          <label key={value} className="flex items-start gap-3 cursor-pointer">
            <input
              type="radio"
              name="terminalMode"
              value={value}
              checked={settings.terminalMode === value}
              onChange={() => handleMode(value)}
              className="mt-0.5 accent-emerald-600"
            />
            <div>
              <div className="text-sm font-medium text-gray-900">{label}</div>
              <div className="text-xs text-gray-400">{sub}</div>
            </div>
          </label>
        ))}
      </div>

      {settings.terminalMode === 'branch_server' && (
        <div className="mt-3 p-3 bg-emerald-50 rounded-lg border border-emerald-100 space-y-2">
          {isStarting ? (
            <div className="text-sm text-emerald-700">Starting server…</div>
          ) : serverStatus?.running ? (
            <div>
              <div className="text-sm font-medium text-emerald-800">Server running</div>
              <div className="mt-1 flex items-center gap-2">
                <code className="text-xs bg-white border border-emerald-200 rounded px-2 py-1 text-emerald-700">
                  http://{serverStatus.ip}:{serverStatus.port}
                </code>
                <button
                  onClick={() => navigator.clipboard.writeText(`http://${serverStatus.ip}:${serverStatus.port}`)}
                  className="text-xs text-emerald-700 underline"
                >
                  Copy
                </button>
              </div>
              <div className="text-xs text-gray-400 mt-1">Enter this URL on client terminals.</div>
            </div>
          ) : (
            <div className="text-sm text-amber-700">Server not started yet.</div>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500">Port</span>
            <input
              type="number"
              value={settings.serverPort || 8765}
              onChange={(e) => update({ serverPort: Number(e.target.value) })}
              className="w-20 text-xs border border-gray-200 rounded px-2 py-1 focus:outline-none"
            />
          </div>
        </div>
      )}

      {settings.terminalMode === 'client' && (
        <div className="mt-3 space-y-2">
          <div>
            <label className="text-xs text-gray-500">Branch Server URL</label>
            <input
              type="text"
              placeholder="http://192.168.1.10:8765"
              value={settings.branchServerUrl}
              onChange={(e) => update({ branchServerUrl: e.target.value })}
              className="mt-1 w-full text-sm border border-gray-200 rounded-md px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-gray-300"
            />
          </div>
          <button onClick={testConnection} className="text-xs text-emerald-700 underline">
            Test connection
          </button>
          {testResult && (
            <div className={`text-xs font-medium ${testResult === 'Connected' ? 'text-emerald-600' : 'text-red-500'}`}>
              {testResult}
            </div>
          )}
        </div>
      )}
    </Section>
  )
}

// ── M-Pesa Daraja credentials section ─────────────────────────────────────────

function EnvCredPanel({ env, existing, orgSlug }: {
  env: 'sandbox' | 'production'
  existing: MpesaCredentialsOut | undefined
  orgSlug: string
}) {
  const save        = useSaveMpesaCredentials()
  const remove      = useDeleteMpesaCredentials()
  const registerC2b = useRegisterC2bUrls()
  const simulate    = useSimulateC2b()

  const [simPhone,  setSimPhone]  = useState('254708374149')
  const [simAmount, setSimAmount] = useState('100')
  const [simRef,    setSimRef]    = useState('TestPayment')

  const apiBase    = `${window.location.origin}/api/v1/mpesa/callback`
  const autoStkUrl = `${apiBase}/${orgSlug}/stk`
  const autoC2bUrl = `${apiBase}/${orgSlug}/c2b`

  const [shortcode, setShortcode]   = useState('')
  const [consumerKey, setKey]       = useState('')
  const [consumerSecret, setSecret] = useState('')
  const [passkey, setPasskey]       = useState('')
  const [callbackUrl, setCallback]  = useState('')
  const [editing, setEditing]       = useState(false)
  const [msg, setMsg]               = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (existing && !editing) {
      setShortcode(existing.shortcode)
      setCallback(existing.callback_url_override ?? '')
      setKey(''); setSecret(''); setPasskey('')
    }
  }, [existing, editing])

  const handleSave = async () => {
    if (!shortcode) { setMsg({ ok: false, text: 'Business Shortcode is required.' }); return }
    if (!existing && (!consumerKey || !consumerSecret || !passkey)) {
      setMsg({ ok: false, text: 'All credential fields are required for first setup.' }); return
    }
    try {
      await save.mutateAsync({ environment: env, shortcode, consumer_key: consumerKey, consumer_secret: consumerSecret, passkey, callback_url_override: callbackUrl || undefined })
      setMsg({ ok: true, text: 'Credentials saved.' })
      setEditing(false)
    } catch { setMsg({ ok: false, text: 'Failed to save.' }) }
  }

  const isSandbox = env === 'sandbox'

  return (
    <div className="rounded-lg border border-gray-200 p-4 space-y-3">
      {/* Header row */}
      {existing && !editing && (
        <div className="flex items-center justify-end">
          <div className="flex gap-1.5">
            <Button size="sm" variant="outline" onClick={() => { setEditing(true); setMsg(null) }}>Edit</Button>
            <Button
              size="sm" variant="outline"
              disabled={registerC2b.isPending}
              onClick={async () => {
                try {
                  await registerC2b.mutateAsync(env)
                  setMsg({ ok: true, text: 'C2B URLs registered with Safaricom.' })
                } catch (err: unknown) {
                  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
                  setMsg({ ok: false, text: detail ?? 'C2B registration failed.' })
                }
              }}
            >
              {registerC2b.isPending && <Loader2 size={11} className="animate-spin mr-1" />}Register C2B
            </Button>
            <Button size="sm" variant="destructive" onClick={async () => { if (!confirm(`Remove ${env} credentials?`)) return; await remove.mutateAsync(env); setEditing(false); setMsg(null) }} disabled={remove.isPending}>Remove</Button>
          </div>
        </div>
      )}

      <div className="text-xs px-3 py-2 rounded border border-gray-200 bg-gray-50 text-gray-600">
        {isSandbox ? 'Test only — no real money charged. Use test credentials from developer.safaricom.co.ke.' : 'Live payments — real money. Ensure your production app is approved.'}
      </div>

      {/* Saved summary */}
      {existing && !editing && (
        <div className="space-y-2">
          <div className="text-xs text-gray-600">Shortcode: <span className="font-semibold text-gray-900">{existing.shortcode}</span></div>
          <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mt-1">Callback URLs</div>
          {[
            { label: 'STK',      url: existing.stk_callback_url },
            { label: 'C2B Confirm', url: existing.c2b_confirmation_url },
            { label: 'C2B Validate', url: existing.c2b_validation_url },
          ].map(({ label, url }) => (
            <div key={label} className="flex items-center gap-2 bg-gray-50 rounded px-2 py-1.5">
              <span className="text-[10px] font-bold text-gray-400 w-6 shrink-0">{label}</span>
              <code className="text-[11px] text-gray-700 flex-1 break-all font-mono">{url}</code>
              <button onClick={() => navigator.clipboard.writeText(url)} className="text-[10px] text-gray-400 hover:text-gray-700 border border-gray-200 rounded px-1.5 py-0.5 shrink-0">Copy</button>
            </div>
          ))}
        </div>
      )}

      {/* Simulate C2B — sandbox only, only when saved and not editing */}
      {isSandbox && existing && !editing && (
        <div className="border-t border-gray-100 pt-3 space-y-2">
          <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Simulate C2B Payment</div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label className="text-xs text-gray-500 mb-1 block">Phone</Label>
              <Input value={simPhone} onChange={(e) => setSimPhone(e.target.value)} placeholder="254708374149" className="text-xs h-8" />
            </div>
            <div>
              <Label className="text-xs text-gray-500 mb-1 block">Amount (KES)</Label>
              <Input value={simAmount} onChange={(e) => setSimAmount(e.target.value)} placeholder="100" className="text-xs h-8" />
            </div>
            <div>
              <Label className="text-xs text-gray-500 mb-1 block">Bill Ref</Label>
              <Input value={simRef} onChange={(e) => setSimRef(e.target.value)} placeholder="TestPayment" className="text-xs h-8" />
            </div>
          </div>
          <Button
            size="sm" variant="outline"
            disabled={simulate.isPending}
            onClick={async () => {
              try {
                await simulate.mutateAsync({ phone: simPhone, amount: Number(simAmount), bill_ref: simRef })
                setMsg({ ok: true, text: 'Simulated — check Incoming Payments in POS.' })
              } catch (err: unknown) {
                const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
                setMsg({ ok: false, text: detail ?? 'Simulation failed.' })
              }
            }}
          >
            {simulate.isPending && <Loader2 size={11} className="animate-spin mr-1" />}
            Send Test Payment
          </Button>
        </div>
      )}

      {/* Form */}
      {(!existing || editing) && (
        <div className="space-y-2.5">
          <div>
            <Label className="text-xs text-gray-500 mb-1 block">Business Shortcode *</Label>
            <Input value={shortcode} onChange={(e) => setShortcode(e.target.value)} placeholder={isSandbox ? '174379' : 'Your paybill/till'} />
          </div>
          {[
            { label: 'Consumer Key', val: consumerKey, set: setKey, masked: existing?.consumer_key_masked },
            { label: 'Consumer Secret', val: consumerSecret, set: setSecret, masked: existing?.consumer_secret_masked },
            { label: 'Lipa na M-Pesa Passkey', val: passkey, set: setPasskey, masked: existing?.passkey_masked },
          ].map(({ label, val, set, masked }) => (
            <div key={label}>
              <Label className="text-xs text-gray-500 mb-1 block">{label} *{existing && <span className="text-gray-400 font-normal"> (blank = keep current)</span>}</Label>
              <Input type="password" value={val} onChange={(e) => set(e.target.value)} placeholder={masked ?? 'Paste from Daraja portal'} autoComplete="off" />
            </div>
          ))}
          <div>
            <Label className="text-xs text-gray-500 mb-1 block">Callback URL override <span className="text-gray-400 font-normal">(optional — for ngrok / custom domain)</span></Label>
            <Input value={callbackUrl} onChange={(e) => setCallback(e.target.value)} placeholder={autoStkUrl} />
          </div>
          <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Auto-generated callback URLs</div>
          {[
            { label: 'STK',          url: (callbackUrl || autoStkUrl).replace('/stk', '/stk') },
            { label: 'C2B Confirm',  url: autoC2bUrl + '/confirm' },
            { label: 'C2B Validate', url: autoC2bUrl + '/validate' },
          ].map(({ label, url }) => (
            <div key={label} className="flex items-center gap-2 bg-gray-50 rounded px-2 py-1.5">
              <span className="text-[10px] font-bold text-gray-400 w-6 shrink-0">{label}</span>
              <code className="text-[11px] text-gray-700 flex-1 break-all font-mono">{url}</code>
              <button onClick={() => navigator.clipboard.writeText(url)} className="text-[10px] text-gray-400 hover:text-gray-700 border border-gray-200 rounded px-1.5 py-0.5 shrink-0">Copy</button>
            </div>
          ))}
          <div className="flex gap-2 pt-1">
            {existing && <Button size="sm" variant="outline" onClick={() => { setEditing(false); setMsg(null) }}>Cancel</Button>}
            <Button size="sm" onClick={handleSave} disabled={save.isPending} className="flex items-center gap-1.5">
              {save.isPending && <Loader2 size={12} className="animate-spin" />}
              {existing ? 'Update' : 'Save Credentials'}
            </Button>
          </div>
        </div>
      )}

      {msg && <p className={`text-xs ${msg.ok ? 'text-green-600' : 'text-red-500'}`}>{msg.text}</p>}
    </div>
  )
}

function StkBadge() {
  const { data: creds = [], isLoading } = useMpesaCredentials()
  if (isLoading) return null
  const live = creds.find((c) => c.is_live)
  return live
    ? <span className="text-[10px] font-semibold text-green-700 bg-green-50 px-1.5 py-0.5 rounded-full">Ready{live.environment === 'sandbox' ? ' (test mode)' : ''}</span>
    : <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded-full">Needs setup — add M-Pesa keys below</span>
}

function MpesaCredentialsSection() {
  const { data: allCreds = [], isLoading } = useMpesaCredentials()
  const { data: orgInfo } = useOrgInfo()
  const orgSlug = orgInfo?.slug ?? 'your-org'
  const setLive = useSetLiveMpesaEnvironment()
  const testKeys = useTestMpesaCredentials()
  const [tab, setTab] = useState<'sandbox' | 'production'>('sandbox')

  if (isLoading) return null

  const sandbox    = allCreds.find((c) => c.environment === 'sandbox')
  const production = allCreds.find((c) => c.environment === 'production')
  const liveEnv: 'sandbox' | 'production' | null =
    sandbox?.is_live ? 'sandbox' : production?.is_live ? 'production' : null

  const ENVS: { id: 'sandbox' | 'production'; label: string; existing: MpesaCredentialsOut | undefined }[] = [
    { id: 'sandbox',    label: 'Sandbox',    existing: sandbox },
    { id: 'production', label: 'Production', existing: production },
  ]

  return (
    <Section title="M-Pesa Daraja API">
      <p className="text-xs text-gray-400 -mt-1 mb-3">
        Configure each environment independently, then choose which one is live.
      </p>

      {liveEnv === 'production' ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 mb-4 text-xs text-red-800">
          <strong>Real money.</strong> Production is live, so customers are charged for real.
        </div>
      ) : liveEnv === 'sandbox' ? (
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 mb-4 text-xs text-gray-600">
          <strong>Test mode.</strong> Sandbox is live, so no real money moves. Switch to Production when you are ready to take real payments.
        </div>
      ) : (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 mb-4 text-xs text-amber-800">
          <strong>Not live yet.</strong> Add credentials for an environment, then press Make live on its tab.
        </div>
      )}

      <div className="flex gap-4 border-b border-gray-200 mb-3">
        {ENVS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`pb-2 -mb-px text-sm font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === id ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-400 hover:text-gray-600'
            }`}
          >
            {label}
            {liveEnv === id && <span className="w-1.5 h-1.5 rounded-full bg-green-500" />}
          </button>
        ))}
      </div>

      {(() => {
        const cur = tab === 'sandbox' ? sandbox : production
        if (!cur) return null
        return (
          <div className="flex items-center justify-between mb-3">
            {liveEnv === tab
              ? <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-700"><span className="w-2 h-2 rounded-full bg-green-500" />Live now</span>
              : <span className="text-xs text-gray-400">Not live</span>}
            <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={testKeys.isPending}
              onClick={() => testKeys.mutate(tab, {
                onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
                onError: (e) => toast.error(apiErrorText(e, 'Could not test the keys')),
              })}
            >
              {testKeys.isPending ? 'Testing…' : 'Test connection'}
            </Button>
            {liveEnv !== tab && (
              <Button
                size="sm"
                variant={tab === 'production' ? 'default' : 'outline'}
                disabled={setLive.isPending}
                onClick={() => {
                  if (tab === 'production' && !confirm('Make Production live? Customers will be charged real money.')) return
                  setLive.mutate(tab)
                }}
              >
                Make {tab === 'production' ? 'Production' : 'Sandbox'} live
              </Button>
            )}
            </div>
          </div>
        )
      })()}

      {tab === 'sandbox'
        ? <EnvCredPanel env="sandbox"    existing={sandbox}    orgSlug={orgSlug} />
        : <EnvCredPanel env="production" existing={production} orgSlug={orgSlug} />}
    </Section>
  )
}

// ── Paystack credentials section ──────────────────────────────────────────────

function PaystackCredentialsSection() {
  const { data: creds, isLoading } = usePaystackCredentials()
  const save   = useSavePaystackCredentials()
  const remove = useDeletePaystackCredentials()

  const [publicKey,  setPublicKey]  = useState(creds?.public_key ?? '')
  const [secretKey,  setSecretKey]  = useState('')
  const [isLive,     setIsLive]     = useState(creds?.is_live ?? false)
  const [editing,    setEditing]    = useState(!creds)
  const [msg,        setMsg]        = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (creds && !editing) {
      setPublicKey(creds.public_key)
      setIsLive(creds.is_live)
      setSecretKey('')
    }
  }, [creds, editing])

  if (isLoading) return null

  const handleSave = async () => {
    if (!publicKey.trim().startsWith('pk_')) { setMsg({ ok: false, text: 'Public key must start with pk_test_ or pk_live_' }); return }
    if (!creds && !secretKey.trim().startsWith('sk_')) { setMsg({ ok: false, text: 'Secret key must start with sk_test_ or sk_live_' }); return }
    try {
      await save.mutateAsync({ public_key: publicKey.trim(), secret_key: secretKey.trim() || '(unchanged)', is_live: isLive })
      setMsg({ ok: true, text: 'Paystack credentials saved.' })
      setEditing(false)
    } catch { setMsg({ ok: false, text: 'Failed to save credentials.' }) }
  }

  return (
    <Section title="Paystack API">
      <p className="text-xs text-gray-400 -mt-1 mb-3">
        Powers card payments and M-Pesa STK Push via Paystack. Get your keys from{' '}
        <span className="font-mono text-[11px]">dashboard.paystack.com</span>.
      </p>
      <div className={`rounded-lg border p-4 space-y-3 ${creds?.is_active ? 'border-green-300 ring-1 ring-green-200' : 'border-gray-200'}`}>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-gray-900">
              {creds ? (creds.is_live ? 'Live Mode' : 'Test Mode') : 'Not configured'}
            </div>
            {creds && <div className="text-xs text-gray-400">pk: {creds.public_key}</div>}
          </div>
          <div className="flex gap-2">
            {creds && !editing && (
              <>
                <Button size="sm" variant="outline" onClick={() => { setEditing(true); setMsg(null) }}>Edit</Button>
                <Button size="sm" variant="destructive" onClick={async () => { if (!confirm('Remove Paystack credentials?')) return; await remove.mutateAsync(); setEditing(true); setMsg(null) }} disabled={remove.isPending}>Remove</Button>
              </>
            )}
          </div>
        </div>

        {editing && (
          <div className="space-y-3 pt-2 border-t border-gray-100">
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-gray-700">Mode</span>
              <div className="flex gap-1 p-0.5 bg-gray-100 rounded-md">
                <button onClick={() => setIsLive(false)} className={`px-3 py-1 text-xs rounded transition-colors ${!isLive ? 'bg-white shadow-sm font-semibold' : 'text-gray-500'}`}>Test</button>
                <button onClick={() => setIsLive(true)} className={`px-3 py-1 text-xs rounded transition-colors ${isLive ? 'bg-white shadow-sm font-semibold text-amber-700' : 'text-gray-500'}`}>Live</button>
              </div>
            </div>
            <div>
              <Label className="mb-1 block text-xs">Public Key</Label>
              <Input value={publicKey} onChange={(e) => setPublicKey(e.target.value)} placeholder="pk_test_..." className="font-mono text-xs" />
            </div>
            <div>
              <Label className="mb-1 block text-xs">Secret Key {creds && <span className="text-gray-400">(leave blank to keep existing)</span>}</Label>
              <Input type="password" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} placeholder={creds ? '(unchanged)' : 'sk_test_...'} className="font-mono text-xs" />
            </div>
            {msg && <p className={`text-xs ${msg.ok ? 'text-green-600' : 'text-red-500'}`}>{msg.text}</p>}
            <div className="flex gap-2">
              {creds && <Button size="sm" variant="outline" onClick={() => { setEditing(false); setMsg(null) }}>Cancel</Button>}
              <Button size="sm" onClick={handleSave} disabled={save.isPending}>Save</Button>
            </div>
            {isLive && <p className="text-xs text-amber-700">Live mode — real card charges will be processed.</p>}
          </div>
        )}

        {creds && !editing && (
          <p className="text-xs text-gray-400">
            {creds.is_live ? 'Live payments — real money. Verify webhook is configured at dashboard.paystack.com.' : 'Test only — no real money charged.'}
          </p>
        )}
      </div>
    </Section>
  )
}

// ── Payments tab ──────────────────────────────────────────────────────────────

function PaymentsTab() {
  const { settings, update } = useSettingsStore()
  const flags = useFeatureFlags()
  const { user } = useAuthStore()
  const patch = (k: keyof SettingsType, v: boolean) => update({ [k]: v })

  return (
    <div className="p-4 sm:p-6 max-w-2xl">
      <Section title="Payment Methods">
        <Toggle label="Cash" sub="Accept cash payments" value={settings.cash} onChange={(v) => patch('cash', v)} />
        <Toggle label="M-Pesa Manual" sub="Customer sends M-Pesa, cashier enters the reference code" value={settings.mpesaManual} onChange={(v) => { patch('mpesaManual', v); patch('mpesa', v || settings.mpesaStk) }} locked={flags.mpesa_manual === false} />
        <Toggle label="M-Pesa STK Push" sub="Trigger a payment prompt on the customer's phone" value={settings.mpesaStk} onChange={(v) => { patch('mpesaStk', v); patch('mpesa', v || settings.mpesaManual) }} locked={flags.mpesa_stk === false} badge={user?.role === 'admin' && settings.mpesaStk && flags.mpesa_stk !== false ? <StkBadge /> : undefined} />
        <Toggle label="Credit Sales" sub="Allow sales on credit with debt tracking" value={settings.credit} onChange={(v) => patch('credit', v)} locked={flags.credit_system === false} />
        <Toggle label="Other Methods" sub="Bank transfer, card, etc." value={settings.other} onChange={(v) => patch('other', v)} />
        <Toggle label="Split Payments" sub="Allow part-cash, part-M-Pesa" value={(settings.mpesaManual || settings.mpesaStk) && settings.cash} onChange={() => {}} />
      </Section>
      {user?.role === 'admin' && (settings.mpesaManual || settings.mpesaStk) && <MpesaCredentialsSection />}
      {user?.role === 'admin' && <PaystackCredentialsSection />}
    </div>
  )
}

// ── Permissions tab ───────────────────────────────────────────────────────────

const PERMISSION_LABELS: Record<string, { label: string; desc: string }> = {
  edit_prices:       { label: 'Edit Prices',        desc: 'Change product selling price' },
  view_reports:      { label: 'View Reports',        desc: 'Access sales & inventory reports' },
  delete_sales:      { label: 'Delete Sales',        desc: 'Void or delete orders' },
  manage_users:      { label: 'Manage Users',        desc: 'Create, edit and deactivate users' },
  apply_discounts:   { label: 'Apply Discounts',     desc: 'Give item or cart discounts at POS' },
  manage_inventory:  { label: 'Manage Inventory',    desc: 'Adjust stock levels & receive orders' },
  process_sales:     { label: 'Process Sales',       desc: 'Create and complete sales transactions' },
}
const ROLE_LABELS: Record<string, string> = { cashier: 'Cashier', manager: 'Manager', stock: 'Stock' }

function PermissionsTab() {
  const { user } = useAuthStore()
  const { data, isLoading } = usePermissions()
  const updatePerms = useUpdatePermissions()
  const [local, setLocal] = useState<Record<string, Record<string, boolean>> | null>(null)
  const [saved, setSaved] = useState(false)

  if (user?.role !== 'admin') {
    return (
      <div className="p-6 text-sm text-gray-400 text-center mt-10">
        Only admins can manage role permissions.
      </div>
    )
  }

  const perms = local ?? data?.permissions ?? {}

  const toggle = (role: string, perm: string) => {
    const base = local ?? data?.permissions ?? {}
    setLocal({ ...base, [role]: { ...(base[role] ?? {}), [perm]: !(base[role]?.[perm] ?? false) } })
    setSaved(false)
  }

  const handleSave = async () => {
    if (!local) return
    await updatePerms.mutateAsync(local)
    setLocal(null); setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const saveAction = local ? (
    <Button size="sm" onClick={handleSave} disabled={updatePerms.isPending}>
      {updatePerms.isPending && <Loader2 size={11} className="animate-spin mr-1" />}Save
    </Button>
  ) : saved ? (
    <span className="text-xs text-green-600 flex items-center gap-1"><CheckCircle2 size={12} />Saved</span>
  ) : null

  const setPosPerm = (perm: string, value: boolean) => {
    const base = local ?? data?.permissions ?? {}
    setLocal({ ...base, pos: { ...(base.pos ?? {}), [perm]: value } })
    setSaved(false)
  }

  return (
    <div className="p-4 sm:p-6 max-w-2xl">
      <Section title="Role Permissions" action={saveAction}>
        {isLoading ? <Loader2 size={14} className="animate-spin text-gray-400" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[360px]">
              <thead>
                <tr>
                  <th className="text-left text-xs text-gray-500 pb-3 pr-4 font-semibold">Permission</th>
                  {Object.keys(ROLE_LABELS).map(role => (
                    <th key={role} className="text-center text-xs text-gray-500 pb-3 px-4 font-semibold">{ROLE_LABELS[role]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(PERMISSION_LABELS).map(([perm, { label, desc }]) => (
                  <tr key={perm} className="border-t border-gray-100">
                    <td className="py-3 pr-4">
                      <div className="text-sm font-medium text-gray-900">{label}</div>
                      <div className="text-xs text-gray-400">{desc}</div>
                    </td>
                    {Object.keys(ROLE_LABELS).map(role => {
                      const enabled = perms[role]?.[perm] ?? false
                      return (
                        <td key={role} className="py-3 px-4 text-center">
                          <button
                            onClick={() => toggle(role, perm)}
                            className={`rounded-full relative transition-colors inline-block ${enabled ? 'bg-gray-900' : 'bg-gray-200'}`}
                            style={{ width: 40, height: 22 }}
                          >
                            <div className={`w-4 h-4 rounded-full bg-white absolute top-[3px] transition-all ${enabled ? 'left-[21px]' : 'left-[3px]'}`} />
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-gray-400 mt-3">Admins always have all permissions regardless of these settings.</p>
          </div>
        )}
      </Section>

      <Section title="Discount Controls" action={saveAction}>
        <Toggle
          label="Allow cashier discount"
          sub="Cashiers can apply discounts at the POS"
          value={perms?.pos?.allow_cashier_discount !== false}
          onChange={(v) => setPosPerm('allow_cashier_discount', v)}
        />
        <Toggle
          label="Require manager PIN for large discounts"
          sub="Discounts above 10% require manager or admin approval"
          value={perms?.pos?.require_manager_pin !== false}
          onChange={(v) => setPosPerm('require_manager_pin', v)}
        />
      </Section>
    </div>
  )
}

// ── Plan tab ──────────────────────────────────────────────────────────────────

function UsageBar({ label, current, max }: { label: string; current: number; max: number | null }) {
  const unlimited = max === null || max < 0
  const pct = unlimited ? 0 : Math.min(100, Math.round((current / max) * 100))
  const full = !unlimited && current >= (max as number)
  const color = full || pct >= 90 ? 'bg-amber-500' : pct >= 70 ? 'bg-amber-400' : 'bg-gray-900'
  return (
    <div className="mb-3">
      <div className="flex justify-between text-xs mb-1">
        <span className="text-gray-500">{label}</span>
        <span className="font-medium">
          {full && <span className="text-amber-700 font-semibold mr-2">Limit reached</span>}
          {unlimited ? `${current} / Unlimited` : `${current} / ${max}`}
        </span>
      </div>
      <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${unlimited ? 20 : pct}%` }} />
      </div>
    </div>
  )
}

const PLAN_ORDER = ['free', 'starter', 'growth', 'business', 'enterprise']

// ── Upgrade Modal ──────────────────────────────────────────────────────────────

type UpgradeStep = 'idle' | 'waiting' | 'polling' | 'success' | 'failed' | 'timed_out'

const POLL_TIMEOUT_SECS = 120

function UpgradeModal({ plan, isDowngrade, onClose }: { plan: ApiPlanInfo; isDowngrade: boolean; onClose: () => void }) {
  const [billing, setBilling] = useState<'monthly' | 'annual'>('monthly')
  const [phone, setPhone] = useState('')
  const [step, setStep] = useState<UpgradeStep>('idle')
  const [initiated, setInitiated] = useState<UpgradeInitiated | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [elapsed, setElapsed] = useState(0)

  const upgrade = useUpgradeSubscription()
  const queryStatus = useQueryUpgradeStatus()
  const { data: billingCfg } = useBillingConfig()
  const paystackCheckout = usePaystackCheckout()
  const verifyPaystack = useVerifyPaystack()
  const [psRef, setPsRef] = useState<string | null>(null)
  const [psStarting, setPsStarting] = useState(false)
  const amount = billing === 'annual' ? plan.price_annual : plan.price_monthly

  const pollEnabled = step === 'polling' && !!initiated && !psRef
  const { data: stkStatus } = useStkStatus(initiated?.checkout_request_id ?? null, pollEnabled)

  // Elapsed timer while polling
  useEffect(() => {
    if (step !== 'polling') { setElapsed(0); return }
    const t = window.setInterval(() => setElapsed((e) => e + 1), 1000)
    return () => clearInterval(t)
  }, [step])

  // Timeout after POLL_TIMEOUT_SECS
  useEffect(() => {
    // Paystack checkout takes longer (card entry, 3DS), so it gets a 10-minute window.
    const limit = psRef ? 600 : POLL_TIMEOUT_SECS
    if (step === 'polling' && elapsed >= limit) setStep('timed_out')
  }, [elapsed, step, psRef])

  // React to callback-based poll result
  useEffect(() => {
    if (step !== 'polling' || !stkStatus) return
    if (stkStatus.status === 'completed') {
      setStep('success')
    } else if (stkStatus.status === 'failed' || stkStatus.status === 'cancelled' || stkStatus.status === 'timeout') {
      setStep('failed')
      setErrorMsg(stkStatus.result_desc ?? 'Payment failed. Please try again.')
    }
  }, [stkStatus, step])

  // Paystack: after the checkout page is opened, poll our server until the payment is confirmed.
  useEffect(() => {
    if (!psRef || step !== 'polling') return
    let stop = false
    const tick = async () => {
      try {
        const r = await verifyPaystack.mutateAsync(psRef)
        if (stop) return
        if (r.result === 'activated' || r.result === 'already_applied') setStep('success')
        else if (r.result === 'failed') {
          // Paystack lets the customer retry on the same checkout page, so keep watching.
          setErrorMsg('That payment was declined. You can try another card on the Paystack page.')
        }
      } catch { /* keep polling; the server verifies with Paystack each time */ }
    }
    const t = window.setInterval(tick, 4000)
    return () => { stop = true; clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [psRef, step])

  async function handlePaystack() {
    setErrorMsg('')
    setPsStarting(true)
    try {
      const r = await paystackCheckout.mutateAsync({ plan_slug: plan.slug, interval: billing })
      try {
        if ('__TAURI_INTERNALS__' in window) {
          const { open } = await import('@tauri-apps/plugin-shell')
          await open(r.authorization_url)
        } else {
          window.open(r.authorization_url, '_blank', 'noopener')
        }
      } catch {
        // Browser could not be opened automatically: keep going, the user can open the link by hand.
        setErrorMsg(`Open this link to pay: ${r.authorization_url}`)
      }
      setPsRef(r.reference)
      setStep('polling')
    } catch (e: unknown) {
      const err = e as { code?: string; response?: { data?: { detail?: string } } }
      setErrorMsg(
        err.code === 'ECONNABORTED'
          ? 'Payment provider took too long to respond. Please try again.'
          : apiErrorText(err, 'Could not start payment.')
      )
      setStep('idle')
    } finally {
      setPsStarting(false)
    }
  }

  async function handleCheckStatus() {
    if (psRef) {
      try {
        const r = await verifyPaystack.mutateAsync(psRef)
        if (r.result === 'activated' || r.result === 'already_applied') setStep('success')
        else if (r.result === 'failed') {
          setErrorMsg('The payment was declined. Please try another card or M-Pesa.')
          setPsRef(null)
          setStep('idle')
        } else setErrorMsg('Payment not confirmed yet. If you paid, wait a minute and try again.')
      } catch {
        setErrorMsg('Could not confirm the payment. Please try again.')
      }
      return
    }
    if (!initiated) return
    try {
      const result = await queryStatus.mutateAsync(initiated.checkout_request_id)
      if (result.status === 'completed') setStep('success')
      else if (result.status === 'failed') { setStep('failed'); setErrorMsg(result.result_desc ?? 'Payment failed.') }
      else setErrorMsg('Payment still processing — try again in a moment.')
    } catch {
      setErrorMsg('Could not reach M-Pesa. Please try again.')
    }
  }

  async function handlePay() {
    if (!phone.trim()) return
    setErrorMsg('')
    setStep('waiting')
    try {
      const result = await upgrade.mutateAsync({ plan_slug: plan.slug, billing_interval: billing, phone: phone.trim() })
      setInitiated(result)
      setStep('polling')
    } catch (e: unknown) {
      const msg = apiErrorText(e, 'Failed to initiate payment.')
      setErrorMsg(msg)
      setStep('idle')
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 relative">
        <button onClick={onClose} className="absolute top-4 right-4 text-gray-400 hover:text-gray-700">
          <X size={18} />
        </button>

        {step === 'success' ? (
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <CheckCircle2 size={48} className="text-green-500" />
            <div>
              <div className="font-bold text-lg text-gray-900">Payment Successful!</div>
              <div className="text-sm text-gray-500 mt-1">
                You have {isDowngrade ? 'switched to' : 'upgraded to'} the <span className="font-semibold">{plan.name}</span> plan.
              </div>
            </div>
            <button onClick={onClose} className="mt-2 w-full py-2.5 bg-gray-900 text-white rounded-xl text-sm font-bold hover:bg-gray-700 transition-colors">
              Done
            </button>
          </div>
        ) : step === 'polling' ? (
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <Loader2 size={40} className="text-amber-500 animate-spin" />
            <div>
              <div className="font-bold text-base text-gray-900">Waiting for payment…</div>
              <div className="text-sm text-gray-500 mt-1">
                {psRef ? 'Complete the payment in the Paystack page that opened in your browser. This window updates by itself.' : `Check your phone (${phone}) and enter your M-Pesa PIN.`}
              </div>
            </div>
            {errorMsg && psRef && (
              <div className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 w-full break-words">{errorMsg}</div>
            )}
            <div className="text-xs text-gray-400">KES {amount.toLocaleString()} · {billing}</div>
            <div className="w-full bg-gray-100 rounded-full h-1 overflow-hidden">
              <div
                className="h-full bg-amber-400 rounded-full transition-all"
                style={{ width: `${Math.min(100, (elapsed / (psRef ? 600 : POLL_TIMEOUT_SECS)) * 100)}%` }}
              />
            </div>
            <div className="text-[11px] text-gray-400">{(psRef ? 600 : POLL_TIMEOUT_SECS) - elapsed}s remaining</div>
          </div>

        ) : step === 'timed_out' ? (
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <div className="w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center">
              <Loader2 size={24} className="text-amber-500" />
            </div>
            <div>
              <div className="font-bold text-base text-gray-900">No confirmation yet</div>
              <div className="text-sm text-gray-500 mt-1">
                We haven't received a response from M-Pesa. If you completed the prompt, tap <strong>Check Status</strong> to confirm.
              </div>
            </div>
            {errorMsg && <div className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 w-full">{errorMsg}</div>}
            <div className="flex flex-col gap-2 w-full mt-1">
              <button
                onClick={handleCheckStatus}
                disabled={queryStatus.isPending}
                className="w-full py-2.5 bg-gray-900 text-white rounded-xl text-sm font-bold hover:bg-gray-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
              >
                {queryStatus.isPending ? <><Loader2 size={14} className="animate-spin" /> Checking…</> : 'Check Status'}
              </button>
              <button
                onClick={() => { setStep('idle'); setInitiated(null); setErrorMsg('') }}
                className="w-full py-2 text-sm text-gray-500 hover:text-gray-700 transition-colors"
              >
                Try Again
              </button>
            </div>
          </div>

        ) : (
          <>
            <div className="mb-4">
              <div className="font-bold text-lg text-gray-900">{isDowngrade ? 'Downgrade to' : 'Subscribe to'} {plan.name}</div>
              <div className="text-xs text-gray-500 mt-0.5">
                {isDowngrade ? 'New limits apply immediately after payment.' : 'Choose how often you want to pay.'}
              </div>
            </div>

            {/* Billing interval cards */}
            <div className="grid grid-cols-2 gap-2 mb-4">
              {(['monthly', 'annual'] as const).map((iv) => {
                const price = iv === 'annual' ? plan.price_annual : plan.price_monthly
                const saving = Math.round(100 - (plan.price_annual / (plan.price_monthly * 12)) * 100)
                const selected = billing === iv
                return (
                  <button
                    key={iv}
                    type="button"
                    onClick={() => setBilling(iv)}
                    className={cn(
                      'relative text-left rounded-xl border-2 px-3 py-3 transition-colors',
                      selected ? 'border-gray-900 bg-gray-50' : 'border-gray-200 hover:border-gray-300'
                    )}
                  >
                    {iv === 'annual' && saving > 0 && (
                      <span className="absolute -top-2 right-2 text-[10px] font-bold bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full">
                        Save {saving}%
                      </span>
                    )}
                    <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">{iv}</div>
                    <div className="text-lg font-extrabold text-gray-900 leading-tight mt-0.5">KES {price.toLocaleString()}</div>
                    <div className="text-[11px] text-gray-400">
                      {iv === 'annual' ? `about KES ${Math.round(plan.price_annual / 12).toLocaleString()} / month` : 'per month'}
                    </div>
                  </button>
                )
              })}
            </div>

            {errorMsg && (
              <div className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-3 break-words">{errorMsg}</div>
            )}

            {billingCfg?.paystack_enabled && !isDowngrade && (
              <>
                <button
                  onClick={handlePaystack}
                  disabled={step === 'waiting' || psStarting}
                  className="w-full py-3 bg-gray-900 text-white rounded-xl text-sm font-bold hover:bg-gray-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
                >
                  {psStarting
                    ? <><Loader2 size={14} className="animate-spin" /> Opening Paystack…</>
                    : `Pay KES ${amount.toLocaleString()} by card or M-Pesa`}
                </button>
                <div className="text-[11px] text-gray-400 text-center mt-1.5 mb-3">Secure checkout by Paystack</div>

                <div className="flex items-center gap-3 my-3 text-[11px] text-gray-400">
                  <div className="flex-1 h-px bg-gray-200" /> or get an M-Pesa prompt on your phone <div className="flex-1 h-px bg-gray-200" />
                </div>
              </>
            )}

            {/* M-Pesa STK prompt */}
            <div className="mb-2">
              <Label htmlFor="upgrade-phone" className="text-xs font-semibold text-gray-700 mb-1 block">M-Pesa phone number</Label>
              <Input
                id="upgrade-phone"
                type="tel"
                placeholder="07XX XXX XXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="text-sm"
              />
            </div>
            <button
              onClick={handlePay}
              disabled={!phone.trim() || step === 'waiting' || psStarting}
              className={cn(
                'w-full py-2.5 rounded-xl text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2',
                billingCfg?.paystack_enabled && !isDowngrade
                  ? 'border border-gray-300 text-gray-800 hover:bg-gray-50'
                  : 'bg-gray-900 text-white hover:bg-gray-700'
              )}
            >
              {step === 'waiting' ? <><Loader2 size={14} className="animate-spin" /> Sending prompt…</> : `Send M-Pesa prompt for KES ${amount.toLocaleString()}`}
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  )
}

function PlanCollapsible({ title, defaultOpen = true, forceOpen = 0, id, children }: {
  title: string; defaultOpen?: boolean; forceOpen?: number; id?: string; children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => { if (forceOpen > 0) setOpen(true) }, [forceOpen])
  return (
    <div id={id} className="bg-white border border-gray-200 rounded-xl mb-4 overflow-hidden scroll-mt-4">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-gray-50 transition-colors"
      >
        <span className="font-bold text-sm text-gray-900">{title}</span>
        <ChevronRight size={15} className={`text-gray-400 transition-transform duration-200 ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && <div className="px-5 pb-5 border-t border-gray-100 pt-4">{children}</div>}
    </div>
  )
}

function PlanCard({ plan, isCurrent, currentPlanSlug, onTrial = false }: { plan: ApiPlanInfo; isCurrent: boolean; currentPlanSlug?: string; onTrial?: boolean }) {
  const isEnterprise = plan.slug === 'enterprise'
  const isRecommended = plan.is_recommended && !isCurrent
  const [showModal, setShowModal] = useState(false)

  const currentIdx = PLAN_ORDER.indexOf(currentPlanSlug ?? '')
  const thisIdx = PLAN_ORDER.indexOf(plan.slug)
  const isDowngrade = currentIdx > -1 && thisIdx > -1 && thisIdx < currentIdx

  return (
    <div className={cn(
      'rounded-xl border-2 p-4 flex flex-col gap-3 transition-all',
      isCurrent     ? 'border-gray-900 bg-gray-50'
      : isRecommended ? 'border-amber-400 bg-amber-50'
      : 'border-gray-200 bg-white hover:border-gray-300'
    )}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-sm text-gray-900">{plan.name}</span>
          {isRecommended && (
            <span className="flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">
              <Star size={9} className="fill-amber-500" /> Recommended
            </span>
          )}
        </div>
        {isCurrent && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-900 text-white">Current</span>
        )}
      </div>

      <div>
        {isEnterprise ? (
          <span className="text-base font-bold text-gray-900">Custom pricing</span>
        ) : plan.price_monthly === 0 ? (
          <span className="text-base font-bold text-gray-900">Free</span>
        ) : (
          <>
            <div className="flex items-baseline gap-0.5">
              <span className="text-xl font-extrabold text-gray-900">KES {plan.price_monthly.toLocaleString()}</span>
              <span className="text-xs text-gray-400">/mo</span>
            </div>
            {plan.price_annual > 0 && (
              <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                KES {plan.price_annual.toLocaleString()}/yr · save {Math.round(100 - (plan.price_annual / (plan.price_monthly * 12)) * 100)}%
              </div>
            )}
          </>
        )}
      </div>

      <div className="grid grid-cols-3 gap-1 py-2.5 border-y border-gray-100">
        {[{ label: 'Branches', value: plan.max_branches }, { label: 'Users', value: plan.max_users }, { label: 'Products', value: plan.max_products }].map(({ label, value }) => (
          <div key={label} className="text-center">
            <div className="text-sm font-bold text-gray-900">
              {label === 'Branches' && value === 1 ? 'Single' : (value === null || value < 0) ? '∞' : value.toLocaleString()}
            </div>
            <div className="text-[10px] text-gray-400 mt-0.5">{label}</div>
          </div>
        ))}
      </div>

      {plan.features.length > 0 && (
        <ul className="space-y-1.5">
          {plan.features.map((feat) => (
            <li key={feat} className="flex items-center gap-1.5 text-xs text-gray-600">
              <CheckCircle2 size={11} className="text-amber-500 shrink-0" />{feat}
            </li>
          ))}
        </ul>
      )}

      {/* A shop on a free trial of this plan must be able to start paying for it. */}
      {isCurrent && onTrial && plan.price_monthly > 0 && (
        <button
          onClick={() => setShowModal(true)}
          className="mt-auto w-full py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white transition-colors"
        >
          Subscribe to {plan.name}
        </button>
      )}

      {!isCurrent && (
        <button
          onClick={() => isEnterprise ? window.open('mailto:sales@fazilabs.com') : setShowModal(true)}
          className={cn(
            'mt-auto w-full py-2 rounded-lg text-xs font-bold transition-colors',
            isDowngrade
              ? 'text-gray-600 border border-gray-300 hover:bg-gray-100'
              : isRecommended
                ? 'bg-amber-500 hover:bg-amber-600 text-white'
                : 'bg-gray-900 hover:bg-gray-700 text-white'
          )}
        >
          {isEnterprise ? 'Contact Sales' : isDowngrade ? `Downgrade to ${plan.name}` : `Upgrade to ${plan.name}`}
        </button>
      )}

      {showModal && (
        <UpgradeModal plan={plan} isDowngrade={isDowngrade} onClose={() => setShowModal(false)} />
      )}
    </div>
  )
}

function PlanTab() {
  const { data: sub, isLoading } = useSubscription()
  const { data: invoices = [] } = useMyInvoices()
  const [plansSignal, setPlansSignal] = useState(0)
  const flags = useFeatureFlags()
  const featureGroups = [...new Set(FEATURE_CATALOG.map((f) => f.group))]

  if (isLoading) {
    return (
      <div className="p-6 flex items-center gap-2 text-sm text-gray-400">
        <Loader2 size={15} className="animate-spin" /> Loading plan info…
      </div>
    )
  }
  if (!sub) return null

  const statusLabel: Record<string, string> = { trial: 'Free Trial', active: 'Active', suspended: 'Suspended', cancelled: 'Cancelled' }
  const statusColor: Record<string, string> = {
    trial: 'bg-amber-100 text-amber-800',
    active: 'bg-green-100 text-green-800',
    suspended: 'bg-red-100 text-red-800',
    cancelled: 'bg-gray-100 text-gray-600',
  }
  const trialEnd = sub.trial_ends_at
    ? new Date(sub.trial_ends_at).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })
    : null
  const currentPlanInfo = sub.available_plans.find((p) => p.is_current)
  const interval = sub.billing_interval === 'annual' ? 'annual' : 'monthly'
  const priceNow = currentPlanInfo ? (interval === 'annual' ? currentPlanInfo.price_annual : currentPlanInfo.price_monthly) : 0
  const renews = sub.renews_at
    ? new Date(sub.renews_at).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })
    : null
  const anyAtLimit = (sub.max_branches > 1 && sub.branch_count >= sub.max_branches) ||
    (sub.max_users > 0 && sub.user_count >= sub.max_users) || (sub.max_products > 0 && sub.active_product_count >= sub.max_products)
  const sortedPlans = [...sub.available_plans].sort(
    (a, b) => PLAN_ORDER.indexOf(a.slug) - PLAN_ORDER.indexOf(b.slug)
  )

  return (
    <div className="p-4 sm:p-6 max-w-2xl">
      {/* Current plan */}
      <PlanCollapsible title="Current Plan">
        <div className="flex items-start justify-between mb-5">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-base text-gray-900">{sub.plan_name} Plan</span>
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${statusColor[sub.status] ?? 'bg-gray-100 text-gray-600'}`}>
                {statusLabel[sub.status] ?? sub.status}
              </span>
            </div>
            {trialEnd && sub.status === 'trial' && (
              <div className="text-xs text-amber-700 mt-1.5 flex items-center gap-1">
                <Zap size={11} /> Trial ends {trialEnd} — upgrade to keep full access
              </div>
            )}
            {priceNow > 0 && sub.status !== 'trial' && (
              <div className="text-xs text-gray-500 mt-1.5">
                <span className="font-semibold text-gray-800">KES {priceNow.toLocaleString()}</span> / {interval === 'annual' ? 'year' : 'month'}
                {renews && sub.status === 'active' && <> · renews {renews}</>}
              </div>
            )}
          </div>
          <button
            onClick={() => { setPlansSignal((n) => n + 1); setTimeout(() => document.getElementById('plan-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) }}
            className={cn('shrink-0 text-xs font-bold rounded-lg px-3 py-2 transition-colors', anyAtLimit ? 'bg-amber-500 hover:bg-amber-600 text-white' : 'border border-gray-300 text-gray-700 hover:bg-gray-50')}
          >
            {anyAtLimit ? 'Upgrade for more' : 'Change plan'}
          </button>
        </div>
        <div className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-3">Usage</div>
        {sub.max_branches === 1
          ? <div className="mb-3 flex justify-between text-xs"><span className="text-gray-500">Branches</span><span className="font-medium">Single business</span></div>
          : <UsageBar label="Branches" current={sub.branch_count} max={sub.max_branches} />
        }
        <UsageBar label="Users" current={sub.user_count} max={sub.max_users} />
        <UsageBar label="Products" current={sub.active_product_count} max={sub.max_products} />
      </PlanCollapsible>

      {/* Included features */}
      <PlanCollapsible title="Included Features">
        {featureGroups.map((group) => (
          <div key={group} className="mb-5 last:mb-0">
            <div className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2.5">{group}</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
              {FEATURE_CATALOG.filter((f) => f.group === group).map((feat) => {
                const enabled = flags[feat.key] === true
                return (
                  <div key={feat.key} className={`flex items-center gap-2 text-xs py-1 ${enabled ? 'text-gray-700' : 'text-gray-400'}`}>
                    {enabled
                      ? <CheckCircle2 size={12} className="text-amber-500 shrink-0" />
                      : <XCircle    size={12} className="text-gray-300 shrink-0" />
                    }
                    {feat.label}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </PlanCollapsible>

      {/* Available plans */}
      <PlanCollapsible id="plan-list" title="Available Plans" defaultOpen={false} forceOpen={plansSignal}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {sortedPlans.map((plan) => (
            <PlanCard key={plan.slug} plan={plan} isCurrent={plan.is_current} currentPlanSlug={sub.current_plan} onTrial={sub.status === 'trial'} />
          ))}
        </div>
      </PlanCollapsible>

      {/* Billing history */}
      <PlanCollapsible title={`Billing History${invoices.length ? ` (${invoices.length})` : ''}`} defaultOpen={false}>
        {invoices.length === 0 ? (
          <p className="text-xs text-gray-400">No invoices yet. They appear here after your first payment.</p>
        ) : (
          <div className="divide-y divide-gray-100">
            {invoices.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-gray-900">{inv.plan_name} · {inv.billing_interval === 'annual' ? 'Annual' : 'Monthly'}</div>
                  <div className="text-gray-400">
                    {new Date(inv.paid_at ?? inv.due_date).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}
                    {inv.invoice_number && ` · ${inv.invoice_number}`}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-semibold text-gray-900">{inv.currency} {Number(inv.amount).toLocaleString()}</div>
                  <span className={cn('inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full',
                    inv.status === 'paid' ? 'bg-green-100 text-green-800' : inv.status === 'open' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600')}>
                    {inv.status === 'paid' ? 'Paid' : inv.status === 'open' ? 'Unpaid' : inv.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </PlanCollapsible>
    </div>
  )
}
// ── Page shell ────────────────────────────────────────────────────────────────

export function SettingsPage() {
  const { user } = useAuthStore()
  const flags = useFeatureFlags()
  const navigate = useNavigate()
  // ?tab=plan deep-links here from the plan-limit dialog
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<TabId>(() => {
    const t = searchParams.get('tab') as TabId | null
    return !isLocalMode && t && ['plan'].includes(t) ? t : 'general'
  })

  const isAdmin = user?.role === 'admin'

  const isManagerOrAbove = isAdmin || user?.role === 'manager'

  const LOCAL_TABS: TabId[] = ['general', 'users', 'expenditures', 'promotions', 'attendance']
  const TABS = ([
    { id: 'general',      label: 'General',        icon: Settings },
    { id: 'payments',     label: 'Payments',        icon: CreditCard,    managerOnly: true },
    { id: 'users',        label: 'Users',           icon: Users,          adminOnly: true },
    { id: 'permissions',  label: 'Permissions',     icon: Shield,         adminOnly: true, hidden: flags.permissions_mgmt === false },
    { id: 'audit',        label: 'Audit Log',       icon: ClipboardList,  adminOnly: true, hidden: flags.audit_logs === false },
    { id: 'plan',         label: 'Plan & Billing',  icon: Sparkles,       adminOnly: true },
    { id: 'etims',        label: 'eTIMS / KRA',     icon: ClipboardList,  managerOnly: true },
    { id: 'expenditures', label: 'Expenditures',    icon: TrendingDown,   managerOnly: true, hidden: flags.expenditure_tracking === false },
    { id: 'promotions',  label: 'Offers',          icon: Tag,            managerOnly: true },
    { id: 'loyalty',      label: 'Loyalty',         icon: Star,           managerOnly: true, hidden: flags.loyalty_program === false },
    { id: 'attendance',   label: 'Attendance',      icon: CalendarClock,  managerOnly: true, hidden: flags.attendance === false },
    { id: 'branches',     label: 'Branches',        icon: Building2,      adminOnly: true, hidden: flags.multi_branch === false },
  ] as { id: TabId; label: string; icon: React.ElementType; adminOnly?: boolean; managerOnly?: boolean; hidden?: boolean }[])
    .filter((t) => !t.hidden && (!t.adminOnly || isAdmin) && (!t.managerOnly || isManagerOrAbove))
    .filter((t) => !isLocalMode || LOCAL_TABS.includes(t.id))

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Mobile: horizontal tab bar */}
      <div className="md:hidden flex overflow-x-auto border-b border-gray-200 bg-white shrink-0">
        {TABS.map((t) => {
          const Icon = t.icon
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                'flex items-center gap-1.5 px-4 py-3 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors shrink-0',
                tab === t.id
                  ? 'border-gray-900 text-gray-900'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              )}
            >
              <Icon size={13} />{t.label}
            </button>
          )
        })}
      </div>

      {/* Desktop: side nav + content */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left nav */}
        <nav className="hidden md:flex flex-col w-48 shrink-0 border-r border-gray-200 bg-white py-4 px-2 gap-0.5 overflow-y-auto">
          <div className="text-[10px] font-bold text-gray-400 uppercase tracking-widest px-3 pb-2">Settings</div>
          {TABS.map((t) => {
            const Icon = t.icon
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  'flex items-center gap-2.5 w-full px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left',
                  tab === t.id
                    ? 'bg-gray-900 text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                )}
              >
                <Icon size={15} className="shrink-0" />
                {t.label}
              </button>
            )
          })}

          <div className="mt-auto pt-4 border-t border-gray-100">
            <button
              onClick={() => navigate('/profile')}
              className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left text-gray-600 hover:bg-gray-100 hover:text-gray-900"
            >
              <UserCircle size={15} className="shrink-0" />
              My Profile
            </button>
          </div>
        </nav>

        {/* Tab content */}
        <div key={tab} className="flex-1 overflow-y-auto animate-page-in">
          {!isLocalMode && !['general', 'expenditures', 'promotions', 'attendance'].includes(tab) && <NeedsInternet what={TABS.find((t) => t.id === tab)?.label} />}
          {tab === 'general'     && <GeneralTab />}
          {tab === 'payments'    && <PaymentsTab />}
          {tab === 'users'       && <UsersPage />}
          {tab === 'permissions' && <PermissionsTab />}
          {tab === 'audit'       && <AuditPage />}
          {tab === 'plan'        && <PlanTab />}
          {tab === 'etims'       && <EtimsTab />}
          {tab === 'expenditures' && <ExpendituresTab />}
          {tab === 'promotions'  && <PromotionsTab />}
          {tab === 'loyalty'     && <LoyaltyTab />}
          {tab === 'attendance'  && <AttendanceTab />}
          {tab === 'branches'    && <BranchesTab />}
        </div>
      </div>
    </div>
  )
}
