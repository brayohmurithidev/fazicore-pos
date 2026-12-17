import type { SaleInfo, Settings } from '@/types'

// One place that decides which business details appear on a receipt or invoice, so the thermal
// print, the browser/desktop print, the A4 invoice and the on-screen preview always agree.

export interface ReceiptFields {
  branchName: string
  branchLocation: string
  phone: string
  email: string
  website: string
  kraPin: string
  vatNo: string
  cashier: string
  customerPin: string
  footer: string
  /** Logo data URL when the business shows one, else empty. */
  logo: string
}

export const DEFAULT_RECEIPT_FOOTER = 'Thank you for your purchase!'

export function receiptFields(sale: SaleInfo, s: Settings): ReceiptFields {
  const on = (v: boolean | undefined) => v !== false // a missing setting means "show", as before
  return {
    branchName: on(s.receiptBranch) ? sale.branchName ?? '' : '',
    branchLocation: on(s.receiptBranch) ? sale.branchLocation ?? '' : '',
    phone: on(s.receiptPhone) ? s.businessPhone ?? '' : '',
    email: on(s.receiptEmail) ? s.businessEmail ?? '' : '',
    website: (s.receiptWebsite ?? '').trim(),
    kraPin: on(s.receiptKraPin) ? s.kraPin ?? '' : '',
    vatNo: on(s.receiptVatNo) ? s.vatNumber ?? '' : '',
    cashier: on(s.receiptCashier) ? sale.cashier : '',
    customerPin: sale.customerPin ?? '',
    logo: s.showLogo ? s.logoData ?? '' : '',
    footer: (s.receiptFooter ?? '').trim() || DEFAULT_RECEIPT_FOOTER,
  }
}

/** Kenyan KRA PIN: a letter A or P, nine digits, a letter. e.g. A123456789Z */
export const KRA_PIN_RE = /^[AP]\d{9}[A-Z]$/
export const normalizePin = (v: string) => v.replace(/\s+/g, '').toUpperCase()
