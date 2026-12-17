import React from 'react'
import { Printer, Text, Row, Line, Cut, Br, Image, render } from 'react-thermal-printer'
import type { SaleInfo, Settings } from '@/types'
import { fmtQty, lineAmount } from '@/lib/qty'
import { receiptFields } from '@/lib/receiptFields'

const W = 32 // character columns for 58mm paper

function clip(s: string, max: number) {
  return s.length > max ? s.slice(0, max - 3) + '...' : s
}

function fmt(n: number, cur: string) {
  return `${cur} ${Math.round(n).toLocaleString()}`
}

function padRow(left: string, right: string, width = W): string {
  const gap = width - left.length - right.length
  return left + ' '.repeat(Math.max(1, gap)) + right
}

export async function renderReceipt(sale: SaleInfo, settings: Settings): Promise<Uint8Array> {
  // 58mm paper fits 32 characters, 80mm fits 48. (It was always 32, so 80mm receipts printed narrow.)
  const W = settings.receiptPaper === '58mm' ? 32 : 48
  const cur = settings.currency?.split('—')[0]?.trim() || 'KES'
  const f   = (n: number) => fmt(n, cur)

  const now  = new Date()
  const date = now.toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' })
  const time = now.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })

  const vatTotal = sale.items.reduce(
    (s, i) => s + (i.vatRate > 0 ? (i.price * i.qty * i.vatRate) / (1 + i.vatRate) : 0), 0,
  )
  const showVat     = settings.showVat && !!settings.vatNumber?.trim() && vatTotal > 0.5
  const discountAmt = Math.max(0, Math.round(sale.subtotal - sale.total))
  const tendered    = sale.cashTendered ?? sale.cashAmount ?? sale.total

  const vatRates = [...new Set(sale.items.filter(i => i.vatRate > 0).map(i => Math.round(i.vatRate * 100)))]
  const vatLabel = vatRates.length === 1 ? `VAT (${vatRates[0]}%)` : 'VAT (incl.)'

  const totalLine = padRow('TOTAL', f(sale.total), W)
  const rf = receiptFields(sale, settings)

  const doc = (logo: string) => (
    <Printer type="epson" width={W}>
      {/* ── Header ── */}
      {logo && <Image align="center" src={logo} />}
      <Text align="center" bold size={{ width: 2, height: 2 }}>
        {settings.businessName.toUpperCase()}
      </Text>
      {rf.branchName     && <Text align="center" bold>{clip(rf.branchName, W)}</Text>}
      {rf.branchLocation && <Text align="center">{clip(rf.branchLocation, W)}</Text>}
      {rf.phone  && <Text align="center">{clip(rf.phone, W)}</Text>}
      {rf.email  && <Text align="center">{clip(rf.email, W)}</Text>}
      {rf.website && <Text align="center">{clip(rf.website, W)}</Text>}
      {rf.kraPin && <Text align="center">KRA PIN: {rf.kraPin}</Text>}
      {rf.vatNo  && <Text align="center">VAT: {rf.vatNo}</Text>}

      {/* ── Meta ── */}
      <Line />
      {sale.payment === 'credit' && <Text bold>INVOICE</Text>}
      <Text>Receipt: #{sale.id}</Text>
      <Text>Date:    {date}  {time}</Text>
      {rf.cashier && <Text>Cashier: {rf.cashier}</Text>}
      {rf.customerPin && <Text>Customer PIN: {rf.customerPin}</Text>}

      {sale.payment === 'credit' && sale.creditName && (
        <React.Fragment>
          <Line />
          <Text bold>Bill To:</Text>
          <Text>{sale.creditName}</Text>
          {sale.creditPhone && <Text>{sale.creditPhone}</Text>}
        </React.Fragment>
      )}

      {/* ── Items ── */}
      <Line />
      {sale.items.map((item, i) => (
        <React.Fragment key={i}>
          <Text bold>{clip(item.name, W)}</Text>
          <Row
            left={`  ${fmtQty(item.qty)} x ${cur} ${item.price.toLocaleString()}`}
            right={f(lineAmount(item.price, item.qty))}
          />
        </React.Fragment>
      ))}

      {/* ── Totals ── */}
      <Line />
      <Row left="Subtotal" right={f(sale.subtotal)} />
      {discountAmt > 0 && <Row left="Discount" right={`-${f(discountAmt)}`} />}
      {showVat       && <Row left={vatLabel} right={f(Math.round(vatTotal))} />}
      <Line />
      <Text bold>{totalLine}</Text>
      <Line />

      {/* ── Payment ── */}
      {sale.payment === 'cash' && (
        <React.Fragment>
          <Row left="Cash" right={f(tendered)} />
          {tendered > sale.total && (
            <Row left="Change" right={f(tendered - sale.total)} />
          )}
        </React.Fragment>
      )}
      {sale.payment === 'mpesa' && (
        <React.Fragment>
          <Row left="M-Pesa" right={f(sale.total)} />
          {sale.mpesaRef && <Text>Ref: {sale.mpesaRef}</Text>}
        </React.Fragment>
      )}
      {sale.payment === 'mpesa_cash' && (
        <React.Fragment>
          {sale.cashAmount  && <Row left="Cash"   right={f(sale.cashAmount)} />}
          {sale.mpesaAmount && <Row left="M-Pesa" right={f(sale.mpesaAmount)} />}
          {sale.mpesaRef    && <Text>Ref: {sale.mpesaRef}</Text>}
        </React.Fragment>
      )}
      {sale.payment === 'credit' && (
        <Text bold>Amount Due: {f(sale.total)}</Text>
      )}

      {/* ── Notes ── */}
      {sale.notes && (
        <React.Fragment>
          <Line />
          <Text>{clip(`Note: ${sale.notes}`, W)}</Text>
        </React.Fragment>
      )}

      {/* ── Footer ── */}
      <Line />
      <Text align="center">{clip(rf.footer, W)}</Text>
      <Text align="center">Powered by Fazistore</Text>
      <Br />
      <Br />
      <Br />
      <Cut />
    </Printer>
  )

  // The logo is optional and printer-specific: any failure just prints the receipt without it.
  const logo = settings.thermalLogo ? rf.logo : ''
  if (logo) {
    try { return await render(doc(logo)) } catch { /* print without the logo */ }
  }
  return render(doc(''))
}

export async function renderTestReceipt(settings: Settings): Promise<Uint8Array> {
  const now  = new Date()
  const date = now.toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' })
  const time = now.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })

  const TW = settings.receiptPaper === '58mm' ? 32 : 48
  const ruler = '1234567890'.repeat(5).slice(0, TW)

  return render(
    <Printer type="epson" width={TW}>
      <Text align="center" bold size={{ width: 2, height: 1 }}>TEST PRINT</Text>
      <Br />
      <Text align="center" bold>{clip(settings.businessName.toUpperCase(), TW)}</Text>
      <Line />
      <Text>Date: {date}  {time}</Text>
      <Line />
      <Text>Paper set to: {settings.receiptPaper === '58mm' ? '58mm' : settings.receiptPaper === 'a4' ? 'A4' : '80mm'}</Text>
      <Text>{ruler}</Text>
      <Text>If the numbers above wrap onto a second line, or stop well short of the right edge, change Receipt Paper in Settings.</Text>
      <Line />
      <Text align="center">Printer is working correctly!</Text>
      <Text align="center">Powered by Fazistore</Text>
      <Br />
      <Br />
      <Br />
      <Cut />
    </Printer>,
  )
}
