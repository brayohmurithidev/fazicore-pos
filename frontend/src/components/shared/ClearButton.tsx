import { X } from 'lucide-react'

/** Small X inside a relative search box. Shows only when there is text. */
export function ClearButton({ show, onClear, className = '' }: { show: boolean; onClear: () => void; className?: string }) {
  if (!show) return null
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label="Clear"
      title="Clear"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClear}
      className={`absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 ${className}`}
    >
      <X size={14} />
    </button>
  )
}
