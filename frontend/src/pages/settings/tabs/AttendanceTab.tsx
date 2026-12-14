import { useState } from 'react'
import { Clock, Loader2, CalendarDays, User, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAttendanceList, useShiftReport } from '@/lib/queries'
import type { ApiAttendance, ApiShiftReport } from '@/types/api'
import { cn } from '@/lib/utils'

// Moved here from the standalone /attendance page — content unchanged, just
// dropped the page-level header since the Settings tab nav already labels it.

const fmtKES = (n: number) => `KES ${n.toLocaleString('en-KE', { minimumFractionDigits: 0 })}`

function toDateStr(d: Date) {
  return d.toISOString().slice(0, 10)
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })
}

function shiftDuration(clockIn: string, clockOut: string | null): string {
  if (!clockOut) return 'Active'
  const mins = Math.round((new Date(clockOut).getTime() - new Date(clockIn).getTime()) / 60000)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'good' | 'bad' }) {
  return (
    <div className="flex justify-between gap-3 text-xs">
      <span className="text-gray-500">{label}</span>
      <span className={cn('tabular-nums', strong ? 'font-bold text-gray-900' : 'font-medium text-gray-700',
        tone === 'good' && 'text-green-700', tone === 'bad' && 'text-red-600')}>{value}</span>
    </div>
  )
}

const shiftMins = (r: ApiAttendance) =>
  r.clock_out ? Math.max(0, Math.round((new Date(r.clock_out).getTime() - new Date(r.clock_in).getTime()) / 60000)) : 0

function fmtMins(mins: number): string {
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

type PersonDay = { userId: number; name: string; shifts: ApiAttendance[]; active: boolean }

/** One card per person for the day; their shifts sit inside it. */
function PersonCard({ person, reports }: { person: PersonDay; reports: ApiShiftReport[] }) {
  const [open, setOpen] = useState(false)
  const shifts = [...person.shifts].sort((a, b) => a.clock_in.localeCompare(b.clock_in))
  const mins = shifts.reduce((s, r) => s + shiftMins(r), 0)
  const reportFor = (id: number) => reports.find((x) => x.attendance_id === id)
  const mine = shifts.map((r) => reportFor(r.id)).filter((x): x is ApiShiftReport => !!x)
  const salesCount = mine.reduce((s, r) => s + r.sales_count, 0)
  const salesTotal = mine.reduce((s, r) => s + r.sales_total, 0)
  const cash = mine.reduce((s, r) => s + r.cash_sales, 0)
  const mpesa = mine.reduce((s, r) => s + r.mpesa_sales, 0)
  const first = shifts[0]
  const last = shifts[shifts.length - 1]

  return (
    <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 transition-colors"
      >
        <div className={cn(
          'w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-sm font-bold',
          person.active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
        )}>
          {person.name ? person.name.charAt(0).toUpperCase() : <User size={16} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-sm text-gray-900 truncate">{person.name}</span>
            {person.active && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-green-700 bg-green-50 px-1.5 py-0.5 rounded-full shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />Clocked In
              </span>
            )}
          </div>
          <div className="text-xs text-gray-500 mt-0.5">
            {shifts.length} {shifts.length === 1 ? 'shift' : 'shifts'} · {fmtTime(first.clock_in)} – {last.clock_out ? fmtTime(last.clock_out) : 'now'}
            {salesCount > 0 && <> · {salesCount} sales, {fmtKES(salesTotal)}</>}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className={cn('text-base font-bold', person.active ? 'text-green-700' : 'text-gray-900')}>
            {mins > 0 ? fmtMins(mins) : person.active ? 'Active' : '0m'}
          </div>
          <div className="text-[10px] text-gray-400 uppercase tracking-wide">Time worked</div>
        </div>
        <ChevronDown size={16} className={cn('text-gray-400 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="px-4 pb-4 pt-3 border-t border-gray-100 space-y-4">
          {mine.length > 0 && (
            <div className="grid gap-1.5 sm:grid-cols-3">
              <Row label="Sales" value={`${salesCount} · ${fmtKES(salesTotal)}`} strong />
              <Row label="Cash sales" value={fmtKES(cash)} />
              <Row label="M-Pesa sales" value={fmtKES(mpesa)} />
            </div>
          )}
          {shifts.map((r, i) => {
            const rep = reportFor(r.id)
            const isActive = !r.clock_out
            const float = rep?.opening_float ?? r.opening_float
            const counted = rep?.closing_cash ?? r.closing_cash
            const notes = rep?.shift_notes ?? r.shift_notes
            const variance = rep?.variance
            return (
              <div key={r.id} className="rounded-lg border border-gray-100 bg-gray-50/60 px-3 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-800">
                    {shifts.length > 1 ? `Shift ${i + 1} · ` : ''}{fmtTime(r.clock_in)} – {r.clock_out ? fmtTime(r.clock_out) : 'now'}
                  </span>
                  <span className={cn('font-semibold', isActive ? 'text-green-700' : 'text-gray-600')}>
                    {isActive ? 'In progress' : shiftDuration(r.clock_in, r.clock_out)}
                  </span>
                </div>
                <Row label="Opening float" value={float != null ? fmtKES(float) : 'Not entered'} />
                {rep && (rep.cash_refunds ?? 0) > 0 && <Row label="Cash refunds" value={`− ${fmtKES(rep.cash_refunds ?? 0)}`} />}
                {rep && (rep.till_expenses ?? 0) > 0 && <Row label="Paid out of till (expenses)" value={`− ${fmtKES(rep.till_expenses ?? 0)}`} />}
                {rep && <Row label="Expected in drawer" value={fmtKES(rep.expected_cash)} strong />}
                <Row label="Counted at clock out" value={counted != null ? fmtKES(counted) : isActive ? 'Not yet' : 'Not entered'} />
                {variance != null && (
                  <Row
                    label={variance === 0 ? 'Balanced' : variance > 0 ? 'Over' : 'Short'}
                    value={variance === 0 ? 'KES 0' : fmtKES(Math.abs(variance))}
                    strong
                    tone={variance === 0 ? 'good' : 'bad'}
                  />
                )}
                {notes && <div className="text-xs text-gray-500 italic">"{notes}"</div>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SummaryBar({ people }: { people: PersonDay[] }) {
  const active = people.filter((p) => p.active).length
  const totalMins = people.reduce((s, p) => s + p.shifts.reduce((a, r) => a + shiftMins(r), 0), 0)

  return (
    <div className="grid grid-cols-3 gap-3">
      {[
        { label: 'People', value: String(people.length) },
        { label: 'Active Now', value: String(active), highlight: active > 0 },
        { label: 'Hours Worked', value: totalMins > 0 ? fmtMins(totalMins) : '—' },
      ].map(({ label, value, highlight }) => (
        <div key={label} className="bg-white border border-gray-200 rounded-xl px-4 py-3 text-center">
          <div className={cn('text-2xl font-bold', highlight ? 'text-green-700' : 'text-gray-900')}>{value}</div>
          <div className="text-[10px] text-gray-400 uppercase tracking-wide mt-0.5">{label}</div>
        </div>
      ))}
    </div>
  )
}

export function AttendanceTab() {
  const [date, setDate] = useState(toDateStr(new Date()))

  const { data: records = [], isLoading } = useAttendanceList(date)
  const { data: reports = [] } = useShiftReport({ report_date: date })

  const stepDate = (delta: number) => {
    const d = new Date(date)
    d.setDate(d.getDate() + delta)
    setDate(toDateStr(d))
  }

  const isToday = date === toDateStr(new Date())
  const displayDate = new Date(date + 'T00:00:00').toLocaleDateString('en-KE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })

  const people: PersonDay[] = []
  for (const r of records) {
    let p = people.find((x) => x.userId === r.user_id)
    if (!p) { p = { userId: r.user_id, name: r.user_name ?? `User #${r.user_id}`, shifts: [], active: false }; people.push(p) }
    p.shifts.push(r)
    if (!r.clock_out) p.active = true
  }
  // people who are clocked in first, then A to Z
  people.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Date navigator */}
      <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-4 py-3">
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" onClick={() => stepDate(-1)}>
          <ChevronLeft size={15} />
        </Button>
        <div className="flex-1 text-center">
          <div className="flex items-center justify-center gap-2">
            <CalendarDays size={14} className="text-gray-400" />
            <span className="text-sm font-semibold text-gray-900">{displayDate}</span>
            {isToday && (
              <span className="text-[10px] font-bold text-white bg-gray-900 px-1.5 py-0.5 rounded-full">TODAY</span>
            )}
          </div>
        </div>
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" onClick={() => stepDate(1)} disabled={isToday}>
          <ChevronRight size={15} />
        </Button>
        <input
          type="date"
          value={date}
          max={toDateStr(new Date())}
          onChange={(e) => setDate(e.target.value)}
          className="sr-only"
          id="date-pick"
        />
        <Button size="sm" variant="outline" className="h-8 px-2.5 text-xs" onClick={() => document.getElementById('date-pick')?.click()}>
          Jump
        </Button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center h-32">
          <Loader2 size={20} className="animate-spin text-gray-400" />
        </div>
      ) : records.length === 0 ? (
        <div className="text-center py-16 text-gray-400 bg-white border border-gray-200 rounded-xl">
          <Clock size={32} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">No shifts recorded for this date</p>
        </div>
      ) : (
        <>
          <SummaryBar people={people} />
          <div className="space-y-2">
            {people.map((p) => <PersonCard key={p.userId} person={p} reports={reports} />)}
          </div>
        </>
      )}
    </div>
  )
}
