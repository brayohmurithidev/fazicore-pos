import { useEffect, useState } from 'react'
import { CloudOff, AlertTriangle } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { flushOutbox, useOutboxStore } from '@/stores/outbox'
import { isTauri } from '@/hooks/useTauri'
import { useQueryClient } from '@tanstack/react-query'

const LABEL: Record<string, string> = {
  'expense.create': 'Expense',
  'stock.adjust': 'Stock change',
  'stock.count': 'Stock take',
  'order.return': 'Return',
  'attendance.shift': 'Shift',
}

/** Sends offline work when the connection returns, and shows what is waiting or was refused. */
export function OutboxStatus() {
  const pending = useOutboxStore((s) => s.ops.length)
  const rejected = useOutboxStore((s) => s.rejected)
  const dismiss = useOutboxStore((s) => s.dismissRejected)
  const [open, setOpen] = useState(false)

  const qc = useQueryClient()
  // Send, and if anything went through, refresh the screens that show what it changed
  const send = async () => {
    const before = useOutboxStore.getState().ops.length
    await flushOutbox()
    if (useOutboxStore.getState().ops.length < before) {
      for (const k of ['expenditures', 'inventory', 'products', 'orders', 'dashboard', 'stock-counts', 'attendance', 'offline-products-local'])
        void qc.invalidateQueries({ queryKey: [k] })
    }
  }

  useEffect(() => {
    if (!isTauri) return
    void send()
    const onOnline = () => void send()
    window.addEventListener('online', onOnline)
    const t = setInterval(() => void send(), 30_000)
    return () => { window.removeEventListener('online', onOnline); clearInterval(t) }
  }, [])

  if (pending === 0 && rejected.length === 0) return null
  return (
    <>
      {pending > 0 && (
        <button
          onClick={() => void send()}
          title="Saved on this device. Click to try sending now."
          className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1 flex-shrink-0"
        >
          <CloudOff size={13} /> {pending} waiting to send
        </button>
      )}
      {rejected.length > 0 && (
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-full px-2.5 py-1 flex-shrink-0"
        >
          <AlertTriangle size={13} /> {rejected.length} could not be saved
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader><DialogTitle>Could not be saved</DialogTitle></DialogHeader>
          <p className="text-sm text-gray-500">
            These were done without internet and the server refused them. Check each one and enter it again if it is still needed.
          </p>
          <div className="space-y-2 mt-2 max-h-72 overflow-y-auto">
            {rejected.map((r) => (
              <div key={r.op_id} className="border border-gray-200 rounded-lg p-3 text-sm">
                <div className="font-semibold">{LABEL[r.type] ?? r.type} · {new Date(r.created_at).toLocaleString()}</div>
                <div className="text-red-600 text-xs mt-0.5">{r.detail}</div>
                <div className="text-gray-400 text-xs mt-1 break-all">{JSON.stringify(r.payload)}</div>
                <Button size="sm" variant="outline" className="mt-2" onClick={() => dismiss(r.op_id)}>Dismiss</Button>
              </div>
            ))}
            {rejected.length === 0 && <p className="text-sm text-gray-400">Nothing left.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
