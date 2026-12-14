import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Check, X } from 'lucide-react'
import { useProducts, useOrders } from '@/lib/queries'
import { isLocalMode } from '@/lib/local-mode'

const DISMISS_KEY = 'fazi-getting-started-dismissed'

/** First-run checklist: shows until the shop has products and a first sale. */
export function GettingStarted() {
  const navigate = useNavigate()
  const { data: products, isLoading: loadingP } = useProducts()
  const { data: orders, isLoading: loadingO } = useOrders(1)
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1')

  if (dismissed || loadingP || loadingO) return null
  const hasProducts = (products?.length ?? 0) > 0
  const hasSale = (orders?.length ?? 0) > 0
  if (hasProducts && hasSale) return null

  const steps = [
    { done: true, label: 'Create your shop', action: null as null | (() => void), cta: '' },
    { done: hasProducts, label: 'Add your products', action: () => navigate('/inventory'), cta: 'Add products' },
    { done: hasSale, label: 'Ring your first sale', action: () => navigate('/pos'), cta: 'Open the till' },
  ]
  const next = steps.find((s) => !s.done)

  return (
    <div className="mb-5 sm:mb-6 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-bold text-gray-900">Get ready to sell</h2>
          {!isLocalMode && <p className="text-sm text-gray-500 mt-0.5">Your 14-day trial starts with your first sale.</p>}
        </div>
        <button
          aria-label="Hide checklist"
          onClick={() => { localStorage.setItem(DISMISS_KEY, '1'); setDismissed(true) }}
          className="text-gray-300 hover:text-gray-600"
        >
          <X size={16} />
        </button>
      </div>
      <ul className="mt-3 space-y-2">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center gap-2.5 text-sm">
            <span className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${
              s.done ? 'bg-emerald-500 text-white' : 'border-2 border-gray-300'
            }`}>
              {s.done && <Check size={12} strokeWidth={3} />}
            </span>
            <span className={s.done ? 'text-gray-400 line-through' : 'text-gray-800 font-medium'}>{s.label}</span>
          </li>
        ))}
      </ul>
      {next?.action && (
        <button
          onClick={next.action}
          className="mt-4 text-sm font-semibold px-4 py-2.5 bg-amber-500 text-white rounded-lg hover:bg-amber-600 transition-colors"
        >
          {next.cta}
        </button>
      )}
    </div>
  )
}
