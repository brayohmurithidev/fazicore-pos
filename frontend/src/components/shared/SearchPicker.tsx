import { ClearButton } from '@/components/shared/ClearButton'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'

export interface PickerItem { value: string; label: string; hint?: string }

/** A dropdown you can type into: click, type part of a name, pick. Opens inline, so it works inside dialogs. */
export function SearchPicker({ items, value, onChange, placeholder = 'Select', searchPlaceholder = 'Search…', disabled, emptyText = 'No match' }: {
  items: PickerItem[]
  value: string
  onChange: (v: string) => void
  placeholder?: string
  searchPlaceholder?: string
  disabled?: boolean
  emptyText?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const selected = items.find((i) => i.value === value)

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return needle ? items.filter((i) => i.label.toLowerCase().includes(needle)) : items
  }, [items, q])

  // Close when clicking elsewhere
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => { setOpen((o) => !o); setQ('') }}
        className="flex h-9 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 text-sm disabled:opacity-50"
      >
        <span className={selected ? undefined : 'text-muted-foreground'}>{selected ? selected.label : placeholder}</span>
        <ChevronDown size={14} className="text-gray-400" />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-white shadow-lg">
          <div className="relative p-2 border-b">
            <Search size={13} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="pl-8 pr-8 h-8" />
            <ClearButton show={!!q} onClear={() => setQ('')} className="right-4" />
          </div>
          <div className="max-h-56 overflow-y-auto py-1">
            {shown.length === 0 && <div className="px-3 py-2 text-sm text-gray-400">{emptyText}</div>}
            {shown.map((i) => (
              <button
                type="button"
                key={i.value}
                onClick={() => { onChange(i.value); setOpen(false) }}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-gray-100 ${i.value === value ? 'bg-gray-50 font-medium' : ''}`}
              >
                <span>{i.label}</span>
                {i.hint && <span className="text-xs text-gray-400">{i.hint}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
