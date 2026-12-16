import { useMemo } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { isLocalMode } from '@/lib/local-mode'
import { dayOf as localDayOf, receiptNumber } from '@/lib/localReports'
import { useActiveBranchId } from '@/stores/branch'
import { licenceBusiness } from '@/lib/licence'
import * as LR from '@/lib/localReports'
import { periodRange, dailySeries } from '@/lib/localReports'
import { isTauri } from '@/hooks/useTauri'
import { orQueue, isNoResponse, useOutboxStore } from '@/stores/outbox'
import { useOfflineShiftStore } from '@/stores/offlineShift'
import { useSalesCache, cachedSales } from '@/stores/salesCache'

// Read from local SQLite when standalone (isLocalMode) or when a Tauri build is
// offline — and fall back to local if a network call fails outright — so the
// desktop app keeps showing data with no/poor internet.
async function withOfflineFallback<T>(apiCall: () => Promise<T>, localCall: () => Promise<T>): Promise<T> {
  if (isLocalMode) return localCall()
  if (isTauri && typeof navigator !== 'undefined' && !navigator.onLine) return localCall()
  try {
    return await apiCall()
  } catch (e) {
    const noResponse = !(e as { response?: unknown })?.response
    if (isTauri && noResponse) return localCall()
    throw e
  }
}
import {
  localGetProducts, localCreateProduct, localUpdateProduct, localDeleteProduct,
  localGetCategories, localCreateCategory,
  localGetCustomers, localGetCreditInvoices, localGetCreditPayments, localRecordCreditPayment, localCreateCustomer, localUpdateCustomer,
  localGetOrders, localCommitOrder, localAdjustInventory,
  localCreateExpense, localGetExpenses, localUpdateExpense, localDeleteExpense,
  localUpdateCategory, localDeleteCategory, localVoidOrder, localGetVoids, localSetUnits, localSetVariants,
  localReturnItems, localVerifyPin, localGetSetting, localSetSetting, localGetAudit,
  localClockIn, localSetOpeningFloat, localClockOut, localGetShifts,
  type LocalShift,
  localGetUsers, localCreateUser, localUpdateUser,
  type LocalProduct, type LocalOrder, type LocalCategory, type LocalCustomer, type LocalUser,
} from '@/lib/local-commands'

function compressImage(file: File, maxPx = 1200, quality = 0.82): Promise<File> {
  return new Promise((resolve) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight))
      const w = Math.round(img.naturalWidth * scale)
      const h = Math.round(img.naturalHeight * scale)
      const canvas = document.createElement('canvas')
      canvas.width = w; canvas.height = h
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h)
      canvas.toBlob(
        (blob) => resolve(new File([blob!], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' })),
        'image/jpeg', quality,
      )
    }
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file) }
    img.src = url
  })
}
import type {
  ApiBranch, ApiAttendance, ApiCategory, ApiCustomer, ApiCreditInvoice, ApiCreditPayment, ApiAuditLog,
  ApiInventoryItem, ApiInventoryTransaction, ApiOrder, ApiProduct,
  ApiPurchaseOrder, ApiUser, ApiOrgInfo, ApiSubscriptionInfo, ApiSupplier, ApiStockTransfer,
  ApiPermissions, ApiNotifications, ApiAnalyticsDailyItem, ReorderSuggestion, AgingItem, DashboardData, TokenResponse,
  ApiExpenditure, ApiExpenditureSummary, ApiLoyaltySettings,
  ApiEtimsConfig, ApiEtimsSubmission,
  ApiDailySummary, ApiShiftReport, ApiStockLevel, ApiVoidLog,
  ApiProductUnit, ApiProductVariant, ApiMyInvoice,
} from '@/types/api'

// ── Local-mode adapters ───────────────────────────────────────────────────────

function hashUUID(uuid: string): number {
  let h = 5381
  for (let i = 0; i < uuid.length; i++) {
    h = ((h << 5) + h) ^ uuid.charCodeAt(i)
  }
  return Math.abs(h)
}

// Stock changes still waiting to be sent are added on top of the saved number when it is shown,
// so a sync that pulls the server's older number can never undo them.
function pendingStockDeltas(): Map<number, number> {
  const m = new Map<number, number>()
  for (const op of useOutboxStore.getState().ops) {
    if (op.type !== 'stock.adjust') continue
    const id = Number(op.payload.product_id)
    const q = Number(op.payload.qty_change)
    if (Number.isFinite(id) && Number.isFinite(q)) m.set(id, (m.get(id) ?? 0) + q)
  }
  return m
}

function localProductToApi(p: LocalProduct): ApiProduct {
  const d = pendingStockDeltas()
  const own = d.get(p.id as unknown as number) ?? 0
  const variants: ApiProductVariant[] = p.variants_json ? JSON.parse(p.variants_json) : []
  const vs = variants.map((v) => {
    const dv = d.get(v.id as number)
    return dv ? { ...v, stock_quantity: Math.max(0, Math.round((Number(v.stock_quantity) + dv) * 1000) / 1000) } : v
  })
  return {
    id: p.id, name: p.name, description: null, sku: p.sku, barcode: p.barcode,
    price: p.price, cost: p.cost, category_id: p.category_id, category_name: p.category_name,
    image_url: p.local_image_path ?? p.image_url, unit: p.unit, vat_rate: p.vat_rate,
    expiry_date: null, min_stock: p.min_stock, is_active: p.is_active,
    track_inventory: p.track_inventory,
    stock_quantity: own ? Math.max(0, Math.round((p.stock_quantity + own) * 1000) / 1000) : p.stock_quantity,
    parent_product_id: null, attributes: null, is_variant: false, variant_count: p.variant_count ?? 0,
    variants: vs,
    units: p.units_json ? JSON.parse(p.units_json) : [], created_at: '',
  }
}

function localCategoryToApi(c: LocalCategory): ApiCategory {
  return { id: c.id, org_id: 0, name: c.name, color: null, is_active: true, created_at: '' }
}

function localCustomerToApi(c: LocalCustomer): ApiCustomer {
  return {
    id: c.id, name: c.name, email: c.email, phone: c.phone,
    address: null, notes: null, loyalty_points: 0, total_spent: 0, total_orders: 0,
    credit_balance: c.credit_balance, is_active: true, created_at: '',
  }
}

function localOrderToApi(o: LocalOrder, voids?: Map<string, string | null>): ApiOrder {
  const voided = voids?.has(o.id) ?? false
  return {
    id: hashUUID(o.id), org_id: 0, branch_id: o.branch_id,
    order_number: receiptNumber(o),
    customer_id: o.customer_id, cashier_id: o.cashier_id ?? 0, cashier_name: o.cashier_name,
    status: voided ? 'voided' : 'completed', payment_method: o.payment_method as ApiOrder['payment_method'],
    payment_status: 'paid', subtotal: o.subtotal, tax_amount: o.tax,
    discount_amount: o.discount, total: o.total,
    amount_paid: o.amount_tendered ?? o.total, change_given: o.change_due ?? 0,
    mpesa_ref: null, mpesa_amount: 0,
    cash_amount: o.payment_method === 'cash' ? (o.amount_tendered ?? o.total) : 0,
    credit_customer_name: null, credit_customer_phone: null,
    notes: o.notes, voided_by: null, voided_at: voided ? o.created_at : null, void_reason: voids?.get(o.id) ?? null,
    edited_by: null, edited_at: null,
    items: o.items.map((it, idx) => ({
      id: idx + 1, product_id: it.product_id, product_name: it.name, product_sku: it.sku,
      quantity: it.qty, unit_price: it.price, discount_amount: 0, total: it.subtotal,
      unit_id: null, unit_name: null, conversion_factor: 1,
    })),
    created_at: o.created_at,
  }
}

function localUserToApi(u: LocalUser): ApiUser {
  return {
    id: u.id, org_id: 0, name: u.name, email: null,
    role: u.role as ApiUser['role'], branch_id: null, branch_name: null,
    avatar: null, photo_url: null, is_active: u.is_active, created_at: '',
  }
}

export const FEATURE_CATALOG = [
  { key: 'mpesa_manual',        label: 'M-Pesa Manual Entry',     group: 'Payments',   description: 'Accept M-Pesa with manual reference entry' },
  { key: 'mpesa_stk',           label: 'M-Pesa STK Push',         group: 'Payments',   description: 'Automatically trigger M-Pesa payment prompts' },
  { key: 'sms_receipts',        label: 'SMS Receipts',            group: 'Receipts',   description: 'Send receipts via SMS to customers' },
  { key: 'credit_system',       label: 'Credit System',           group: 'Sales',      description: 'Issue invoices and track customer credit balances' },
  { key: 'advanced_reports',    label: 'Advanced Reports',        group: 'Analytics',  description: 'Full analytics: sales, inventory, products, credit' },
  { key: 'inventory_analytics', label: 'Inventory Analytics',     group: 'Analytics',  description: 'Reorder suggestions and aging stock reports' },
  { key: 'audit_logs',          label: 'Audit Logs',              group: 'Security',   description: 'Track all user actions for compliance' },
  { key: 'permissions_mgmt',    label: 'Custom Permissions',      group: 'Security',   description: 'Configure role-based access control per role' },
  { key: 'expenditure_tracking', label: 'Expenditure Tracking',    group: 'Finance',    description: 'Record and report on business expenses' },
  { key: 'multi_branch',        label: 'Multi-Branch',            group: 'Operations', description: 'Manage multiple store locations' },
  { key: 'supplier_management', label: 'Supplier Management',     group: 'Operations', description: 'Manage suppliers and create purchase orders' },
  { key: 'barcode_mode',        label: 'Barcode Scanner',         group: 'Operations', description: 'Scan barcodes to add products at POS' },
  { key: 'custom_units',        label: 'Custom Product Units',    group: 'Operations', description: 'Define custom units of measure for products' },
  { key: 'product_images',      label: 'Product Images',          group: 'Operations', description: 'Upload and display product photos in inventory' },
  { key: 'attendance_tracking', label: 'Attendance Tracking',     group: 'HR',         description: 'Staff clock in/out and attendance reporting' },
  { key: 'api_access',          label: 'API Access',              group: 'Developer',  description: 'REST API access for third-party integrations' },
] as const

// ── Auth ──────────────────────────────────────────────────────────────────

export function useOrgUsers(orgSlug: string) {
  return useQuery<ApiUser[]>({
    queryKey: ['org-users', orgSlug],
    queryFn: async () => {
      if (isLocalMode) {
        return (await localGetUsers()).filter((u) => u.is_active).map((u) => ({
          id: u.id, org_id: 1, name: u.name, email: null, role: u.role as ApiUser['role'], branch_id: null, branch_name: null,
          avatar: null, photo_url: null, is_active: true, created_at: '',
        }))
      }
      return api.get(`/auth/users?org_slug=${orgSlug}`).then((r) => r.data)
    },
    enabled: isLocalMode || !!orgSlug,
    staleTime: 30_000,
  })
}

export function usePinLogin() {
  return useMutation<TokenResponse, Error, { org_slug: string; user_id: number; pin: string }>({
    mutationFn: (body) => api.post('/auth/login', body).then((r) => r.data),
  })
}

export function useVerifyPin() {
  return useMutation<{ valid: boolean; role: string | null; name: string | null }, Error, { org_slug: string; user_id: number; pin: string }>({
    mutationFn: async (body) => {
      if (isLocalMode) {
        const u = await localVerifyPin(body.user_id, body.pin)
        return { valid: !!u, role: u?.role ?? null, name: u?.name ?? null }
      }
      return api.post('/auth/verify-pin', body).then((r) => r.data)
    },
  })
}

// ── Attendance ────────────────────────────────────────────────────────────

// A shift started with no internet gets a temporary negative id. At Clock Out the whole shift is
// sent as one "attendance.shift" op. Clock Out for a shift the server already knows about, with no
// internet, is sent as an op that updates that record.
const offlineAttendance = (over: Partial<ApiAttendance>): ApiAttendance => ({
  id: -1, user_id: 0, org_id: 0, branch_id: null, clock_in: new Date().toISOString(),
  clock_out: null, date: '', user_name: null, opening_float: null, closing_cash: null,
  shift_notes: null, ...over,
})

const localDate = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const fromLocalShift = (x: LocalShift): ApiAttendance => ({
  id: x.id, user_id: x.user_id, org_id: 0, branch_id: null, clock_in: x.clock_in, clock_out: x.clock_out,
  date: x.date, user_name: x.user_name, opening_float: x.opening_float, closing_cash: x.closing_cash,
  shift_notes: x.clock_out && x.closing_cash != null
    ? `Expected KES ${Math.round(x.expected_cash).toLocaleString('en-KE')}` : null,
})

export function useClockIn() {
  return useMutation<ApiAttendance, Error>({
    mutationFn: async () => {
      if (isLocalMode) {
        const u = useAuthStore.getState().user
        return fromLocalShift(await localClockIn(Number(u?.id ?? 0), u?.name ?? '', new Date().toISOString(), localDate()))
      }
      const noNet = isTauri && typeof navigator !== 'undefined' && !navigator.onLine
      try {
        if (noNet) throw Object.assign(new Error('offline'), { noResponse: true })
        return (await api.post('/attendance/clock-in')).data
      } catch (e) {
        if (isTauri && (noNet || isNoResponse(e))) {
          const now = new Date().toISOString()
          useOfflineShiftStore.getState().start(now)
          return offlineAttendance({ clock_in: now })
        }
        throw e
      }
    },
  })
}

export function useClockOut() {
  return useMutation<ApiAttendance, Error, { attendance_id: number; closing_cash?: number }>({
    mutationFn: async (body) => {
      const out = new Date().toISOString()
      if (isLocalMode) {
        return fromLocalShift(await localClockOut(body.attendance_id, out, body.closing_cash ?? null))
      }
      if (body.attendance_id < 0) {
        const sh = useOfflineShiftStore.getState()
        useOutboxStore.getState().enqueue('attendance.shift', {
          clock_in: sh.clockIn ?? out, clock_out: out,
          opening_float: sh.openingFloat, closing_cash: body.closing_cash ?? null,
        })
        sh.clear()
        return offlineAttendance({ clock_out: out })
      }
      const r = await orQueue('attendance.shift', {
        attendance_id: body.attendance_id, clock_out: out, closing_cash: body.closing_cash ?? null,
      }, () => api.post('/attendance/clock-out', body).then((x) => x.data))
      return ('queued' in (r as object) ? offlineAttendance({ clock_out: out }) : r) as ApiAttendance
    },
  })
}

export function useSetOpeningFloat() {
  return useMutation<ApiAttendance, Error, { opening_float: number }>({
    mutationFn: async (body) => {
      if (isLocalMode) {
        return fromLocalShift(await localSetOpeningFloat(useAuthStore.getState().attendanceId ?? 0, body.opening_float))
      }
      if ((useAuthStore.getState().attendanceId ?? 0) < 0) {
        useOfflineShiftStore.getState().setFloat(body.opening_float)
        return offlineAttendance({ opening_float: body.opening_float })
      }
      return api.post('/attendance/opening-float', body).then((r) => r.data)
    },
  })
}

export function useAttendanceList(forDate?: string) {
  const branchId = useActiveBranchId()
  return useQuery<ApiAttendance[]>({
    queryKey: ['attendance', forDate, branchId],
    queryFn: () => isLocalMode
      ? localGetShifts(forDate).then((l) => l.map(fromLocalShift))
      : api.get('/attendance/', { params: { ...(forDate ? { for_date: forDate } : {}), ...(branchId ? { branch_id: branchId } : {}) } }).then((r) => r.data),
    staleTime: 30_000,
  })
}

// ── Org info ─────────────────────────────────────────────────────────────

export function useOrgInfo() {
  return useQuery<ApiOrgInfo>({
    queryKey: ['org-info'],
    queryFn: async () => isLocalMode
      ? ({
          name: licenceBusiness() ?? 'Fazistore POS', slug: 'local', status: 'active', email: null, phone: null, country: 'KE',
          max_branches: 1, max_users: 999, max_products: 999999, branch_count: 1, user_count: 1, active_product_count: 0,
          currency: 'KES', custom_units: null,
        } as ApiOrgInfo)
      : api.get('/org/info').then((r) => r.data),
    staleTime: 30_000,
  })
}

export function useMyInvoices() {
  return useQuery<ApiMyInvoice[]>({
    queryKey: ['my-invoices'],
    queryFn: () => api.get('/org/invoices').then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useSubscription() {
  return useQuery<ApiSubscriptionInfo>({
    queryKey: ['subscription'],
    queryFn: () => api.get('/org/subscription').then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useOrgFeatures() {
  return useQuery<Record<string, boolean>>({
    queryKey: ['org-features'],
    queryFn: () => api.get('/org/features').then((r) => r.data),
    staleTime: 300_000,
  })
}

// ── Dashboard ─────────────────────────────────────────────────────────────

export function useDashboard(branchId?: number) {
  return useQuery<DashboardData>({
    queryKey: ['dashboard', branchId],
    queryFn: async () => {
      if (isLocalMode) {
        const today = localDate()
        const [all, products, voidList] = await Promise.all([localGetOrders(5000, 0, today, today), localGetProducts(), localGetVoids()])
        const gone = new Set(voidList.map(([id]) => id))
        const orders = all.filter((o) => !gone.has(o.id))
        const pay: DashboardData['payment_breakdown'] = {}
        const sold = new Map<number, { product_id: number; product_name: string; qty_sold: number; revenue: number }>()
        for (const o of orders) {
          const b = (pay[o.payment_method] ??= { count: 0, total: 0 })
          b.count += 1; b.total += o.total
          for (const it of o.items) {
            const t = sold.get(it.product_id) ?? { product_id: it.product_id, product_name: it.name, qty_sold: 0, revenue: 0 }
            t.qty_sold += it.qty; t.revenue += it.subtotal
            sold.set(it.product_id, t)
          }
        }
        return {
          today_revenue: orders.reduce((s, o) => s + o.total, 0),
          today_transactions: orders.length,
          payment_breakdown: pay,
          low_stock_count: products.filter((p) => p.is_active && p.track_inventory && p.stock_quantity <= p.min_stock).length,
          top_products: [...sold.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5),
        } as DashboardData
      }
      return api
        .get('/dashboard/', { params: branchId ? { branch_id: branchId } : {} })
        .then((r) => r.data)
    },
    refetchInterval: isLocalMode ? false : 60_000,
  })
}

// ── Products ─────────────────────────────────────────────────────────────

/** [includeUnstocked] also lists products the branch holds no stock record for — for pickers (purchase orders, transfers). */
export function useProducts(q?: string, categoryId?: number, branchId?: number, includeUnstocked = false) {
  return useQuery<ApiProduct[]>({
    queryKey: ['products', q, categoryId, branchId, includeUnstocked],
    queryFn: () => withOfflineFallback(
      () => api
        .get('/products/', { params: { q: q || undefined, category_id: categoryId || undefined, branch_id: branchId || undefined, include_unstocked: includeUnstocked || undefined, limit: 200 } })
        .then((r) => r.data),
      async () => (await localGetProducts()).map(localProductToApi),
    ),
    staleTime: 30_000,
  })
}

export function useCreateProduct() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      if (isLocalMode) {
        const p = await localCreateProduct({
          name: data.name as string,
          price: data.price as number,
          cost: (data.cost as number) ?? null,
          sku: (data.sku as string) ?? null,
          barcode: (data.barcode as string) ?? null,
          unit: (data.unit as string) ?? 'pcs',
          categoryId: (data.category_id as number) ?? null,
          categoryName: (data.category_name as string) ?? null,
          stockQuantity: (data.stock_quantity as number) ?? 0,
          minStock: (data.min_stock as number) ?? 0,
          vatRate: (data.vat_rate as number) ?? 0,
          trackInventory: (data.track_inventory as boolean) ?? true,
        })
        return localProductToApi(p)
      }
      return api.post('/products/', data).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  })
}

export function useUpdateProduct(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      api.patch(`/products/${id}`, data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  })
}

export function useUpdateProductById() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Record<string, unknown> }) => {
      if (isLocalMode) {
        return localUpdateProduct({
          id,
          name: data.name as string,
          price: data.price as number,
          cost: (data.cost as number) ?? null,
          sku: (data.sku as string) ?? null,
          barcode: (data.barcode as string) ?? null,
          unit: (data.unit as string) ?? 'pcs',
          categoryId: (data.category_id as number) ?? null,
          categoryName: (data.category_name as string) ?? null,
          minStock: (data.min_stock as number) ?? 0,
          vatRate: (data.vat_rate as number) ?? 0,
          isActive: (data.is_active as boolean) ?? true,
          trackInventory: (data.track_inventory as boolean) ?? true,
        })
      }
      return api.patch(`/products/${id}`, data).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  })
}

export function useDeleteProduct() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => isLocalMode
      ? localDeleteProduct(id)
      : api.delete(`/products/${id}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  })
}

export function useBulkCreateProducts() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>[]) => api.post('/products/bulk', data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  })
}

export interface ImportRow {
  name: string; price: number; description?: string | null; sku?: string | null; barcode?: string | null
  category_id?: number | null; category_name?: string | null; cost?: number | null; unit?: string
  vat_rate: number; min_stock: number; initial_stock: number
  /** Extra ways to sell it, e.g. Crate = 24 at 1800 */
  units?: { name: string; conversion_factor: number; price: number | null }[]
  /** Set on a variant row: the name of the product it belongs to */
  variant_of?: string | null
  /** Lets the preview screen mark which row failed */
  ref?: number
}
export interface ImportFailure { ref?: number; label: string; reason: string }
export interface ImportResult { created: number; variants: number; skipped: ImportFailure[] }

function errText(e: unknown): string {
  const d = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof d === 'string') return d
  if (typeof e === 'string') return e
  return (e as Error)?.message || 'Could not be saved'
}

/** Spreadsheet import: plain products, products with selling units, and products with variants. Works offline too. */
export function useImportProducts() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ rows, existing }: { rows: ImportRow[]; existing: ApiProduct[] }): Promise<ImportResult> => {
      const skipped: ImportFailure[] = []
      const key = (n: string) => n.trim().toLowerCase()
      const parents = rows.filter((r) => !r.variant_of)
      const kids = rows.filter((r) => !!r.variant_of)
      const kidsOf = new Map<string, ImportRow[]>()
      const orphanKids: ImportRow[] = []
      for (const k of kids) {
        const pk = key(k.variant_of as string)
        if (parents.some((p) => key(p.name) === pk)) kidsOf.set(pk, [...(kidsOf.get(pk) ?? []), k])
        else orphanKids.push(k)
      }
      let created = 0
      let variantCount = 0
      const toUnits = (r: ImportRow) => (r.units ?? []).map((u, i) => ({
        id: i + 1, name: u.name, abbreviation: null, conversion_factor: u.conversion_factor, price: u.price,
        barcode: null, sku: null, is_default: false,
      }))

      // Variants whose parent product is already in the shop (not in this file)
      const attach = async (parent: ApiProduct, list: ImportRow[]) => {
        for (const k of list) {
          try {
            if (isLocalMode) {
              const cur = await readLocalVariants(parent.id)
              const attrs = { Option: k.name }
              if (cur.variants.some((v) => v.is_active && sameAttrs(v.attributes, attrs))) { skipped.push({ ref: k.ref, label: `${parent.name} - ${k.name}`, reason: 'That option already exists' }); continue }
              await writeLocalVariants(parent.id, [...cur.variants, {
                id: nextVariantId(parent.id, cur.variants), name: variantLabel(parent.name, attrs),
                sku: k.sku ?? null, barcode: k.barcode ?? null, price: k.price, cost: k.cost ?? null,
                attributes: attrs, stock_quantity: k.initial_stock, is_active: true,
              }])
            } else {
              await api.post(`/products/${parent.id}/variants`, {
                attributes: { Option: k.name }, sku: k.sku ?? null, barcode: k.barcode ?? null,
                price: k.price, cost: k.cost ?? null, initial_stock: k.initial_stock,
              })
            }
            variantCount++
          } catch (e) { skipped.push({ ref: k.ref, label: `${parent.name} - ${k.name}`, reason: errText(e) }) }
        }
      }

      const plain = parents.filter((r) => !(r.units && r.units.length) && !kidsOf.has(key(r.name)))
      const rich = parents.filter((r) => !plain.includes(r))

      // 1) plain products
      if (isLocalMode) {
        for (const r of plain) {
          try {
            await localCreateProduct({
              name: r.name, price: r.price, cost: r.cost ?? null, sku: r.sku ?? null, barcode: r.barcode ?? null,
              unit: r.unit ?? 'piece', categoryId: r.category_id ?? null, categoryName: r.category_name ?? null,
              stockQuantity: r.initial_stock, minStock: r.min_stock, vatRate: r.vat_rate, trackInventory: true,
            })
            created++
          } catch (e) { skipped.push({ ref: r.ref, label: r.name, reason: errText(e) }) }
        }
      } else if (plain.length) {
        const res = await api.post('/products/bulk', plain.map((r) => ({
          name: r.name, price: r.price, description: r.description ?? null, sku: r.sku ?? null, barcode: r.barcode ?? null,
          category_id: r.category_id ?? null, cost: r.cost ?? null, unit: r.unit ?? 'piece', vat_rate: r.vat_rate,
          min_stock: r.min_stock, initial_stock: r.initial_stock,
        }))).then((x) => x.data as { created: number })
        created += res.created
      }

      // 2) products with units and/or variants, one at a time so we know their ids
      for (const r of rich) {
        try {
          const mine = kidsOf.get(key(r.name)) ?? []
          const own = mine.length > 0 ? 0 : r.initial_stock
          let id: number
          let name = r.name
          if (isLocalMode) {
            const p = await localCreateProduct({
              name: r.name, price: r.price, cost: r.cost ?? null, sku: r.sku ?? null, barcode: r.barcode ?? null,
              unit: r.unit ?? 'piece', categoryId: r.category_id ?? null, categoryName: r.category_name ?? null,
              stockQuantity: own, minStock: r.min_stock, vatRate: r.vat_rate, trackInventory: true,
            })
            id = p.id
            if (r.units?.length) await writeLocalUnits(id, toUnits(r))
          } else {
            const p = await api.post('/products/', {
              name: r.name, price: r.price, description: r.description ?? null, sku: r.sku ?? null, barcode: r.barcode ?? null,
              category_id: r.category_id ?? null, cost: r.cost ?? null, unit: r.unit ?? 'piece', vat_rate: r.vat_rate,
              min_stock: r.min_stock, initial_stock: own,
            }).then((x) => x.data as ApiProduct)
            id = p.id
            name = p.name
            for (const u of r.units ?? []) {
              await api.post(`/products/${id}/units`, { name: u.name, conversion_factor: u.conversion_factor, price: u.price })
            }
          }
          created++
          await attach({ id, name } as ApiProduct, mine)
        } catch (e) { skipped.push({ ref: r.ref, label: r.name, reason: errText(e) }) }
      }

      // 3) variants of products that already exist in the shop
      const byParent = new Map<string, ImportRow[]>()
      for (const k of orphanKids) byParent.set(key(k.variant_of as string), [...(byParent.get(key(k.variant_of as string)) ?? []), k])
      for (const [pk, list] of byParent) {
        let parent = existing.find((p) => key(p.name) === pk && !p.is_variant)
        if (!parent) {
          // Parent is neither in the shop nor in the file: create it from the first option so the file still imports.
          const f = list[0]
          const pname = (f.variant_of as string).trim()
          try {
            if (isLocalMode) {
              const p = await localCreateProduct({
                name: pname, price: f.price, cost: f.cost ?? null, sku: null, barcode: null,
                unit: f.unit ?? 'piece', categoryId: f.category_id ?? null, categoryName: f.category_name ?? null,
                stockQuantity: 0, minStock: f.min_stock, vatRate: f.vat_rate, trackInventory: true,
              })
              parent = { id: p.id, name: pname } as ApiProduct
            } else {
              parent = await api.post('/products/', {
                name: pname, price: f.price, category_id: f.category_id ?? null, cost: f.cost ?? null,
                unit: f.unit ?? 'piece', vat_rate: f.vat_rate, min_stock: f.min_stock, initial_stock: 0,
              }).then((x) => x.data as ApiProduct)
            }
            created++
          } catch (e) { for (const k of list) skipped.push({ ref: k.ref, label: k.name, reason: `Could not create "${pname}": ${errText(e)}` }); continue }
        }
        await attach(parent as ApiProduct, list)
      }
      return { created, variants: variantCount, skipped }
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['products'] }); qc.invalidateQueries({ queryKey: ['product-variants'] }) },
  })
}

// ── Product variants ──────────────────────────────────────────────────────

// Standalone edition: variants live inside the parent's row (variants_json), ids parent*100000+n.
const LOCAL_VARIANT_BASE = 100_000
async function readLocalVariants(productId: number): Promise<{ parent: ApiProduct | null; variants: ApiProductVariant[] }> {
  const p = (await localGetProducts()).find((x) => x.id === productId)
  let variants: ApiProductVariant[] = []
  try { variants = p?.variants_json ? (JSON.parse(p.variants_json) as ApiProductVariant[]) : [] } catch { variants = [] }
  return { parent: p ? localProductToApi(p) : null, variants }
}
const writeLocalVariants = (productId: number, variants: ApiProductVariant[]) =>
  localSetVariants(productId, JSON.stringify(variants))
const variantLabel = (parentName: string, attrs: Record<string, string>) =>
  `${parentName} - ${Object.keys(attrs).sort().map((k) => attrs[k]).join(' / ')}`
const sameAttrs = (a: Record<string, string> | null, b: Record<string, string>) =>
  !!a && Object.keys(b).length === Object.keys(a).length && Object.keys(b).every((k) => a[k] === b[k])
const nextVariantId = (productId: number, all: ApiProductVariant[]) =>
  all.reduce((m, v) => Math.max(m, v.id), productId * LOCAL_VARIANT_BASE) + 1

export function useProductVariants(productId: number) {
  return useQuery<ApiProductVariant[]>({
    queryKey: ['product-variants', productId],
    queryFn: async () => {
      if (isLocalMode) return (await readLocalVariants(productId)).variants.filter((v) => v.is_active)
      return api.get(`/products/${productId}/variants`).then((r) => r.data)
    },
    enabled: productId > 0,
  })
}

export function useGenerateVariants() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, attributes }: { productId: number; attributes: { name: string; values: string[] }[] }) => {
      if (isLocalMode) {
        const { parent, variants } = await readLocalVariants(productId)
        if (!parent) throw new Error('Product not found')
        let combos: Record<string, string>[] = [{}]
        for (const a of attributes) {
          const vals = a.values.map((v) => v.trim()).filter(Boolean)
          combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [a.name]: v })))
        }
        const next = [...variants]
        let created = 0
        for (const attrs of combos) {
          const have = next.find((v) => sameAttrs(v.attributes, attrs))
          if (have) { if (!have.is_active) { have.is_active = true; created++ } continue }
          next.push({
            id: nextVariantId(productId, next), name: variantLabel(parent.name, attrs), sku: null, barcode: null,
            price: parent.price, cost: parent.cost, attributes: attrs, stock_quantity: 0, is_active: true,
          })
          created++
        }
        await writeLocalVariants(productId, next)
        return { created }
      }
      return api.post(`/products/${productId}/variants/generate`, { attributes }).then((r) => r.data)
    },
    onSuccess: (_d, { productId }) => {
      qc.invalidateQueries({ queryKey: ['product-variants', productId] })
      qc.invalidateQueries({ queryKey: ['products'] })
    },
  })
}

export function useCreateVariant() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, data }: { productId: number; data: Record<string, unknown> }) => {
      if (isLocalMode) {
        const { parent, variants } = await readLocalVariants(productId)
        if (!parent) throw new Error('Product not found')
        const attrs = (data.attributes as Record<string, string>) ?? {}
        if (variants.some((v) => v.is_active && sameAttrs(v.attributes, attrs))) throw new Error('That option already exists')
        const v: ApiProductVariant = {
          id: nextVariantId(productId, variants), name: variantLabel(parent.name, attrs),
          sku: (data.sku as string) || null, barcode: (data.barcode as string) || null,
          price: (data.price as number | null | undefined) ?? parent.price,
          cost: (data.cost as number | null | undefined) ?? parent.cost,
          attributes: attrs, stock_quantity: Number(data.initial_stock) || 0, is_active: true,
        }
        await writeLocalVariants(productId, [...variants, v])
        return v
      }
      return api.post(`/products/${productId}/variants`, data).then((r) => r.data)
    },
    onSuccess: (_d, { productId }) => {
      qc.invalidateQueries({ queryKey: ['product-variants', productId] })
      qc.invalidateQueries({ queryKey: ['products'] })
    },
  })
}

export function useDeleteVariant() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, variantId }: { productId: number; variantId: number }) => {
      if (isLocalMode) {
        const { variants } = await readLocalVariants(productId)
        // Kept (switched off) so old sales that mention it still make sense.
        await writeLocalVariants(productId, variants.map((v) => (v.id === variantId ? { ...v, is_active: false } : v)))
        return null
      }
      return api.delete(`/products/${productId}/variants/${variantId}`).then((r) => r.data)
    },
    onSuccess: (_d, { productId }) => {
      qc.invalidateQueries({ queryKey: ['product-variants', productId] })
      qc.invalidateQueries({ queryKey: ['products'] })
    },
  })
}

export function useBulkVariantStock() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      productId,
      entries,
      notes,
    }: {
      productId: number
      entries: { variant_id: number; qty: number }[]
      notes?: string
    }) => {
      if (isLocalMode) {
        const { variants } = await readLocalVariants(productId)
        const add = new Map(entries.map((e) => [e.variant_id, e.qty]))
        await writeLocalVariants(productId, variants.map((v) => {
          const q = add.get(v.id)
          return q ? { ...v, stock_quantity: Math.max(0, Math.round((Number(v.stock_quantity) + q) * 1000) / 1000) } : v
        }))
        return null
      }
      return api.post(`/products/${productId}/variants/stock`, { entries, notes }).then((r) => r.data)
    },
    onSuccess: (_d, { productId }) => {
      qc.invalidateQueries({ queryKey: ['product-variants', productId] })
      qc.invalidateQueries({ queryKey: ['products'] })
    },
  })
}

// ── Categories ────────────────────────────────────────────────────────────

export function useCategories() {
  return useQuery<ApiCategory[]>({
    queryKey: ['categories'],
    queryFn: async () => {
      if (isLocalMode) {
        const cats = await localGetCategories()
        return cats.map(localCategoryToApi)
      }
      return api.get('/categories/').then((r) => r.data)
    },
    staleTime: 60_000,
  })
}

export function useCreateCategory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: { name: string; color?: string }) => {
      if (isLocalMode) {
        const cat = await localCreateCategory(data.name)
        return localCategoryToApi(cat)
      }
      return api.post('/categories/', data).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categories'] }),
  })
}

export function useUpdateCategory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: { name?: string; color?: string } }) =>
      isLocalMode
        ? localUpdateCategory(id, data.name ?? '').then(() => ({ id, ...data }))
        : api.patch(`/categories/${id}`, data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categories'] }),
  })
}

export function useDeleteCategory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => isLocalMode ? localDeleteCategory(id) : api.delete(`/categories/${id}`).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] })
      qc.invalidateQueries({ queryKey: ['products'] })
    },
  })
}

// ── Branches ──────────────────────────────────────────────────────────────

export function useBranches() {
  return useQuery<ApiBranch[]>({
    queryKey: ['branches'],
    queryFn: () => isLocalMode ? Promise.resolve([] as ApiBranch[]) : api.get('/branches/').then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useCreateBranch() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.post('/branches/', data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['branches'] }),
  })
}

export function useUpdateBranch(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      api.patch(`/branches/${id}`, data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['branches'] }),
  })
}

export function useDeleteBranch() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.delete(`/branches/${id}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['branches'] }),
  })
}

// ── Users ─────────────────────────────────────────────────────────────────

export function useUsers() {
  return useQuery<ApiUser[]>({
    queryKey: ['users'],
    queryFn: async () => {
      if (isLocalMode) {
        const users = await localGetUsers()
        return users.map(localUserToApi)
      }
      return api.get('/users/').then((r) => r.data)
    },
    staleTime: 30_000,
  })
}

export function useCreateUser() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      if (isLocalMode) {
        const u = await localCreateUser(
          data.name as string,
          data.pin as string,
          data.role as string,
        )
        return localUserToApi(u)
      }
      return api.post('/users/', data).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  })
}

export function useUpdateUser(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      api.patch(`/users/${id}`, data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  })
}

async function guardLastAdmin(id: number, role: string, active: boolean) {
  if (role === 'admin' && active) return
  const others = (await localGetUsers()).filter((u) => u.id !== id && u.role === 'admin' && u.is_active)
  if (others.length === 0) throw new Error('There must be at least one active admin')
}

export function useUpdateUserById() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Record<string, unknown> }) => {
      if (isLocalMode) {
        const cur = (await localGetUsers()).find((u) => u.id === id)
        if (!cur) throw new Error('User not found')
        const role = (data.role as string | undefined) ?? cur.role
        const isActive = (data.is_active as boolean | undefined) ?? cur.is_active
        await guardLastAdmin(id, role, isActive)
        const pin = typeof data.pin === 'string' && data.pin ? data.pin : null
        await localUpdateUser(id, (data.name as string | undefined) ?? cur.name, pin, role, isActive)
        return { id }
      }
      return api.patch(`/users/${id}`, data).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  })
}

export function useUpdateMe() {
  return useMutation({
    mutationFn: async (data: { name?: string; pin?: string; current_pin?: string }) => {
      if (isLocalMode) {
        const me = useAuthStore.getState().user
        const cur = me ? (await localGetUsers()).find((u) => u.id === Number(me.id)) : undefined
        if (!cur) throw new Error('User not found')
        if (data.pin) {
          // Changing a PIN needs the current one (same rule as the online app)
          const ok = data.current_pin ? await localVerifyPin(cur.id, data.current_pin) : null
          if (!ok) throw new Error('Current PIN is wrong')
        }
        await localUpdateUser(cur.id, data.name ?? cur.name, data.pin ?? null, cur.role, cur.is_active)
        return { id: cur.id }
      }
      return api.patch('/users/me', data).then((r) => r.data)
    },
  })
}

export function useUploadAvatar() {
  return useMutation({
    mutationFn: async (file: File) => {
      const compressed = await compressImage(file)
      const form = new FormData()
      form.append('file', compressed)
      return api.post('/uploads/avatar', form, {
        headers: { 'Content-Type': undefined },
      }).then((r) => r.data as { url: string; object_name: string })
    },
  })
}

export function useDeleteUser() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: number) => {
      if (isLocalMode) {
        // Sales point at their cashier, so a person is switched off, not erased.
        const cur = (await localGetUsers()).find((u) => u.id === id)
        if (!cur) throw new Error('User not found')
        await guardLastAdmin(id, cur.role, false)
        await localUpdateUser(id, cur.name, null, cur.role, false)
        return { id }
      }
      return api.delete(`/users/${id}`).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  })
}

// ── Orders ────────────────────────────────────────────────────────────────

export interface OrderFilters {
  limit?: number
  date_from?: string
  date_to?: string
  search?: string
  payment_method?: string
  branch_id?: number
  cashier_id?: number
}

export function useOrders(filters: OrderFilters | number = {}) {
  const params: OrderFilters = typeof filters === 'number' ? { limit: filters } : filters
  if (!params.limit) params.limit = 50
  return useQuery<ApiOrder[]>({
    queryKey: ['orders', params],
    queryFn: () => withOfflineFallback(
      () => api.get('/orders/', { params }).then((r) => {
        if (isTauri) useSalesCache.getState().remember(r.data)
        return r.data
      }),
      async () => {
        const saved = cachedSales()
        const voids = new Map(await localGetVoids())
        const local = (await localGetOrders(params.limit, 0, params.date_from, params.date_to)).map((o) => localOrderToApi(o, voids))
        const q = params.search?.trim().toLowerCase()
        const day = (o: ApiOrder) => localDayOf(o.created_at)
        const fromCache = saved.filter((o) =>
          (!params.date_from || day(o) >= params.date_from) &&
          (!params.date_to || day(o) <= params.date_to) &&
          (!params.payment_method || o.payment_method === params.payment_method) &&
          (!params.branch_id || o.branch_id === params.branch_id) &&
          (!params.cashier_id || o.cashier_id === params.cashier_id) &&
          (!q || o.order_number.toLowerCase().includes(q) || (o.cashier_name ?? '').toLowerCase().includes(q))
        )
        const mine = q ? local.filter((o) => o.order_number.toLowerCase().includes(q) || (o.cashier_name ?? '').toLowerCase().includes(q)) : local
        return [...fromCache, ...mine].slice(0, params.limit)
      },
    ),
    placeholderData: keepPreviousData,
    refetchInterval: isLocalMode ? false : 30_000,
  })
}

export function useCreateOrder() {
  const qc = useQueryClient()
  return useMutation<ApiOrder, Error, Record<string, unknown>>({
    mutationFn: async (data) => {
      if (isLocalMode) {
        const apiItems = (data.items as Array<Record<string, unknown>>) ?? []
        // A crate / pack line is stored in the product's own unit (24 bottles at the per-bottle price),
        // so stock, returns, voids and reports all agree. The line name says how it was sold.
        const catalogue = await localGetProducts()
        const sellUnit = (it: Record<string, unknown>) => {
          const u = (catalogue.find((p) => p.id === it.product_id)?.units_json
            ? (JSON.parse(catalogue.find((p) => p.id === it.product_id)?.units_json as string) as ApiProductUnit[])
            : []).find((x) => x.id === it.unit_id)
          return u && u.conversion_factor > 0 ? u : null
        }
        const me = useAuthStore.getState().user
        // A credit sale belongs to a customer: match by phone, else add them, so the balance can be tracked.
        let creditCustomerId: number | null = null
        let creditCustomerName: string | null = null
        if (data.payment_method === 'credit') {
          const name = String(data.credit_customer_name ?? '').trim()
          const phone = String(data.credit_customer_phone ?? '').trim()
          const digits = (v: string) => v.replace(/\D/g, '').slice(-9)
          const all = await localGetCustomers()
          const hit = all.find((c) => phone && c.phone && digits(c.phone) === digits(phone))
            ?? all.find((c) => c.name.trim().toLowerCase() === name.toLowerCase())
          const cust = hit ?? await localCreateCustomer(name || 'Customer', phone || null, null)
          creditCustomerId = cust.id
          creditCustomerName = cust.name
        }
        const subtotal = apiItems.reduce(
          (s, it) => s + (it.unit_price as number) * (it.quantity as number) - ((it.discount_amount as number) ?? 0),
          0,
        )
        const discount = (data.discount_amount as number) ?? 0
        const total = subtotal - discount
        const order: LocalOrder = {
          id: crypto.randomUUID(),
          total, subtotal, tax: 0, discount,
          payment_method: (data.payment_method as string) ?? 'cash',
          amount_tendered: creditCustomerId ? 0 : (data.amount_paid as number) ?? total,
          change_due: creditCustomerId ? 0 : ((data.amount_paid as number) ?? total) - total,
          customer_id: creditCustomerId ?? (data.customer_id as number) ?? null,
          customer_name: creditCustomerName,
          cashier_id: Number(me?.id ?? 0) || null,
          cashier_name: me?.name ?? null,
          branch_id: (data.branch_id as number) ?? null,
          notes: (data.notes as string) ?? null,
          items: apiItems.map((it) => {
            const unit = sellUnit(it)
            const f = unit?.conversion_factor ?? 1
            const qty = ((it.quantity as number) ?? 1) * f
            const lineTotal = ((it.unit_price as number) ?? 0) * ((it.quantity as number) ?? 1) - ((it.discount_amount as number) ?? 0)
            const baseName = (it.product_name as string) ?? ''
            return {
              product_id: (it.product_id as number) ?? 0,
              name: unit && f !== 1 ? `${baseName} (${unit.name})` : baseName,
              sku: (it.product_sku as string) ?? null,
              qty,
              price: qty > 0 ? Math.round((lineTotal / qty) * 10000) / 10000 : 0,
              cost: null,
              vat_rate: 0,
              subtotal: lineTotal,
            }
          }),
          created_at: new Date().toISOString(),
        }
        order.receipt_no = await localCommitOrder(order)
        return localOrderToApi(order)
      }
      return api.post('/orders/', data).then((r) => r.data)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      qc.invalidateQueries({ queryKey: ['products'] })
      qc.invalidateQueries({ queryKey: ['inventory'] })
      qc.invalidateQueries({ queryKey: ['customers'] })
    },
  })
}

export function useDeleteOrder() {
  const qc = useQueryClient()
  return useMutation<void, Error, number>({
    mutationFn: (id) => api.delete(`/orders/${id}`).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

function invalidateOrderRelated(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['orders'] }),
    qc.invalidateQueries({ queryKey: ['dashboard'] }),
    qc.invalidateQueries({ queryKey: ['inventory'] }),
    qc.invalidateQueries({ queryKey: ['products'] }),
    qc.invalidateQueries({ queryKey: ['notifications'] }),
    qc.invalidateQueries({ queryKey: ['analytics'] }),
    qc.invalidateQueries({ queryKey: ['customers'] }),
  ])
}

export function useVoidOrder() {
  const qc = useQueryClient()
  return useMutation<ApiOrder, Error, { id: number; reason?: string; pin?: string }>({
    mutationFn: async ({ id, reason, pin }) => {
      if (isLocalMode) {
        const me = useAuthStore.getState().user
        if (me?.role === 'cashier' || me?.role === 'stock') {
          const bosses = (await localGetUsers()).filter((u) => u.is_active && (u.role === 'admin' || u.role === 'manager'))
          let ok = false
          for (const b of bosses) if (pin && await localVerifyPin(b.id, pin)) { ok = true; break }
          if (!ok) throw new Error('Manager PIN is wrong')
        }
        const order = (await localGetOrders(5000, 0)).find((o) => hashUUID(o.id) === id)
        if (!order) throw new Error('Sale not found')
        await localVoidOrder(order.id, reason ?? null, Number(me?.id ?? 0) || null)
        return localOrderToApi(order, new Map([[order.id, reason ?? null]]))
      }
      return api.post(`/orders/${id}/void`, { reason, pin }).then((r) => r.data)
    },
    onSuccess: () => invalidateOrderRelated(qc),
  })
}

export function useReturnItems() {
  const qc = useQueryClient()
  return useMutation<
    { id: number; refund_amount: number; refund_method: string } | { queued: true },
    Error,
    { id: number; items: { order_item_id: number; quantity: number }[]; reason?: string; restock: boolean; pin?: string }
  >({
    mutationFn: async ({ id, ...body }) => {
      if (isLocalMode) {
        const me = useAuthStore.getState().user
        // a cashier needs a manager or admin PIN; their own role is trusted for the rest
        if (me?.role === 'cashier' || me?.role === 'stock') {
          const bosses = (await localGetUsers()).filter((u) => u.is_active && (u.role === 'admin' || u.role === 'manager'))
          let ok = false
          for (const b of bosses) if (body.pin && await localVerifyPin(b.id, body.pin)) { ok = true; break }
          if (!ok) throw new Error('Manager PIN is wrong')
        }
        const order = (await localGetOrders(5000, 0)).find((o) => hashUUID(o.id) === id)
        if (!order) throw new Error('Sale not found')
        return localReturnItems(
          order.id, body.items.map((i) => ({ item_index: i.order_item_id, qty: i.quantity })),
          body.reason ?? null, body.restock, Number(me?.id ?? 0) || null,
        )
      }
      const call = () => api.post(`/orders/${id}/return`, body).then((r) => r.data)
      // A manager PIN is never kept on the device, so only returns made without one can wait
      return body.pin ? call() : orQueue('order.return', { order_id: id, ...body }, call)
    },
    onSuccess: () => invalidateOrderRelated(qc),
  })
}

export function useEditOrder() {
  const qc = useQueryClient()
  return useMutation<ApiOrder, Error, { id: number; body: Record<string, unknown> }>({
    mutationFn: ({ id, body }) => api.patch(`/orders/${id}`, body).then((r) => r.data),
    onSuccess: () => invalidateOrderRelated(qc),
  })
}

// ── Promotions ────────────────────────────────────────────────────────────

import type { Promotion } from './promotions'
import { useAuthStore } from '@/stores/auth'

export type PromotionInput = Omit<Promotion, 'id'>

const promoCacheKey = (org: string) => `fazistore-promos:${org}`

/** What the till applies. Cached on the device so offers still work offline. */
// Standalone edition keeps its offers in the local database (inside backups)
const LOCAL_PROMOS = 'promotions_v1'
async function readLocalPromos(): Promise<Promotion[]> {
  try { return JSON.parse((await localGetSetting(LOCAL_PROMOS)) ?? '[]') as Promotion[] } catch { return [] }
}

export function useCurrentPromotions(): Promotion[] {
  const orgSlug = useAuthStore((s) => s.orgSlug)
  const { data } = useQuery<Promotion[]>({
    queryKey: ['promotions', 'current', orgSlug],
    queryFn: async () => {
      if (isLocalMode) return (await readLocalPromos()).filter((p) => p.is_active)
      const list: Promotion[] = await api.get('/promotions/current').then((r) => r.data)
      try { localStorage.setItem(promoCacheKey(orgSlug), JSON.stringify(list)) } catch { /* storage full or blocked */ }
      return list
    },
    placeholderData: () => {
      try { return JSON.parse(localStorage.getItem(promoCacheKey(orgSlug)) ?? '[]') as Promotion[] } catch { return [] }
    },
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  })
  return data ?? []
}

export function usePromotions() {
  return useQuery<Promotion[]>({
    queryKey: ['promotions', 'all'],
    queryFn: () => isLocalMode ? readLocalPromos() : api.get('/promotions/').then((r) => r.data),
  })
}

export function useSavePromotion() {
  const qc = useQueryClient()
  return useMutation<Promotion, Error, { id?: number; body: PromotionInput }>({
    mutationFn: async ({ id, body }) => {
      if (isLocalMode) {
        const all = await readLocalPromos()
        const saved: Promotion = { ...body, id: id ?? (all.reduce((m, p) => Math.max(m, p.id), 0) + 1) }
        await localSetSetting(LOCAL_PROMOS, JSON.stringify(id ? all.map((p) => (p.id === id ? saved : p)) : [...all, saved]))
        return saved
      }
      return (id ? api.put(`/promotions/${id}`, body) : api.post('/promotions/', body)).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['promotions'] }),
  })
}

export function useDeletePromotion() {
  const qc = useQueryClient()
  return useMutation<void, Error, number>({
    mutationFn: async (id) => {
      if (isLocalMode) {
        await localSetSetting(LOCAL_PROMOS, JSON.stringify((await readLocalPromos()).filter((p) => p.id !== id)))
        return
      }
      await api.delete(`/promotions/${id}`)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['promotions'] }),
  })
}

// ── Stock take ────────────────────────────────────────────────────────────

export interface ApiStockCountLine {
  id: number
  product_id: number
  product_name: string
  sku: string | null
  barcode: string | null
  unit: string | null
  expected_qty: number
  counted_qty: number | null
  applied_change: number | null
}

export interface ApiStockCount {
  id: number
  branch_id: number | null
  name: string | null
  status: 'open' | 'completed' | 'cancelled'
  created_by_name: string | null
  created_at: string
  completed_at: string | null
  lines_total: number
  lines_counted: number
  lines: ApiStockCountLine[] | null
}

export function useStockCounts() {
  return useQuery<ApiStockCount[]>({
    queryKey: ['stock-counts'],
    queryFn: () => api.get('/stock-counts/').then((r) => r.data),
  })
}

export function useStockCount(id: number | null) {
  return useQuery<ApiStockCount>({
    queryKey: ['stock-counts', id],
    queryFn: () => api.get(`/stock-counts/${id}`).then((r) => r.data),
    enabled: id != null,
    refetchOnWindowFocus: false,
  })
}

export function useStartStockCount() {
  const qc = useQueryClient()
  return useMutation<ApiStockCount, Error, { branch_id?: number | null }>({
    mutationFn: (body) => api.post('/stock-counts/', body).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stock-counts'] }),
  })
}

export function useSaveStockCounts(id: number) {
  return useMutation<ApiStockCount, Error, { line_id: number; counted_qty: number | null }[]>({
    mutationFn: (lines) => api.put(`/stock-counts/${id}/lines`, { lines }).then((r) => r.data),
  })
}

export function useCompleteStockCount(id: number) {
  const qc = useQueryClient()
  return useMutation<ApiStockCount, Error>({
    mutationFn: () => api.post(`/stock-counts/${id}/complete`).then((r) => r.data),
    onSuccess: async () => {
      await invalidateOrderRelated(qc)
      await qc.invalidateQueries({ queryKey: ['stock-counts'] })
    },
  })
}

export function useCancelStockCount(id: number) {
  const qc = useQueryClient()
  return useMutation<ApiStockCount, Error>({
    mutationFn: () => api.post(`/stock-counts/${id}/cancel`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stock-counts'] }),
  })
}

// ── Inventory ─────────────────────────────────────────────────────────────

export function useInventory(branchId?: number) {
  return useQuery<ApiInventoryItem[]>({
    queryKey: ['inventory', branchId],
    queryFn: () =>
      api.get('/inventory/', { params: branchId ? { branch_id: branchId } : {} }).then((r) => r.data),
    staleTime: 30_000,
  })
}

export function useProductInventory(productId: number) {
  return useQuery<ApiInventoryItem[]>({
    queryKey: ['inventory', 'product', productId],
    queryFn: async () => {
      if (isLocalMode) {
        // One till, one stock place: show the product's own number
        const p = (await localGetProducts()).find((x) => x.id === productId)
        return p ? [{
          id: p.id, product_id: p.id, product_name: p.name, branch_id: null, branch_name: 'This shop',
          quantity: p.stock_quantity, reserved_quantity: 0, low_stock_threshold: p.min_stock, location: null,
        }] : []
      }
      return api.get('/inventory/', { params: { product_id: productId } }).then((r) => r.data)
    },
    staleTime: 20_000,
    enabled: productId > 0,
  })
}

export function useAdjustInventory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => isLocalMode
      ? localAdjustInventory(data.product_id as number, data.qty_change as number)
      : orQueue('stock.adjust', data, () => api.post('/inventory/adjust', data).then((r) => r.data)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] })
      qc.invalidateQueries({ queryKey: ['products'] })
      qc.invalidateQueries({ queryKey: ['offline-products-local'] })
    },
  })
}

export function useTransferInventory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      api.post('/inventory/transfer', data).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] })
      qc.invalidateQueries({ queryKey: ['products'] })
      qc.invalidateQueries({ queryKey: ['inventory-transactions'] })
    },
  })
}

export function useInventoryTransactions(productId?: number, type?: string) {
  return useQuery<ApiInventoryTransaction[]>({
    queryKey: ['inventory-transactions', productId, type],
    queryFn: async () => {
      if (isLocalMode) return [] // the standalone edition keeps no stock movement log yet
      return api.get('/inventory/transactions', {
        params: { product_id: productId, type, limit: 200 },
      }).then((r) => r.data)
    },
    staleTime: 15_000,
  })
}

// ── Purchase Orders ───────────────────────────────────────────────────────

export function usePurchaseOrders() {
  return useQuery<ApiPurchaseOrder[]>({
    queryKey: ['purchase-orders'],
    queryFn: () => api.get('/purchase-orders/').then((r) => r.data),
    staleTime: 30_000,
  })
}

export function useCreatePurchaseOrder() {
  const qc = useQueryClient()
  return useMutation<ApiPurchaseOrder, Error, Record<string, unknown>>({
    mutationFn: (data) => api.post('/purchase-orders/', data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['purchase-orders'] }),
  })
}

export function useUpdatePOStatus() {
  const qc = useQueryClient()
  return useMutation<ApiPurchaseOrder, Error, { id: number; status: string }>({
    mutationFn: ({ id, status }) =>
      api.post(`/purchase-orders/${id}/status`, null, { params: { new_status: status } }).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] })
      qc.invalidateQueries({ queryKey: ['products'] })
      qc.invalidateQueries({ queryKey: ['inventory'] })
      qc.invalidateQueries({ queryKey: ['inventory-transactions'] })
    },
  })
}

export function useDeletePurchaseOrder() {
  const qc = useQueryClient()
  return useMutation<void, Error, number>({
    mutationFn: (id) => api.delete(`/purchase-orders/${id}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['purchase-orders'] }),
  })
}

// ── Suppliers ─────────────────────────────────────────────────────────────

export function useSuppliers() {
  return useQuery<ApiSupplier[]>({
    queryKey: ['suppliers'],
    queryFn: () => api.get('/suppliers/').then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useCreateSupplier() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => api.post('/suppliers/', data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['suppliers'] }),
  })
}

export function useUpdateSupplier() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: Record<string, unknown> }) =>
      api.patch(`/suppliers/${id}`, data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['suppliers'] }),
  })
}

export function useDeleteSupplier() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.delete(`/suppliers/${id}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['suppliers'] }),
  })
}

// ── Stock Transfers ───────────────────────────────────────────────────────

export function useStockTransfers(status?: string) {
  return useQuery<ApiStockTransfer[]>({
    queryKey: ['stock-transfers', status],
    queryFn: () =>
      api.get('/stock-transfers/', { params: status ? { status } : {} }).then((r) => r.data),
    staleTime: 20_000,
    refetchInterval: 30_000,
  })
}

export function useInitiateTransfer() {
  const qc = useQueryClient()
  return useMutation<ApiStockTransfer, Error, Record<string, unknown>>({
    mutationFn: (data) => api.post('/stock-transfers/', data).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-transfers'] })
      qc.invalidateQueries({ queryKey: ['inventory'] })
    },
  })
}

export function useTransferAction() {
  const qc = useQueryClient()
  return useMutation<ApiStockTransfer, Error, { id: number; action: 'mark-transit' | 'confirm' | 'cancel' }>({
    mutationFn: ({ id, action }) =>
      api.post(`/stock-transfers/${id}/${action}`).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-transfers'] })
      qc.invalidateQueries({ queryKey: ['inventory'] })
    },
  })
}

// ── Uploads ───────────────────────────────────────────────────────────────

export function useUploadProductImage() {
  const qc = useQueryClient()
  return useMutation<{ url: string; object_name: string }, Error, { productId: number; file: File }>({
    mutationFn: async ({ productId, file }) => {
      const compressed = await compressImage(file)
      const form = new FormData()
      form.append('file', compressed)
      return api.post(`/uploads/product-image/${productId}`, form, {
        headers: { 'Content-Type': undefined },
      }).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  })
}

// ── Price history ─────────────────────────────────────────────────────────

export interface ApiPriceHistory {
  id: number
  old_price: number
  new_price: number
  reason: string | null
  changed_by_name: string | null
  created_at: string
}

const priceHistoryKey = (id: number) => `price_history_${id}`
async function readLocalPriceHistory(id: number): Promise<ApiPriceHistory[]> {
  try { return JSON.parse((await localGetSetting(priceHistoryKey(id))) ?? '[]') as ApiPriceHistory[] } catch { return [] }
}

export function usePriceHistory(productId: number | null) {
  return useQuery<ApiPriceHistory[]>({
    queryKey: ['price-history', productId],
    queryFn: async () => {
      if (isLocalMode) return readLocalPriceHistory(productId as number)
      return api.get(`/products/${productId}/price-history`).then((r) => r.data)
    },
    enabled: productId !== null,
    staleTime: 30_000,
  })
}

export function useAdjustPrice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, newPrice, reason }: { productId: number; newPrice: number; reason?: string }) => {
      if (isLocalMode) {
        const p = (await localGetProducts()).find((x) => x.id === productId)
        if (!p) throw new Error('Product not found')
        await localUpdateProduct({
          id: p.id, name: p.name, price: newPrice, cost: p.cost, sku: p.sku, barcode: p.barcode, unit: p.unit,
          categoryId: p.category_id, categoryName: p.category_name, minStock: p.min_stock, vatRate: p.vat_rate,
          isActive: p.is_active, trackInventory: p.track_inventory,
        })
        const hist = await readLocalPriceHistory(productId)
        const entry: ApiPriceHistory = {
          id: Date.now(), old_price: p.price, new_price: newPrice, reason: reason || null,
          changed_by_name: useAuthStore.getState().user?.name ?? null, created_at: new Date().toISOString(),
        }
        await localSetSetting(priceHistoryKey(productId), JSON.stringify([entry, ...hist].slice(0, 50)))
        return entry
      }
      return api.post(`/products/${productId}/price`, { new_price: newPrice, reason: reason || null }).then((r) => r.data)
    },
    onSuccess: (_d, { productId }) => {
      qc.invalidateQueries({ queryKey: ['products'] })
      qc.invalidateQueries({ queryKey: ['price-history', productId] })
    },
  })
}

// ── Product Units ─────────────────────────────────────────────────────────

// Standalone edition: a product's units live in its own row (units_json)
async function readLocalUnits(productId: number): Promise<ApiProductUnit[]> {
  const p = (await localGetProducts()).find((x) => x.id === productId)
  try { return p?.units_json ? (JSON.parse(p.units_json) as ApiProductUnit[]) : [] } catch { return [] }
}
const writeLocalUnits = (productId: number, units: ApiProductUnit[]) => localSetUnits(productId, JSON.stringify(units))

export function useProductUnits(productId: number | null) {
  return useQuery<ApiProductUnit[]>({
    queryKey: ['product-units', productId],
    queryFn: () => isLocalMode ? readLocalUnits(productId as number) : api.get(`/products/${productId}/units`).then((r) => r.data),
    enabled: productId !== null,
    staleTime: 30_000,
  })
}

export function useCreateProductUnit() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, data }: { productId: number; data: Partial<ApiProductUnit> }) => {
      if (isLocalMode) {
        const all = await readLocalUnits(productId)
        const unit = {
          name: '', abbreviation: null, conversion_factor: 1, price: null, barcode: null, sku: null, is_default: false,
          ...data, id: all.reduce((m, u) => Math.max(m, u.id), 0) + 1,
        } as ApiProductUnit
        await writeLocalUnits(productId, [...all, unit])
        return unit
      }
      return api.post(`/products/${productId}/units`, data).then((r) => r.data)
    },
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: ['product-units', v.productId] }); qc.invalidateQueries({ queryKey: ['products'] }) },
  })
}

export function useUpdateProductUnit() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, unitId, data }: { productId: number; unitId: number; data: Partial<ApiProductUnit> }) => {
      if (isLocalMode) {
        const all = await readLocalUnits(productId)
        const next = all.map((u) => (u.id === unitId ? { ...u, ...data, id: unitId } : data.is_default ? { ...u, is_default: false } : u))
        await writeLocalUnits(productId, next)
        return next.find((u) => u.id === unitId)
      }
      return api.patch(`/products/${productId}/units/${unitId}`, data).then((r) => r.data)
    },
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: ['product-units', v.productId] }); qc.invalidateQueries({ queryKey: ['products'] }) },
  })
}

export function useDeleteProductUnit() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productId, unitId }: { productId: number; unitId: number }) => {
      if (isLocalMode) {
        await writeLocalUnits(productId, (await readLocalUnits(productId)).filter((u) => u.id !== unitId))
        return null
      }
      return api.delete(`/products/${productId}/units/${unitId}`).then((r) => r.data)
    },
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: ['product-units', v.productId] }); qc.invalidateQueries({ queryKey: ['products'] }) },
  })
}

// ── Customers ─────────────────────────────────────────────────────────────

export function useCustomers(q?: string) {
  return useQuery<ApiCustomer[]>({
    queryKey: ['customers', q],
    queryFn: () => withOfflineFallback(
      () => api.get('/customers/', { params: q ? { q, limit: 100 } : { limit: 100 } }).then((r) => r.data),
      async () => {
        const all = (await localGetCustomers()).map(localCustomerToApi)
        const t = q?.trim().toLowerCase()
        return t ? all.filter((c) => c.name.toLowerCase().includes(t) || (c.phone ?? '').toLowerCase().includes(t) || (c.email ?? '').toLowerCase().includes(t)) : all
      },
    ),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
}

export function useCreateCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      if (isLocalMode) {
        const c = await localCreateCustomer(
          data.name as string,
          (data.phone as string) ?? null,
          (data.email as string) ?? null,
        )
        return localCustomerToApi(c)
      }
      return api.post('/customers/', data).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }),
  })
}

export function useUpdateCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Record<string, unknown> }) => {
      if (isLocalMode) {
        return localUpdateCustomer(
          id,
          data.name as string,
          (data.phone as string) ?? null,
          (data.email as string) ?? null,
        )
      }
      return api.patch(`/customers/${id}`, data).then((r) => r.data)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }),
  })
}

export function useDeleteCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.delete(`/customers/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }),
  })
}

export function useCustomerInvoices(customerId: number) {
  return useQuery<ApiCreditInvoice[]>({
    queryKey: ['customer-invoices', customerId],
    queryFn: () => isLocalMode
      ? localGetCreditInvoices(customerId).then((l) => l.map((i): ApiCreditInvoice => ({
          id: hashUUID(i.id), order_number: i.id.slice(0, 8).toUpperCase(), total: i.total,
          amount_paid: i.paid, outstanding: i.outstanding, created_at: i.created_at,
        })))
      : api.get(`/customers/${customerId}/invoices`).then((r) => r.data),
    enabled: customerId > 0,
    staleTime: 20_000,
  })
}

export function useCustomerPayments(customerId: number) {
  return useQuery<ApiCreditPayment[]>({
    queryKey: ['customer-payments', customerId],
    queryFn: () => isLocalMode
      ? localGetCreditPayments(customerId).then((l) => l.map((p): ApiCreditPayment => ({
          id: p.id, customer_id: p.customer_id, order_id: p.order_id ? hashUUID(p.order_id) : null, amount: p.amount,
          payment_method: p.payment_method, mpesa_ref: p.mpesa_ref, notes: p.notes, created_at: p.created_at,
        })))
      : api.get(`/customers/${customerId}/payments`).then((r) => r.data),
    enabled: customerId > 0,
    staleTime: 20_000,
  })
}

export function useRecordCreditPayment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ customerId, data }: { customerId: number; data: Record<string, unknown> }) => {
      if (isLocalMode) {
        const wanted = data.order_id as number | null
        const target = wanted ? (await localGetCreditInvoices(customerId)).find((i) => hashUUID(i.id) === wanted) : undefined
        await localRecordCreditPayment({
          customerId, amount: data.amount as number, method: (data.payment_method as string) ?? 'cash',
          mpesaRef: (data.mpesa_ref as string | null) ?? null, orderId: target?.id ?? null,
          notes: (data.notes as string | null) ?? null, receivedBy: Number(useAuthStore.getState().user?.id) || null,
        })
        return null
      }
      return api.post(`/customers/${customerId}/payments`, data).then((r) => r.data)
    },
    onSuccess: (_, { customerId }) => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['customer-invoices', customerId] })
      qc.invalidateQueries({ queryKey: ['customer-payments', customerId] })
      qc.invalidateQueries({ queryKey: ['credit-summary'] })
    },
  })
}

export function useCreditSummary() {
  return useQuery({
    queryKey: ['credit-summary'],
    queryFn: () => api.get('/customers/credit/summary').then((r) => r.data),
    staleTime: 30_000,
  })
}

// ── Permissions ───────────────────────────────────────────────────────────

export function usePermissions() {
  return useQuery<ApiPermissions>({
    queryKey: ['permissions'],
    queryFn: () => api.get('/org/permissions').then((r) => r.data),
    staleTime: 60_000,
    enabled: !isLocalMode,
  })
}

export function useUpdatePermissions() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (permissions: Record<string, Record<string, boolean>>) =>
      api.put('/org/permissions', { permissions }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['permissions'] }),
  })
}

// ── Notifications ─────────────────────────────────────────────────────────

export function useNotifications(opts?: { branchId?: number; enabled?: boolean }) {
  const branchId = opts?.branchId
  const enabled = opts?.enabled ?? true
  return useQuery<ApiNotifications>({
    queryKey: ['notifications', branchId],
    queryFn: async () => {
      if (isLocalMode) {
        const items = (await localGetProducts()).filter((p) => p.is_active && p.track_inventory && p.stock_quantity <= p.min_stock)
        const row = (p: (typeof items)[number], type: string) => ({
          type, product_id: p.id, product_name: p.name, current_stock: p.stock_quantity, min_stock: p.min_stock, branch_id: null, branch_name: null,
        })
        const out = items.filter((p) => p.stock_quantity <= 0).map((p) => row(p, 'out_of_stock'))
        const low = items.filter((p) => p.stock_quantity > 0).map((p) => row(p, 'low_stock'))
        return { low_stock: low, out_of_stock: out, low_stock_count: low.length, out_of_stock_count: out.length } as ApiNotifications
      }
      return api.get('/org/notifications', { params: branchId ? { branch_id: branchId } : {} }).then((r) => r.data)
    },
    refetchInterval: 120_000,
    staleTime: 60_000,
    enabled,
  })
}

// ── Audit Logs ────────────────────────────────────────────────────────────

export function useAuditLogs(filters?: { action?: string; entity_type?: string; user_id?: number; date_from?: string; date_to?: string }) {
  return useQuery<ApiAuditLog[]>({
    queryKey: ['audit-logs', filters],
    queryFn: async () => {
      if (isLocalMode) {
        const rows = await localGetAudit({
          action: filters?.action, userId: filters?.user_id, dateFrom: filters?.date_from, dateTo: filters?.date_to, limit: 200,
        })
        return rows.map((r): ApiAuditLog => ({ ...r }))
      }
      return api.get('/audit/', { params: { ...filters, limit: 200 } }).then((r) => r.data)
    },
    staleTime: 20_000,
  })
}

// ── Analytics (for reports) ───────────────────────────────────────────────

/** Reports follow the branch switcher: a head user sees the picked branch, everyone else is pinned by the server. */
function withActiveBranch<T extends { branch_id?: number }>(params: T): T {
  const active = useActiveBranchId()
  return params.branch_id != null || active == null ? params : { ...params, branch_id: active }
}

export function useAnalyticsSummary(rawParams: {
  period?: 'day' | 'week' | 'month'
  date_from?: string
  date_to?: string
  branch_id?: number
}) {
  const params = withActiveBranch(rawParams)
  return useQuery<ApiAnalyticsDailyItem[]>({
    queryKey: ['analytics-summary', params],
    queryFn: async () => {
      if (isLocalMode) {
        const r = periodRange(params.period, params.date_from, params.date_to)
        return dailySeries(r.from, r.to)
      }
      return api.get('/analytics/summary', { params }).then((r) => r.data)
    },
    staleTime: 30_000,
  })
}

export function useAnalyticsByPayment(rawParams: { period?: 'day' | 'week' | 'month'; date_from?: string; date_to?: string; branch_id?: number }) {
  const params = withActiveBranch(rawParams)
  return useQuery({
    queryKey: ['analytics-payment', params],
    queryFn: () => { if (isLocalMode) { const r = periodRange(params.period, params.date_from, params.date_to); return LR.byPayment(r.from, r.to) } return api.get('/analytics/by-payment', { params }).then((r) => r.data) },
    staleTime: 30_000,
  })
}

export function useAnalyticsByCashier(rawParams: { period?: 'day' | 'week' | 'month'; date_from?: string; date_to?: string; branch_id?: number }) {
  const params = withActiveBranch(rawParams)
  return useQuery({
    queryKey: ['analytics-cashier', params],
    queryFn: () => { if (isLocalMode) { const r = periodRange(params.period, params.date_from, params.date_to); return LR.byCashier(r.from, r.to) } return api.get('/analytics/by-cashier', { params }).then((r) => r.data) },
    staleTime: 30_000,
  })
}

// ── Analytics ─────────────────────────────────────────────────────────────

export function useReorderSuggestions(days = 30, branchIdArg?: number) {
  const active = useActiveBranchId()
  const branchId = branchIdArg ?? active
  return useQuery<ReorderSuggestion[]>({
    queryKey: ['reorder-suggestions', days, branchId],
    queryFn: () => isLocalMode ? Promise.resolve([] as ReorderSuggestion[]) :
      api.get('/inventory/analytics/reorder-suggestions', {
        params: { days, branch_id: branchId ?? undefined },
      }).then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useInventoryAging(branchIdArg?: number) {
  const active = useActiveBranchId()
  const branchId = branchIdArg ?? active
  return useQuery<AgingItem[]>({
    queryKey: ['inventory-aging', branchId],
    queryFn: () => isLocalMode ? Promise.resolve([] as AgingItem[]) :
      api.get('/inventory/analytics/aging', {
        params: { branch_id: branchId ?? undefined },
      }).then((r) => r.data),
    staleTime: 60_000,
  })
}

// ── Expenditures ──────────────────────────────────────────────────────────

const expCacheKey = () => `fazi-expenses-cache:${useAuthStore.getState().orgSlug ?? ''}`

export function useExpenditures(rawParams?: { date_from?: string; date_to?: string; category?: string; branch_id?: number }) {
  const params = withActiveBranch(rawParams ?? {})
  const pendingOps = useOutboxStore((st) => st.ops)
  const q = useQuery<ApiExpenditure[]>({
    queryKey: ['expenditures', params],
    queryFn: async () => {
      if (isLocalMode) {
        const l = await localGetExpenses(params?.date_from, params?.date_to, params?.category)
        return l.map((x) => ({ ...x, org_id: 0, branch_id: null } as ApiExpenditure))
      }
      try {
        const data: ApiExpenditure[] = await api.get('/expenditures/', { params }).then((r) => r.data)
        if (isTauri) { try { localStorage.setItem(expCacheKey(), JSON.stringify(data.slice(0, 300))) } catch { /* full */ } }
        return data
      } catch (e) {
        // no connection: use the copy saved the last time we were online
        if (isTauri && !(e as { response?: unknown })?.response) {
          try { return JSON.parse(localStorage.getItem(expCacheKey()) ?? '[]') as ApiExpenditure[] } catch { return [] }
        }
        throw e
      }
    },
    staleTime: 30_000,
  })
  // Expenses saved while offline appear straight away, marked by a negative id until they are sent
  const data = useMemo(() => {
    const waiting: ApiExpenditure[] = pendingOps
      .filter((o) => o.type === 'expense.create')
      .map((o, i) => {
        const p = o.payload as { category: string; amount: number; description?: string; date: string; branch_id?: number; from_till?: boolean }
        return {
          id: -(i + 1), org_id: 0, branch_id: p.branch_id ?? null, category: p.category, amount: p.amount,
          description: p.description ?? null, date: p.date, recorded_by: null, from_till: p.from_till ?? false, created_at: o.created_at,
        }
      })
      .filter((x) =>
        (!params?.date_from || x.date >= params.date_from) && (!params?.date_to || x.date <= params.date_to) &&
        (!params?.category || x.category === params.category))
    return q.data ? [...waiting, ...q.data] : q.data
  }, [q.data, pendingOps, params?.date_from, params?.date_to, params?.category])
  return { ...q, data } as typeof q
}

export function useExpenditureSummary(rawParams?: { date_from?: string; date_to?: string; branch_id?: number }) {
  const params = withActiveBranch(rawParams ?? {})
  return useQuery<ApiExpenditureSummary>({
    queryKey: ['expenditures-summary', params],
    queryFn: async () => {
      if (isLocalMode) {
        const l = await localGetExpenses(params?.date_from, params?.date_to)
        const by: Record<string, number> = {}
        let total = 0
        for (const x of l) { total += x.amount; by[x.category] = (by[x.category] ?? 0) + x.amount }
        return { total, by_category: by } as ApiExpenditureSummary
      }
      return api.get('/expenditures/summary', { params }).then((r) => r.data)
    },
    staleTime: 30_000,
  })
}

export function useCreateExpenditure() {
  const qc = useQueryClient()
  const activeBranch = useActiveBranchId()
  return useMutation({
    mutationFn: (input: { category: string; amount: number; description?: string; date: string; branch_id?: number; from_till?: boolean }) => {
      // a new expense belongs to the branch picked in the top bar
      const data = input.branch_id == null && activeBranch != null ? { ...input, branch_id: activeBranch } : input
      return isLocalMode
        ? localCreateExpense(data.category, data.amount, data.description ?? null, data.date, Number(useAuthStore.getState().user?.id ?? 0) || null, data.from_till ?? false)
        : orQueue('expense.create', data, () => api.post('/expenditures/', data).then((r) => r.data))
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['expenditures'] }); qc.invalidateQueries({ queryKey: ['expenditures-summary'] }); qc.invalidateQueries({ queryKey: ['report-shift'] }) },
  })
}

export function useUpdateExpenditure() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; category?: string; amount?: number; description?: string; date?: string; branch_id?: number; from_till?: boolean }) =>
      isLocalMode ? localUpdateExpense(id, data) : api.patch(`/expenditures/${id}`, data).then((r) => r.data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['expenditures'] }); qc.invalidateQueries({ queryKey: ['expenditures-summary'] }); qc.invalidateQueries({ queryKey: ['report-shift'] }) },
  })
}

export function useDeleteExpenditure() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: number) => { if (isLocalMode) await localDeleteExpense(id); else await api.delete(`/expenditures/${id}`) },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['expenditures'] }); qc.invalidateQueries({ queryKey: ['expenditures-summary'] }); qc.invalidateQueries({ queryKey: ['report-shift'] }) },
  })
}

// ── Org settings ──────────────────────────────────────────────────────────

export function useUpdateOrgSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: { currency?: string; custom_units?: string[]; name?: string; phone?: string; email?: string }) =>
      api.patch('/org/settings', data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-info'] }),
  })
}

// ── M-Pesa ────────────────────────────────────────────────────────────────

const MPESA_CREDS_KEY = ['mpesa-credentials-v2']

export function useMpesaCredentials() {
  return useQuery({
    queryKey: MPESA_CREDS_KEY,
    queryFn: () => api.get('/mpesa/credentials').then((r) => {
      const d = r.data
      // guard against stale single-object cache
      return (Array.isArray(d) ? d : d ? [d] : []) as MpesaCredentialsOut[]
    }),
    retry: false,
  })
}

export function useSaveMpesaCredentials() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: MpesaCredentialsIn) => api.put('/mpesa/credentials', data).then((r) => r.data as MpesaCredentialsOut),
    onSuccess: () => qc.invalidateQueries({ queryKey: MPESA_CREDS_KEY }),
  })
}

export function useDeleteMpesaCredentials() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (environment: 'sandbox' | 'production') => api.delete(`/mpesa/credentials/${environment}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: MPESA_CREDS_KEY }),
  })
}

export function useSetLiveMpesaEnvironment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (environment: 'sandbox' | 'production') =>
      api.post(`/mpesa/credentials/set-live/${environment}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: MPESA_CREDS_KEY }),
  })
}

export function useTestMpesaCredentials() {
  return useMutation({
    mutationFn: (environment: 'sandbox' | 'production') =>
      api.post<{ ok: boolean; message: string }>(`/mpesa/credentials/${environment}/test`).then((r) => r.data),
  })
}

export interface MpesaStatus {
  has_live_credentials: boolean
}

// Lightweight, any-role status check — unlike useMpesaCredentials() (admin-only,
// returns masked secrets + callback URLs), this only exposes a boolean so the
// POS payment flow can ask "is Daraja actually configured?" without needing
// admin access. Cashiers calling useMpesaCredentials() directly got a 403 and
// silently fell back to "not configured", running every STK push in fake
// simulation mode instead of contacting Safaricom.
export function useMpesaStatus() {
  return useQuery({
    queryKey: ['mpesa-status'],
    queryFn: () => api.get('/mpesa/status').then((r) => r.data as MpesaStatus),
  })
}

export function useInitiateStkPush() {
  return useMutation({
    mutationFn: (data: { phone: string; amount: number; order_ref: string }) =>
      api.post('/mpesa/stk-push', data).then((r) => r.data as StkPushResult),
  })
}

export interface UpgradeInitiated {
  checkout_request_id: string
  amount: number
  plan_name: string
  billing_interval: string
  customer_message: string
}

export function useUpgradeSubscription() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: { plan_slug: string; billing_interval: 'monthly' | 'annual'; phone: string }) =>
      api.post('/org/subscription/upgrade', data).then((r) => r.data as UpgradeInitiated),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['subscription'] })
    },
  })
}

export function useBillingConfig() {
  return useQuery({
    queryKey: ['billing-config'],
    queryFn: () => api.get('/billing/config').then((r) => r.data as { paystack_enabled: boolean }),
    staleTime: 5 * 60_000,
  })
}

export function usePaystackCheckout() {
  return useMutation({
    mutationFn: (data: { plan_slug: string; interval: 'monthly' | 'annual' }) =>
      api.post('/billing/checkout', data, { timeout: 25_000 }).then((r) => r.data as { reference: string; authorization_url: string; amount: number }),
  })
}

export function useVerifyPaystack() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (reference: string) =>
      api.get(`/billing/verify/${reference}`).then((r) => r.data as { result: 'activated' | 'already_applied' | 'not_paid' | 'failed' }),
    onSuccess: (data) => {
      if (data.result === 'activated' || data.result === 'already_applied') qc.invalidateQueries({ queryKey: ['subscription'] })
    },
  })
}

export function useQueryUpgradeStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (checkoutRequestId: string) =>
      api.post(`/org/subscription/upgrade/query/${checkoutRequestId}`).then((r) => r.data as StkStatusResult),
    onSuccess: (data) => {
      if (data.status === 'completed') {
        qc.invalidateQueries({ queryKey: ['subscription'] })
      }
    },
  })
}

export function useStkStatus(checkoutRequestId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['stk-status', checkoutRequestId],
    queryFn: () => api.get(`/mpesa/stk-status/${checkoutRequestId}`).then((r) => r.data as StkStatusResult),
    enabled: !!checkoutRequestId && enabled,
    refetchInterval: 3000,
    refetchIntervalInBackground: true,
  })
}

export function useRegisterC2bUrls() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (environment?: 'sandbox' | 'production') =>
      api.post(`/mpesa/register-c2b${environment ? `?environment=${environment}` : ''}`).then((r) => r.data as { ok: boolean }),
    onSuccess: () => qc.invalidateQueries({ queryKey: MPESA_CREDS_KEY }),
  })
}

export function useSimulateC2b() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { phone: string; amount: number; bill_ref?: string }) =>
      api.post('/mpesa/simulate-c2b?environment=sandbox', body).then((r) => r.data as { ok: boolean }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mpesa-transactions'] }),
  })
}

export function useMpesaTransactions(unattachedOnly = false) {
  return useQuery({
    queryKey: ['mpesa-transactions', unattachedOnly],
    queryFn: () => api.get(`/mpesa/transactions?unattached_only=${unattachedOnly}`).then((r) => r.data as MpesaTransactionItem[]),
    refetchInterval: unattachedOnly ? 5000 : false,
  })
}

// Links an existing M-Pesa transaction (picked via the "Select incoming
// payment" picker) to the order it paid for, so it stops showing up as
// unattached. Fire-and-forget from the caller's point of view — a missed
// attach just means the transaction surfaces in the picker again, it's not
// destructive.
export function useAttachMpesaTransaction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ txId, orderId }: { txId: number; orderId: number }) =>
      api.post(`/mpesa/transactions/${txId}/attach`, { order_id: orderId }).then((r) => r.data as { ok: boolean }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mpesa-transactions'] }),
  })
}

export function useMpesaTransactionsByDate(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: ['mpesa-transactions-range', dateFrom, dateTo],
    queryFn: () => isLocalMode ? Promise.resolve([] as MpesaTransactionItem[]) :
      api.get(`/mpesa/transactions?date_from=${dateFrom}&date_to=${dateTo}&limit=500`)
        .then((r) => r.data as MpesaTransactionItem[]),
    enabled: !!dateFrom && !!dateTo,
  })
}

export interface MpesaRecon {
  date_from: string
  date_to: string
  received_total: number
  received_count: number
  recorded_total: number
  recorded_count: number
  unmatched_payments: { id: number; receipt: string | null; phone: string | null; sender_name: string | null; amount: number; created_at: string }[]
  unmatched_total: number
  unverified_sales: { order_id: number; order_number: string; amount: number; mpesa_ref: string | null; cashier: string | null; created_at: string }[]
  unverified_total: number
}

/** Day-end check: M-Pesa money received vs sales recorded as M-Pesa. Online only (no Daraja offline). */
export function useMpesaReconciliation(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: ['mpesa-recon', dateFrom, dateTo],
    queryFn: () => api.get(`/mpesa/reconciliation?date_from=${dateFrom}&date_to=${dateTo}&tz_offset=${-new Date().getTimezoneOffset()}`)
      .then((r) => r.data as MpesaRecon),
    enabled: !isLocalMode && !!dateFrom && !!dateTo,
    retry: false,
  })
}

// ── M-Pesa types ──────────────────────────────────────────────────────────

export interface MpesaCredentialsOut {
  environment: 'sandbox' | 'production'
  shortcode: string
  consumer_key_masked: string
  consumer_secret_masked: string
  passkey_masked: string
  callback_url_override: string | null
  is_active: boolean
  is_live: boolean
  stk_callback_url: string
  c2b_confirmation_url: string
  c2b_validation_url: string
}

export interface MpesaCredentialsIn {
  environment: 'sandbox' | 'production'
  shortcode: string
  consumer_key: string
  consumer_secret: string
  passkey: string
  callback_url_override?: string
}

export interface StkPushResult {
  checkout_request_id: string
  merchant_request_id: string
  response_code: string
  customer_message: string
}

export interface StkStatusResult {
  status: 'pending' | 'completed' | 'failed' | 'cancelled' | 'timeout'
  mpesa_receipt_number: string | null
  result_desc: string | null
  amount: number
  phone: string | null
}

export interface MpesaTransactionItem {
  id: number
  transaction_type: 'stk_push' | 'c2b'
  status: string
  phone: string | null
  sender_name: string | null
  amount: number
  mpesa_receipt_number: string | null
  order_id: number | null
  created_at: string
}

// ── Loyalty ────────────────────────────────────────────────────────────────

export function useLoyaltySettings() {
  return useQuery<ApiLoyaltySettings>({
    queryKey: ['loyalty-settings'],
    queryFn: () => api.get('/loyalty/settings').then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useUpdateLoyaltySettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Partial<ApiLoyaltySettings>) =>
      api.patch('/loyalty/settings', data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['loyalty-settings'] }),
  })
}

// ── eTIMS ──────────────────────────────────────────────────────────────────

export function useEtimsConfig() {
  return useQuery<ApiEtimsConfig | null>({
    queryKey: ['etims-config'],
    queryFn: () => api.get('/etims/config').then((r) => r.data),
    staleTime: 30_000,
  })
}

export function useUpdateEtimsConfig() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Partial<ApiEtimsConfig>) =>
      api.put('/etims/config', data).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['etims-config'] }),
  })
}

export function useTestEtimsConnection() {
  return useMutation({
    mutationFn: () => api.post('/etims/test-connection').then((r) => r.data),
  })
}

export function useEtimsSubmissions(status?: string) {
  return useQuery<ApiEtimsSubmission[]>({
    queryKey: ['etims-submissions', status],
    queryFn: () =>
      api.get('/etims/submissions', { params: status ? { status } : {} }).then((r) => r.data),
    staleTime: 15_000,
    refetchInterval: 30_000,
  })
}

export function useRetryEtimsSubmission() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.post(`/etims/submissions/${id}/retry`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['etims-submissions'] }),
  })
}

// ── Reports ───────────────────────────────────────────────────────────────────

export function useDailySummary(rawParams: { report_date?: string; branch_id?: number }) {
  const params = withActiveBranch(rawParams)
  return useQuery<ApiDailySummary>({
    queryKey: ['report-daily', params],
    queryFn: () => isLocalMode ? LR.dailySummary(params.report_date ?? LR.today()) : api.get('/reports/daily', { params }).then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useShiftReport(rawParams: { report_date?: string; user_id?: number; branch_id?: number }) {
  const params = withActiveBranch(rawParams)
  return useQuery<ApiShiftReport[]>({
    queryKey: ['report-shift', params],
    queryFn: () => isLocalMode ? LR.shiftReport(params.report_date ?? LR.today(), params.user_id) : api.get('/reports/shift', { params }).then((r) => r.data),
    staleTime: 60_000,
  })
}

export function useStockLevels(rawParams: { branch_id?: number; include_zero?: boolean }) {
  const params = withActiveBranch(rawParams)
  return useQuery<ApiStockLevel[]>({
    queryKey: ['report-stock-levels', params],
    queryFn: () => isLocalMode ? LR.stockLevels(params.include_zero) : api.get('/reports/stock-levels', { params }).then((r) => r.data),
    staleTime: 30_000,
  })
}

export function useVoidLog(rawParams: { date_from?: string; date_to?: string; branch_id?: number }) {
  const params = withActiveBranch(rawParams)
  return useQuery<ApiVoidLog[]>({
    queryKey: ['report-voids', params],
    queryFn: () => { if (isLocalMode) { const r = periodRange(undefined, params.date_from, params.date_to); return LR.voidLog(r.from, r.to) } return api.get('/reports/voids', { params }).then((r) => r.data) },
    staleTime: 30_000,
  })
}

// ── Paystack ──────────────────────────────────────────────────────────────────

export interface PaystackPublicKeyOut {
  public_key: string
  is_live: boolean
}

export interface PaystackCredentialsOut {
  public_key: string
  secret_key_masked: string
  is_live: boolean
  is_active: boolean
}

export interface PaystackCredentialsIn {
  public_key: string
  secret_key: string
  is_live: boolean
}

const PAYSTACK_CREDS_KEY = ['paystack-credentials']

export function usePaystackPublicKey() {
  return useQuery<PaystackPublicKeyOut | null>({
    queryKey: ['paystack-public-key'],
    queryFn: () => api.get('/paystack/public-key').then((r) => r.data ?? null),
    staleTime: 5 * 60_000,
  })
}

export function usePaystackCredentials() {
  return useQuery<PaystackCredentialsOut | null>({
    queryKey: PAYSTACK_CREDS_KEY,
    queryFn: () => api.get('/paystack/credentials').then((r) => r.data ?? null),
    staleTime: 60_000,
  })
}

export function useSavePaystackCredentials() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: PaystackCredentialsIn) =>
      api.put('/paystack/credentials', data).then((r) => r.data as PaystackCredentialsOut),
    onSuccess: () => qc.invalidateQueries({ queryKey: PAYSTACK_CREDS_KEY }),
  })
}

export function useDeletePaystackCredentials() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete('/paystack/credentials'),
    onSuccess: () => qc.invalidateQueries({ queryKey: PAYSTACK_CREDS_KEY }),
  })
}

export function useInitializePaystackTransaction() {
  return useMutation({
    mutationFn: (data: { amount: number; email: string; reference?: string }) =>
      api.post('/paystack/initialize', data).then((r) => r.data as { access_code: string; authorization_url: string; reference: string }),
  })
}

export function useVerifyPaystackTransaction() {
  return useMutation({
    mutationFn: (reference: string) =>
      api.get(`/paystack/verify/${reference}`).then((r) => r.data as { status: string; amount: number; reference: string }),
  })
}

export function usePaystackMobileMoney() {
  return useMutation({
    mutationFn: (data: { phone: string; amount: number; email: string; reference?: string }) =>
      api.post('/paystack/mobile-money', data).then((r) => r.data as { reference: string; status: string }),
  })
}

export function usePaystackMobileMoneyStatus(reference: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['paystack-mm-status', reference],
    queryFn: () =>
      api.get(`/paystack/status/${reference}`).then((r) => r.data as { status: string; reference: string; data: Record<string, unknown> }),
    enabled: !!reference && enabled,
    refetchInterval: enabled ? 3000 : false,
  })
}

// ── Self-serve signup ──────────────────────────────────────────────────────

export type BusinessType =
  | 'shop' | 'minimart' | 'supermarket' | 'grocery' | 'retail'
  | 'wholesale' | 'boutique' | 'electronics' | 'bar' | 'restaurant' | 'other'

export interface SignupResult extends TokenResponse {
  org_slug: string
  org_name: string
  trial_ends_at: string | null
}

export function signupErrorMessage(err: unknown): string {
  const e = err as { response?: { data?: { detail?: unknown } }; message?: string }
  const d = e?.response?.data?.detail
  if (typeof d === 'string') return d
  if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg).replace(/^Value error, /, '')
  if (!e?.response) return 'Cannot reach the server. Check your internet connection.'
  return 'Something went wrong. Please try again.'
}

export function useSignupOtpRequest() {
  return useMutation<{ sent: boolean; expires_in: number }, Error, { phone: string }>({
    mutationFn: (body) => api.post('/signup/otp/request', body).then((r) => r.data),
  })
}

export function useSignupOtpVerify() {
  return useMutation<{ signup_token: string }, Error, { phone: string; code: string }>({
    mutationFn: (body) => api.post('/signup/otp/verify', body).then((r) => r.data),
  })
}

export function useSignupComplete() {
  return useMutation<SignupResult, Error, {
    signup_token: string; phone: string; business_name: string; business_type: BusinessType
    owner_name: string; pin: string; device_id: string
  }>({
    mutationFn: (body) => api.post('/signup/complete', body).then((r) => r.data),
  })
}
