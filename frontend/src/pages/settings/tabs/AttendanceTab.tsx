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

function ShiftCard({ record, report }: { record: ApiAttendance; report?: ApiShiftReport }) {
  const [open, setOpen] = useState(false)
  const active = !record.clock_out
  const duration = shiftDuration(record.clock_in, record.clock_out)
  const float = report?.opening_float ?? record.opening_float
  const counted = report?.closing_cash ?? record.closing_cash
  const notes = report?.shift_notes ?? record.shift_notes
  const variance = report?.variance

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
          active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
        )}>
          {record.user_name ? record.user_name.charAt(0).toUpperCase() : <User size={16} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-sm text-gray-900 truncate">{record.user_name ?? `User #${record.user_id}`}</span>
            {active && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-green-700 bg-green-50 px-1.5 py-0.5 rounded-full shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />Clocked In
              </span>
            )}
          </div>
          <div className="text-xs text-gray-500 mt-0.5">
            {fmtTime(record.clock_in)} – {record.clock_out ? fmtTime(record.clock_out) : 'now'}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className={cn('text-base font-bold', active ? 'text-green-700' : 'text-gray-900')}>{duration}</div>
          <div className="text-[10px] text-gray-400 uppercase tracking-wide">Duration</div>
        </div>
        <ChevronDown size={16} className={cn('text-gray-400 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="px-4 pb-4 pt-3 border-t border-gray-100 grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Shift</div>
            <Row label="Clocked in" value={fmtTime(record.clock_in)} />
            <Row label="Clocked out" value={record.clock_out ? fmtTime(record.clock_out) : 'Still working'} />
            <Row label="Time worked" value={duration === 'Active' ? 'In progress' : duration} />
          </div>
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Sales during shift</div>
            {report ? (
              <>
                <Row label="Sales" value={`${report.sales_count} · ${fmtKES(report.sales_total)}`} strong />
                <Row label="Cash sales" value={fmtKES(report.cash_sales)} />
                <Row label="M-Pesa sales" value={fmtKES(report.mpesa_sales)} />
              </>
            ) : (
              <div className="text-xs text-gray-400">No sales details available.</div>
            )}
          </div>
          <div className="space-y-1.5 sm:col-span-2 pt-3 border-t border-gray-100">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">Till cash</div>
            <Row label="Opening float" value={float != null ? fmtKES(float) : 'Not entered'} />
            {report && (report.cash_refunds ?? 0) > 0 && <Row label="Cash refunds" value={`− ${fmtKES(report.cash_refunds ?? 0)}`} />}
            {report && (report.till_expenses ?? 0) > 0 && <Row label="Paid out of till (expenses)" value={`− ${fmtKES(report.till_expenses ?? 0)}`} />}
            {report && <Row label="Expected in drawer" value={fmtKES(report.expected_cash)} strong />}
            <Row label="Counted at clock out" value={counted != null ? fmtKES(counted) : active ? 'Not yet' : 'Not entered'} />
            {variance != null && (
              <Row
                label={variance === 0 ? 'Balanced' : variance > 0 ? 'Over' : 'Short'}
                value={variance === 0 ? 'KES 0' : fmtKES(Math.abs(variance))}
                strong
                tone={variance === 0 ? 'good' : 'bad'}
              />
            )}
            {notes && <div className="text-xs text-gray-500 italic pt-1">"{notes}"</div>}
          </div>
        </div>
      )}
    </div>
  )
}

function SummaryBar({ records }: { records: ApiAttendance[] }) {
  const active = records.filter((r) => !r.clock_out).length
  const completed = records.filter((r) => r.clock_out).length

  const totalMins = records
    .filter((r) => r.clock_out)
    .reduce((s, r) => {
      const mins = (new Date(r.clock_out!).getTime() - new Date(r.clock_in).getTime()) / 60000
      return s + mins
    }, 0)
  const avgHrs = completed > 0 ? (totalMins / completed / 60).toFixed(1) : '—'

  return (
    <div className="grid grid-cols-3 gap-3">
      {[
        { label: 'Total Shifts', value: String(records.length) },
        { label: 'Active Now', value: String(active), highlight: active > 0 },
        { label: 'Avg Duration', value: avgHrs !== '—' ? `${avgHrs}h` : '—' },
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
  const reportFor = (id: number) => reports.find((x) => x.attendance_id === id)

  const stepDate = (delta: number) => {
    const d = new Date(date)
    d.setDate(d.getDate() + delta)
    setDate(toDateStr(d))
  }

  const isToday = date === toDateStr(new Date())
  const displayDate = new Date(date + 'T00:00:00').toLocaleDateString('en-KE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })

  const active = records.filter((r) => !r.clock_out)
  const completed = records.filter((r) => r.clock_out)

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
          <SummaryBar records={records} />

          {active.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                Currently Clocked In ({active.length})
              </div>
              <div className="space-y-2">
                {active.map((r) => <ShiftCard key={r.id} record={r} report={reportFor(r.id)} />)}
              </div>
            </div>
          )}

          {completed.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                Completed Shifts ({completed.length})
              </div>
              <div className="space-y-2">
                {completed.map((r) => <ShiftCard key={r.id} record={r} report={reportFor(r.id)} />)}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
