import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Printer, MessageSquare, Loader2 } from 'lucide-react'
import { useSettingsStore } from '@/stores/settings'
import { printReceipt } from '@/lib/print'
import { receiptFields } from '@/lib/receiptFields'
import { printESCPOS } from '@/lib/escpos'
import { isTauri } from '@/hooks/useTauri'
import type { SaleInfo } from '@/types'
import { fmtQty, lineAmount } from '@/lib/qty'

interface Props {
  open: boolean
  onClose: () => void
  sale: SaleInfo | null
}

export function ReceiptModal({ open, onClose, sale }: Props) {
  const { settings } = useSettingsStore()
  const [printing, setPrinting] = useState(false)
  const [full, setFull] = useState(false) // full receipt preview; off = small Sale complete panel
  const close = () => { setFull(false); onClose() }

  async function handlePrint() {
    if (!sale) return
    setPrinting(true)
    try {
      if (isTauri) {
        if (sale.payment === 'credit' && settings.receiptPaper === 'a4') {
          // A4 paper chosen: the invoice is a full-page letterhead document
          printReceipt(sale, settings)
        } else {
          // Receipts and credit invoices go to the thermal printer. A credit invoice used to
          // print twice here (A4 preview and thermal); now it falls back to the preview only
          // when there is no printer.
          const ok = await printESCPOS(sale, settings)
          // No thermal printer: open the normal Windows print window instead of doing nothing,
          // so any printer (or Save as PDF) can be used.
          if (!ok) printReceipt(sale, settings)
        }
      } else {
        const ok = await printESCPOS(sale, settings)
        if (!ok) printReceipt(sale, settings)
      }
    } catch {
      if (sale.payment === 'credit' || !isTauri) printReceipt(sale, settings)
    } finally {
      setPrinting(false)
    }
  }
  if (!sale) return null

  const biz = {
    name: settings.businessName || 'My Business',
    type: settings.businessType || '',
    email: settings.businessEmail || '',
    phone: settings.businessPhone || '',
    pin: settings.kraPin || '',
    vatNo: settings.vatNumber || '',
  }

  const rf = receiptFields(sale, settings)
  const isCredit = sale.payment === 'credit'
  const now = new Date()
  const dateStr = now.toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' })
  const timeStr = now.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })
  const vatTotal = sale.items.reduce((s, i) => s + (i.vatRate > 0 ? i.price * i.qty * i.vatRate / (1 + i.vatRate) : 0), 0)
  const vatRates = [...new Set(sale.items.filter(i => i.vatRate > 0).map(i => Math.round(i.vatRate * 100)))]
  const vatLabel = vatRates.length === 1 ? `VAT (${vatRates[0]}%)` : 'VAT (incl.)'
  const showVat = settings.showVat && !!settings.vatNumber?.trim() && vatTotal > 0
  const showLogo = settings.showLogo
  const showSms = settings.smsReceipt

  const discountAmt = Math.max(0, Math.round(sale.subtotal - sale.total))

  // Full-page invoice preview only when A4 paper is chosen; otherwise the credit invoice
  // prints on the thermal printer, so the preview below shows that layout.
  if (isCredit && settings.receiptPaper === 'a4') return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Invoice Preview</DialogTitle></DialogHeader>
        <div className="border border-gray-200 rounded-lg p-7 mb-4 bg-white receipt-print">
          <div className="flex justify-between items-start mb-5">
            <div>
              {showLogo && (
                <div className="w-14 h-14 rounded-lg bg-gray-100 border border-gray-200 flex items-center justify-center mb-2 text-[10px] font-bold text-gray-400 tracking-widest">LOGO</div>
              )}
              <div className="font-extrabold text-lg text-gray-900 mb-0.5 leading-tight">{biz.name}</div>
              {rf.branchName && <div className="text-sm font-semibold text-gray-700">{rf.branchName}</div>}
              {rf.branchLocation && <div className="text-xs text-gray-500">{rf.branchLocation}</div>}
              {(rf.phone || rf.email) && (
                <div className="text-xs text-gray-500">
                  {[rf.phone, rf.email, rf.website].filter(Boolean).join(' | ')}
                </div>
              )}
              {rf.kraPin && <div className="text-xs text-gray-500">KRA PIN: {rf.kraPin}</div>}
              {rf.vatNo && <div className="text-xs text-gray-500">VAT: {rf.vatNo}</div>}
            </div>
            <div className="text-right">
              <div className="text-2xl font-extrabold text-gray-900 tracking-tight">INVOICE</div>
              <div className="text-xs text-gray-500 mt-1">#{sale.id}</div>
              <div className="text-xs text-gray-500">{dateStr} · {timeStr}</div>
            </div>
          </div>
          <div className="bg-gray-50 rounded-md px-3.5 py-2.5 mb-5">
            <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Bill To</div>
            <div className="font-bold text-sm text-gray-900">{sale.creditName}</div>
            <div className="text-sm text-gray-500">{sale.creditPhone}</div>
            {rf.customerPin && <div className="text-sm text-gray-500">PIN: {rf.customerPin}</div>}
          </div>
          <table className="w-full text-sm mb-4 border-collapse">
            <thead>
              <tr className="border-b-2 border-gray-900">
                <th className="text-left py-1.5 font-bold">Item</th>
                <th className="text-right py-1.5 font-bold">Qty</th>
                <th className="text-right py-1.5 font-bold">Unit</th>
                <th className="text-right py-1.5 font-bold">Total</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((item, i) => (
                <tr key={i} className="border-b border-gray-100">
                  <td className="py-2 text-gray-700">{item.name}</td>
                  <td className="py-2 text-right text-gray-700">{fmtQty(item.qty)}</td>
                  <td className="py-2 text-right text-gray-700">KES {item.price.toLocaleString()}</td>
                  <td className="py-2 text-right font-semibold">KES {lineAmount(item.price, item.qty).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-end">
            <div className="w-56 text-sm">
              <div className="flex justify-between mb-0.5">
                <span>Subtotal</span><span>KES {sale.subtotal.toLocaleString()}</span>
              </div>
              {showVat && (
                <div className="flex justify-between text-gray-500 mb-0.5">
                  <span>{vatLabel}</span><span>KES {Math.round(vatTotal).toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between font-extrabold text-base border-t-2 border-gray-900 mt-2 pt-2">
                <span>Total Due</span><span>KES {sale.total.toLocaleString()}</span>
              </div>
            </div>
          </div>
          {sale.notes && (
            <div className="mt-4 p-3 bg-gray-50 rounded-md text-sm text-gray-600">
              <span className="font-semibold text-gray-700">Note: </span>{sale.notes}
            </div>
          )}
          <div className="mt-6 pt-4 border-t border-gray-100 flex justify-between text-[11px] text-gray-400">
            <span>{rf.cashier ? `Cashier: ${rf.cashier}` : ''}</span>
            <span>Powered by Fazistore</span>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={handlePrint} disabled={printing}>
            {printing ? <Loader2 size={14} className="mr-2 animate-spin" /> : <Printer size={14} className="mr-2" />} Print Invoice
          </Button>
          {showSms && (
            <Button variant="outline" className="flex-1" onClick={() => alert('SMS receipt feature coming soon')}>
              <MessageSquare size={14} className="mr-2" /> Send SMS
            </Button>
          )}
          <Button className="flex-1" onClick={close}>New Sale</Button>
        </div>
      </DialogContent>
    </Dialog>
  )

  const rc = { fontFamily: "'Courier New', monospace", fontSize: 12 }

  // A normal receipt needs no review: show a small "Sale complete" panel with the change due in big
  // type. The full preview is one tap away. Credit invoices keep the full preview.
  if (!isCredit && !full) {
    const tendered = sale.cashTendered ?? 0
    const changeDue = sale.payment === 'cash' && tendered > sale.total ? tendered - sale.total : 0
    return (
      <Dialog open={open} onOpenChange={(v) => !v && close()}>
        <DialogContent className="sm:max-w-[380px]">
          <DialogHeader><DialogTitle>Sale complete</DialogTitle></DialogHeader>
          <div className="text-center py-2">
            <div className="text-xs text-gray-400 uppercase tracking-wide">Total</div>
            <div className="text-3xl font-extrabold text-gray-900">KES {sale.total.toLocaleString()}</div>
            {sale.payment === 'cash' && (
              <div className={`mt-3 rounded-xl px-4 py-3 ${changeDue > 0 ? 'bg-green-50' : 'bg-gray-50'}`}>
                <div className="text-xs text-gray-500 uppercase tracking-wide">Change due</div>
                <div className={`text-4xl font-extrabold ${changeDue > 0 ? 'text-green-700' : 'text-gray-900'}`}>KES {changeDue.toLocaleString()}</div>
              </div>
            )}
            <div className="text-xs text-gray-400 mt-3">Receipt #{sale.id}</div>
            <button type="button" onClick={() => setFull(true)} className="text-xs font-semibold text-amber-700 hover:underline mt-1">View receipt</button>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={handlePrint} disabled={printing}>
              {printing ? <Loader2 size={14} className="mr-2 animate-spin" /> : <Printer size={14} className="mr-2" />} Print
            </Button>
            <Button className="flex-1" autoFocus onClick={close}>New Sale</Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-[400px] max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{isCredit ? 'Invoice Preview' : 'Receipt Preview'}</DialogTitle></DialogHeader>
        <div className="flex justify-center mb-4">
          <div style={{ ...rc, background: '#fff', border: '1px solid #ddd', padding: '20px 24px', width: 280, boxShadow: '2px 2px 8px rgba(0,0,0,0.08)' }} className="receipt-print">
            <div className="text-center mb-2.5" style={rc}>
              {showLogo && (
                <div style={{ width: 48, height: 48, background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 6px', fontSize: 9, fontWeight: 700, color: '#9ca3af', letterSpacing: 2 }}>LOGO</div>
              )}
              <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: 1 }}>{biz.name.toUpperCase()}</div>
              {rf.branchName && <div style={{ fontSize: 12, fontWeight: 600 }}>{rf.branchName}</div>}
              {rf.branchLocation && <div style={{ fontSize: 11 }}>{rf.branchLocation}</div>}
              {(rf.phone || rf.email) && (
                <div style={{ fontSize: 11 }}>{[rf.phone, rf.email, rf.website].filter(Boolean).join(' | ')}</div>
              )}
              {rf.kraPin && <div style={{ fontSize: 11 }}>KRA PIN: {rf.kraPin}</div>}
              {rf.vatNo && <div style={{ fontSize: 11 }}>VAT: {rf.vatNo}</div>}
            </div>
            <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
            <div style={{ fontSize: 11, marginBottom: 6 }}>
              {isCredit && <div style={{ fontWeight: 700 }}>INVOICE</div>}
              <div>Receipt: #{sale.id}</div>
              <div>Date: {dateStr} {timeStr}</div>
              {rf.cashier && <div>Cashier: {rf.cashier}</div>}
              {rf.customerPin && <div>Customer PIN: {rf.customerPin}</div>}
            </div>
            {isCredit && sale.creditName && (
              <>
                <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
                <div style={{ fontSize: 11, marginBottom: 6 }}>
                  <div style={{ fontWeight: 700 }}>Bill To:</div>
                  <div>{sale.creditName}</div>
                  {sale.creditPhone && <div>{sale.creditPhone}</div>}
                </div>
              </>
            )}
            <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
            {sale.items.map((item, i) => (
              <div key={i} style={{ marginBottom: 3 }}>
                <div style={{ fontWeight: 600 }}>{item.name}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                  <span>{fmtQty(item.qty)} x KES {item.price.toLocaleString()}</span>
                  <span>KES {lineAmount(item.price, item.qty).toLocaleString()}</span>
                </div>
              </div>
            ))}
            <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>Subtotal</span><span>KES {sale.subtotal.toLocaleString()}</span></div>
            {discountAmt > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>Discount</span><span>-KES {discountAmt.toLocaleString()}</span></div>}
            {showVat && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>{vatLabel}</span><span>KES {Math.round(vatTotal).toLocaleString()}</span></div>}
            <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 14 }}>
              <span>TOTAL</span><span>KES {sale.total.toLocaleString()}</span>
            </div>
            <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
            {sale.payment === 'mpesa_cash' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>Cash</span><span>KES {(sale.cashAmount || 0).toLocaleString()}</span></div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>M-Pesa</span><span>KES {(sale.mpesaAmount || 0).toLocaleString()}</span></div>
                {sale.mpesaRef && <div style={{ fontSize: 10 }}>Ref: {sale.mpesaRef}</div>}
              </>
            )}
            {sale.payment === 'mpesa' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>M-Pesa</span><span>KES {sale.total.toLocaleString()}</span></div>
                {sale.mpesaRef && <div style={{ fontSize: 10 }}>Ref: {sale.mpesaRef}</div>}
              </>
            )}
            {sale.payment === 'cash' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>Cash</span><span>KES {(sale.cashTendered || sale.total).toLocaleString()}</span></div>
                {(sale.cashTendered || 0) > sale.total && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span>Change</span><span>KES {((sale.cashTendered || 0) - sale.total).toLocaleString()}</span></div>
                )}
              </>
            )}
            {isCredit && (
              <div style={{ fontWeight: 700, fontSize: 12 }}>Amount Due: KES {sale.total.toLocaleString()}</div>
            )}
            {sale.notes && (
              <>
                <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
                <div style={{ fontSize: 11, fontStyle: 'italic', color: '#555' }}>Note: {sale.notes}</div>
              </>
            )}
            <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />
            <div style={{ textAlign: 'center', fontSize: 11, marginTop: 6 }}>
              <div>{rf.footer}</div>
              <div style={{ marginTop: 4 }}>Powered by Fazistore</div>
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={handlePrint} disabled={printing}>
            {printing ? <Loader2 size={14} className="mr-2 animate-spin" /> : <Printer size={14} className="mr-2" />} Print Receipt
          </Button>
          {showSms && (
            <Button variant="outline" className="flex-1" onClick={() => alert('SMS receipt feature coming soon')}>
              <MessageSquare size={14} className="mr-2" /> Send SMS
            </Button>
          )}
          <Button className="flex-1" onClick={close}>New Sale</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
