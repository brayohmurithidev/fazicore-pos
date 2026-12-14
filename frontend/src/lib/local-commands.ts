import { invoke } from '@tauri-apps/api/core'

// ── Types (mirror Rust structs) ───────────────────────────────────────────────

export interface LocalUser {
  id: number
  name: string
  role: string
  is_active: boolean
}

export interface LocalProduct {
  id: number
  name: string
  price: number
  cost: number | null
  sku: string | null
  barcode: string | null
  unit: string
  category_id: number | null
  category_name: string | null
  stock_quantity: number
  min_stock: number
  image_url: string | null
  local_image_path: string | null
  vat_rate: number
  is_active: boolean
  track_inventory: boolean
  is_local: boolean
  variant_count?: number | null
  variants_json?: string | null
  units_json?: string | null
}

export interface LocalCustomer {
  id: number
  name: string
  phone: string | null
  email: string | null
  credit_balance: number
}

export interface LocalOrderItem {
  product_id: number
  name: string
  sku: string | null
  qty: number
  price: number
  cost: number | null
  vat_rate: number
  subtotal: number
}

export interface LocalOrder {
  id: string
  total: number
  subtotal: number
  tax: number
  discount: number
  payment_method: string
  amount_tendered: number | null
  change_due: number | null
  customer_id: number | null
  customer_name: string | null
  cashier_id: number | null
  cashier_name: string | null
  branch_id: number | null
  notes: string | null
  items: LocalOrderItem[]
  created_at: string
  /** Running receipt number; missing on sales made before numbering was added. */
  receipt_no?: number | null
}

export interface LocalCategory {
  id: number
  name: string
}

export interface LocalSalesReport {
  total_sales: number
  total_orders: number
  total_tax: number
  total_discount: number
  top_products: { product_id: number; name: string; qty_sold: number; revenue: number }[]
  daily_totals: { date: string; total: number; orders: number }[]
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export const localCountUsers = () =>
  invoke<number>('local_count_users')

export const localGetUsers = () =>
  invoke<LocalUser[]>('local_get_users')

export const localCreateUser = (name: string, pin: string, role: string) =>
  invoke<LocalUser>('local_create_user', { name, pin, role })

export const localUpdateUser = (
  id: number, name: string, pin: string | null, role: string, isActive: boolean
) => invoke<void>('local_update_user', { id, name, pin, role, isActive })

export const localVerifyPin = (userId: number, pin: string) =>
  invoke<LocalUser | null>('local_verify_pin', { userId, pin })

// ── Products ──────────────────────────────────────────────────────────────────

export const localGetProducts = () =>
  invoke<LocalProduct[]>('db_get_products')

export const localCreateProduct = (args: {
  name: string; price: number; cost?: number | null; sku?: string | null
  barcode?: string | null; unit: string; categoryId?: number | null
  categoryName?: string | null; stockQuantity: number; minStock: number
  vatRate: number; trackInventory: boolean
}) => invoke<LocalProduct>('local_create_product', {
  name: args.name, price: args.price, cost: args.cost ?? null,
  sku: args.sku ?? null, barcode: args.barcode ?? null, unit: args.unit,
  categoryId: args.categoryId ?? null, categoryName: args.categoryName ?? null,
  stockQuantity: args.stockQuantity, minStock: args.minStock,
  vatRate: args.vatRate, trackInventory: args.trackInventory,
})

export const localUpdateProduct = (args: {
  id: number; name: string; price: number; cost?: number | null; sku?: string | null
  barcode?: string | null; unit: string; categoryId?: number | null
  categoryName?: string | null; minStock: number; vatRate: number
  isActive: boolean; trackInventory: boolean
}) => invoke<void>('local_update_product', {
  id: args.id, name: args.name, price: args.price, cost: args.cost ?? null,
  sku: args.sku ?? null, barcode: args.barcode ?? null, unit: args.unit,
  categoryId: args.categoryId ?? null, categoryName: args.categoryName ?? null,
  minStock: args.minStock, vatRate: args.vatRate,
  isActive: args.isActive, trackInventory: args.trackInventory,
})

export const localDeleteProduct = (id: number) =>
  invoke<void>('local_delete_product', { id })

export const localAdjustInventory = (productId: number, qtyChange: number) =>
  invoke<void>('local_adjust_inventory', { productId, qtyChange })

// ── Categories ────────────────────────────────────────────────────────────────

export const localGetCategories = () =>
  invoke<LocalCategory[]>('local_get_categories')

export const localCreateCategory = (name: string) =>
  invoke<LocalCategory>('local_create_category', { name })

// ── Customers ─────────────────────────────────────────────────────────────────

export const localGetCustomers = () =>
  invoke<LocalCustomer[]>('db_get_customers')

export const localCreateCustomer = (name: string, phone?: string | null, email?: string | null) =>
  invoke<LocalCustomer>('local_create_customer', { name, phone: phone ?? null, email: email ?? null })

export const localUpdateCustomer = (id: number, name: string, phone?: string | null, email?: string | null) =>
  invoke<void>('local_update_customer', { id, name, phone: phone ?? null, email: email ?? null })

// ── Orders ────────────────────────────────────────────────────────────────────

export const localCommitOrder = (order: LocalOrder) =>
  invoke<number>('local_commit_order', { order })

// Dates typed in the app are the shop's calendar days; orders are stored as UTC timestamps.
// Turn "2026-12-12" into the exact start / end of that local day so a day filter matches the whole day.
const dayStart = (d: string) => (d.length === 10 ? new Date(`${d}T00:00:00`).toISOString() : d)
const dayEnd = (d: string) => (d.length === 10 ? new Date(`${d}T23:59:59.999`).toISOString() : d)

export const localGetOrders = (
  limit = 100, offset = 0, fromDate?: string, toDate?: string
) => invoke<LocalOrder[]>('local_get_orders', {
  limit, offset,
  fromDate: fromDate ? dayStart(fromDate) : null,
  toDate: toDate ? dayEnd(toDate) : null,
})

export const localGetSalesReport = (fromDate: string, toDate: string) =>
  invoke<LocalSalesReport>('local_get_sales_report', { fromDate: dayStart(fromDate), toDate: dayEnd(toDate) })

// ── Expenses + shifts (standalone) ────────────────────────────────────────────

export interface LocalExpense {
  id: number; category: string; amount: number; description: string | null
  date: string; recorded_by: number | null; from_till: boolean; created_at: string
}
export interface LocalShift {
  id: number; user_id: number; user_name: string | null; clock_in: string; clock_out: string | null
  date: string; opening_float: number | null; closing_cash: number | null; expected_cash: number; till_expenses: number
}

export const localCreateExpense = (category: string, amount: number, description: string | null, date: string, recordedBy: number | null, fromTill = false) =>
  invoke<LocalExpense>('local_create_expense', { category, amount, description, date, recordedBy, fromTill })
export const localGetExpenses = (fromDate?: string, toDate?: string, category?: string) =>
  invoke<LocalExpense[]>('local_get_expenses', { fromDate: fromDate ?? null, toDate: toDate ?? null, category: category ?? null })
export const localUpdateExpense = (id: number, f: { category?: string; amount?: number; description?: string; date?: string; from_till?: boolean }) =>
  invoke<void>('local_update_expense', { id, category: f.category ?? null, amount: f.amount ?? null, description: f.description ?? null, date: f.date ?? null, fromTill: f.from_till ?? null })
export const localDeleteExpense = (id: number) => invoke<void>('local_delete_expense', { id })

export const localClockIn = (userId: number, userName: string, clockIn: string, date: string) =>
  invoke<LocalShift>('local_clock_in', { userId, userName, clockIn, date })
export const localSetOpeningFloat = (id: number, amount: number) =>
  invoke<LocalShift>('local_set_opening_float', { id, amount })
export const localClockOut = (id: number, clockOut: string, closingCash?: number | null) =>
  invoke<LocalShift>('local_clock_out', { id, clockOut, closingCash: closingCash ?? null })
export const localGetShifts = (forDate?: string) =>
  invoke<LocalShift[]>('local_get_shifts', { forDate: forDate ?? null })

export const localReturnItems = (
  orderId: string, lines: { item_index: number; qty: number }[], reason: string | null, restock: boolean, returnedBy: number | null,
) => invoke<{ refund_amount: number; refund_method: string }>('local_return_items', { orderId, lines, reason, restock, returnedBy })

export const localGetSetting = (key: string) => invoke<string | null>('local_get_setting', { key })
export const localSetSetting = (key: string, value: string) => invoke<void>('local_set_setting', { key, value })

export const localUpdateCategory = (id: number, name: string) => invoke<void>('local_update_category', { id, name })
export const localDeleteCategory = (id: number) => invoke<void>('local_delete_category', { id })

export const localVoidOrder = (orderId: string, reason: string | null, voidedBy: number | null) =>
  invoke<void>('local_void_order', { orderId, reason, voidedBy })
export const localGetVoids = () => invoke<[string, string | null][]>('local_get_voids')

export interface LocalCreditInvoice { id: string; total: number; paid: number; outstanding: number; created_at: string }
export interface LocalCreditPayment {
  id: number; customer_id: number; order_id: string | null; amount: number; payment_method: string
  mpesa_ref: string | null; notes: string | null; created_at: string
}
export const localGetCreditInvoices = (customerId: number) => invoke<LocalCreditInvoice[]>('local_get_credit_invoices', { customerId })
export const localGetCreditPayments = (customerId: number) => invoke<LocalCreditPayment[]>('local_get_credit_payments', { customerId })
export const localRecordCreditPayment = (a: {
  customerId: number; amount: number; method: string; mpesaRef?: string | null
  orderId?: string | null; notes?: string | null; receivedBy?: number | null
}) => invoke<number>('local_record_credit_payment', {
  customerId: a.customerId, amount: a.amount, method: a.method, mpesaRef: a.mpesaRef ?? null,
  orderId: a.orderId ?? null, notes: a.notes ?? null, receivedBy: a.receivedBy ?? null,
})
export const localSetVariants = (productId: number, variantsJson: string) => invoke<void>('local_set_variants', { productId, variantsJson })
export const localSetUnits = (productId: number, unitsJson: string) => invoke<void>('local_set_units', { productId, unitsJson })

export interface LocalAuditEntry {
  id: number
  user_id: number | null
  user_name: string | null
  action: string
  entity_type: string | null
  entity_id: number | null
  entity_name: string | null
  details: Record<string, unknown> | null
  created_at: string
}

export const localGetAudit = (p: { action?: string; userId?: number; dateFrom?: string; dateTo?: string; limit?: number }) =>
  invoke<LocalAuditEntry[]>('local_get_audit', { action: p.action ?? null, userId: p.userId ?? null, dateFrom: p.dateFrom ?? null, dateTo: p.dateTo ?? null, limit: p.limit ?? 200 })

/** Write a sign-in security event (lockout, PIN reset) for someone who is not signed in. */
export const localAuditEvent = (action: 'user.locked_out' | 'user.pin_reset' | 'auth.login_failed', userId: number, userName: string, details: object = {}) =>
  invoke<void>('local_audit_event', { action, userId, userName, details: JSON.stringify(details) })
