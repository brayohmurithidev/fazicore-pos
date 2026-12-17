export type Role = 'admin' | 'manager' | 'cashier' | 'stock'
export type PaymentMethod = 'cash' | 'mpesa' | 'credit' | 'mpesa_cash' | 'card' | 'airtel' | 'bank_transfer' | 'cheque' | 'other'
export type BranchStatus = 'active' | 'inactive'
export type OrderStatus = 'pending' | 'transit' | 'received'

export interface Category {
  id: string
  name: string
  color: string
}

export interface ProductUnit {
  id: number
  name: string
  abbreviation: string | null
  conversion_factor: number
  price: number | null  // null = product.price × factor
  barcode: string | null
  sku: string | null
  is_default: boolean
}

export interface ProductVariant {
  id: number
  name: string
  sku: string | null
  barcode: string | null
  price: number
  cost: number | null
  attributes: Record<string, string> | null
  stock_quantity: number
  is_active: boolean
}

export interface Product {
  id: string
  name: string
  category: string
  price: number
  cost: number
  sku: string
  barcode: string
  stock: number
  minStock: number
  expiryDate: string
  unit: string
  vatRate: number
  imageUrl?: string
  units: ProductUnit[]
  variantCount: number
  variants: ProductVariant[]
  /** Set on a variant added to the cart: the product it belongs to (offers are set there) */
  parentId?: string
}

export interface Branch {
  id: string
  name: string
  location: string
  phone: string
  manager: string
  status: BranchStatus
  monthSales: number
  daysSales: number
}

export interface User {
  id: string
  name: string
  role: Role
  branch: string       // stringified numeric branch_id
  branch_name?: string // display name of the branch
  avatar: string
  photo_url?: string
  pin: string
}

export interface Transaction {
  id: string
  items: number
  total: number
  payment: PaymentMethod
  cashier: string
  time: string
  branch: string
}

export interface PurchaseOrder {
  id: string
  supplier: string
  items: number
  status: OrderStatus
  total: number
  date: string
  branch: string
}

export interface SelectedUnit {
  id: number | null   // null = base unit
  name: string
  abbreviation: string | null
  conversion_factor: number
  price: number       // resolved sell price for this unit
}

export interface CartItem extends Product {
  qty: number
  itemDiscount: number  // percentage 0-100 off this line item
  selectedUnit: SelectedUnit  // which unit is being sold
}

export interface SaleInfo {
  id: string
  items: CartItem[]
  subtotal: number
  total: number
  payment: PaymentMethod
  cashier: string
  branchName?: string
  branchLocation?: string
  notes?: string
  cashTendered?: number
  cashAmount?: number
  mpesaAmount?: number
  mpesaRef?: string
  creditName?: string
  creditPhone?: string
  /** Customer's KRA PIN, when they ask for it on the receipt. Printed for this sale only. */
  customerPin?: string
}

export interface Settings {
  // Business info
  businessName: string
  businessType: string
  country: string
  currency: string
  kraPin: string
  vatNumber: string
  businessEmail: string
  businessPhone: string
  // Payment methods
  cash: boolean
  mpesa: boolean       // legacy: true when either mpesaManual or mpesaStk is on
  mpesaManual: boolean
  mpesaStk: boolean
  credit: boolean
  other: boolean
  // POS behaviour
  requirePin: boolean
  autoPrint: boolean
  /** With auto-print on: still open the receipt window after each sale. Default true. */
  showReceiptAfterSale?: boolean
  lowStockAlerts: boolean
  expiryTracking: boolean
  barcodeMode: boolean
  // Receipt
  receiptPaper: '58mm' | '80mm' | 'a4'
  printerBaudRate: 9600 | 19200 | 38400 | 57600 | 115200
  printerMode: 'serial' | 'cups'
  cupsName: string
  invoiceCupsName?: string   // optional separate printer for credit-sale invoices
  showVat: boolean
  showLogo: boolean
  smsReceipt: boolean
  // What the business shows on receipts and invoices (a missing value means show)
  receiptBranch?: boolean
  receiptPhone?: boolean
  receiptEmail?: boolean
  receiptKraPin?: boolean
  receiptVatNo?: boolean
  receiptCashier?: boolean
  receiptFooter?: string
  /** Business logo as a small PNG data URL (shared with every device online). */
  logoData?: string
  /** This computer's thermal printer prints the logo (off by default: slow on some printers). */
  thermalLogo?: boolean
  receiptWebsite?: string
  // Branches
  branchInventory: boolean
  consolidatedReports: boolean
  stockTransfer: boolean
  // Multi-terminal
  terminalMode: 'standalone' | 'branch_server' | 'client'
  branchServerUrl: string
  serverPort: number
}
