import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'

/**
 * One small question about the cash drawer: how much is in it right now.
 * Used when a shift starts ("starting cash") and when it ends ("cash counted").
 * It can always be skipped, so it never gets in the way of selling.
 */
export function TillCashDialog({ mode, onConfirm, onSkip, onCancel, isPending }: {
  mode: 'open' | 'close'
  onConfirm: (amount: number) => void
  onSkip: () => void
  /** Closing without answering (X or click outside). Ends nothing: the shift stays open. */
  onCancel?: () => void
  isPending?: boolean
}) {
  const [value, setValue] = useState('')
  const amount = Number(value)
  const valid = value.trim() !== '' && Number.isFinite(amount) && amount >= 0
  const isOpen = mode === 'open'

  return (
    <Dialog open onOpenChange={(v) => !v && !isPending && (isOpen ? onSkip() : onCancel?.())}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{isOpen ? 'Starting cash' : 'Count the cash drawer'}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-gray-500">
          {isOpen
            ? 'How much cash is in the drawer right now? We use this to check your cash at the end of the day.'
            : 'Count the cash in the drawer and enter the total. Your manager will see if it matches the sales.'}
        </p>
        <div>
          <label className="mb-1 block text-xs text-gray-500">Amount (KES)</label>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && valid && !isPending && onConfirm(amount)}
            placeholder="0"
          />
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={onSkip} disabled={isPending}>
            {isOpen ? 'Skip for now' : 'Clock out without counting'}
          </Button>
          <Button size="sm" onClick={() => onConfirm(amount)} disabled={!valid || isPending}>
            {isPending && <Loader2 size={13} className="mr-1 animate-spin" />}
            {isOpen ? 'Save' : 'Save and clock out'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
