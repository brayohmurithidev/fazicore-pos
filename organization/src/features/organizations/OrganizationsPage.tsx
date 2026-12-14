import { useState, useMemo } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router"
import {
  useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel,
  createColumnHelper, flexRender, type SortingState,
} from "@tanstack/react-table"
import { Building2, Search, ChevronUp, ChevronDown, ChevronsUpDown, ChevronLeft, ChevronRight, UserPlus } from "lucide-react"
import api from "@/lib/api"
import { ago, cn, fmtDate } from "@/lib/utils"
import { StatusBadge } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { Organization, OrgStatus } from "@/types"

type Tab = OrgStatus | "all" | "attention"

const DAY = 86_400_000

/** Reasons a client needs a look: trial ending, unpaid invoice, gone quiet, at a plan limit. */
export function attentionReasons(o: Organization, now = Date.now()): string[] {
  const out: string[] = []
  if (o.status === "trial" && o.trial_ends_at) {
    const left = (new Date(o.trial_ends_at).getTime() - now) / DAY
    if (left <= 3) out.push(left < 0 ? "Trial ended" : `Trial ends in ${Math.ceil(left)}d`)
  }
  if (o.overdue_invoices > 0) out.push(`${o.overdue_invoices} unpaid invoice${o.overdue_invoices > 1 ? "s" : ""}`)
  if (o.status !== "suspended" && o.status !== "cancelled" && now - new Date(o.created_at).getTime() > 14 * DAY) {
    const last = o.last_sale_at ? new Date(o.last_sale_at).getTime() : 0
    if (now - last > 14 * DAY) out.push(o.last_sale_at ? "No sale in 14 days" : "Never made a sale")
  }
  const over = (n: number, max: number | null) => max !== null && n > max
  if (over(o.user_count, o.max_users) || over(o.active_product_count, o.max_products) || over(o.branch_count, o.max_branches))
    out.push("Over plan limit")
  return out
}

const TABS: { label: string; value: Tab }[] = [
  { label: "All",       value: "all" },
  { label: "Needs attention", value: "attention" },
  { label: "Active",    value: "active" },
  { label: "Trial",     value: "trial" },
  { label: "Suspended", value: "suspended" },
]

const col = createColumnHelper<Organization>()

export default function OrganizationsPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [tab, setTab]       = useState<Tab>("all")
  const [search, setSearch] = useState("")
  const [sorting, setSorting] = useState<SortingState>([])

  const { data: orgs = [], isLoading } = useQuery<Organization[]>({
    queryKey: ["admin", "organizations"],
    queryFn: () => api.get("/admin/organizations").then((r) => r.data),
  })

  const suspendMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/organizations/${id}/suspend`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "organizations"] }),
  })
  const activateMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/organizations/${id}/activate`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "organizations"] }),
  })

  const filtered = useMemo(() => {
    let list =
      tab === "all" ? orgs
      : tab === "attention" ? orgs.filter((o) => attentionReasons(o).length > 0)
      : orgs.filter((o) => o.status === tab)
    if (search.trim()) {
      const q = search.toLowerCase()
      list = list.filter(
        (o) => o.name.toLowerCase().includes(q) || o.slug.toLowerCase().includes(q) || o.email.toLowerCase().includes(q),
      )
    }
    return list
  }, [orgs, tab, search])

  const columns = useMemo(() => [
    col.accessor("name", {
      header: "Organization",
      cell: (info) => (
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-100 shrink-0">
            <Building2 className="h-4 w-4 text-zinc-500" />
          </div>
          <div>
            <p className="font-medium text-zinc-900 whitespace-nowrap">{info.getValue()}</p>
            <p className="text-xs text-zinc-400 font-mono whitespace-nowrap">{info.row.original.slug}</p>
          </div>
        </div>
      ),
    }),
    col.accessor("email", {
      header: "Email",
      cell: (info) => <span className="text-zinc-600 text-xs">{info.getValue()}</span>,
    }),
    col.accessor("country", {
      header: "Country",
      cell: (info) => <span className="text-zinc-600">{info.getValue()}</span>,
    }),
    col.accessor("status", {
      header: "Status",
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    col.display({
      id: "usage",
      header: "Usage",
      cell: ({ row: { original: o } }) => (
        <div className="flex gap-3 text-xs text-zinc-500 tabular-nums">
          <span>{o.max_branches === 1 ? "Single" : o.max_branches === null ? `${o.branch_count}/∞ br` : `${o.branch_count}/${o.max_branches} br`}</span>
          <span>{o.user_count}/{o.max_users === null ? "∞" : o.max_users} usr</span>
          <span>{o.active_product_count}/{o.max_products === null ? "∞" : o.max_products} prod</span>
        </div>
      ),
    }),
    col.display({
      id: "attention",
      header: "Attention",
      cell: ({ row }) => {
        const r = attentionReasons(row.original)
        return r.length ? <span className="text-xs text-amber-700 whitespace-nowrap">{r.join(" · ")}</span> : <span className="text-xs text-zinc-300">—</span>
      },
    }),
    col.accessor("last_login_at", {
      header: "Last login",
      cell: (info) => (
        <div className="text-xs whitespace-nowrap">
          <p className="text-zinc-600">{ago(info.getValue())}</p>
          {info.row.original.last_login_name && (
            <p className="text-zinc-400">{info.row.original.last_login_name}{info.row.original.last_login_source ? ` · ${info.row.original.last_login_source}` : ""}</p>
          )}
        </div>
      ),
    }),
    col.accessor("last_sync_at", {
      header: "Last sync",
      cell: (info) => (
        <div className="text-xs whitespace-nowrap">
          <p className="text-zinc-600">{ago(info.getValue())}</p>
          {info.row.original.last_sync_source && <p className="text-zinc-400">{info.row.original.last_sync_source}</p>}
        </div>
      ),
    }),
    col.accessor("last_sale_at", {
      header: "Last sale",
      cell: (info) => <span className="text-zinc-400 text-xs">{info.getValue() ? fmtDate(info.getValue()!) : "—"}</span>,
    }),
    col.accessor("created_at", {
      header: "Joined",
      cell: (info) => <span className="text-zinc-400 text-xs">{fmtDate(info.getValue())}</span>,
    }),
    col.display({
      id: "actions",
      header: "",
      cell: ({ row }) => {
        const org = row.original
        const isSuspended = org.status === "suspended" || org.status === "cancelled"
        return (
          <Button
            size="xs"
            variant={isSuspended ? "outline" : "destructive"}
            onClick={(e) => {
              e.stopPropagation()
              if (isSuspended) activateMutation.mutate(org.id)
              else suspendMutation.mutate(org.id)
            }}
          >
            {isSuspended ? "Activate" : "Suspend"}
          </Button>
        )
      },
    }),
  ], [suspendMutation, activateMutation])

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 20 } },
  })

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-zinc-900">Customers</h1>
          <p className="text-sm text-zinc-500 mt-0.5">{orgs.length} total</p>
        </div>
        <Button
          onClick={() => navigate("/organizations/new")}
          className="bg-zinc-900 text-white hover:bg-zinc-800"
        >
          <UserPlus />
          Onboard Customer
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex gap-0.5 bg-zinc-100 rounded-lg p-1">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setTab(t.value)}
              className={cn(
                "px-3 py-1.5 text-xs font-medium rounded-md transition-colors",
                tab === t.value ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, slug or email…"
            className="pl-8"
          />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 overflow-hidden">
        {isLoading ? (
          <div className="divide-y divide-zinc-100">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="px-5 py-4 flex gap-4 animate-pulse">
                <div className="h-8 w-8 rounded-lg bg-zinc-100 shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 w-40 bg-zinc-100 rounded" />
                  <div className="h-3 w-24 bg-zinc-100 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="text-left text-xs font-medium text-zinc-500 bg-zinc-50 border-b border-zinc-100">
                    {hg.headers.map((header) => (
                      <th
                        key={header.id}
                        className="px-4 py-3 whitespace-nowrap select-none"
                        onClick={header.column.getToggleSortingHandler()}
                        style={{ cursor: header.column.getCanSort() ? "pointer" : "default" }}
                      >
                        <div className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {header.column.getCanSort() && (
                            <span className="text-zinc-300">
                              {header.column.getIsSorted() === "asc" ? (
                                <ChevronUp className="h-3 w-3" />
                              ) : header.column.getIsSorted() === "desc" ? (
                                <ChevronDown className="h-3 w-3" />
                              ) : (
                                <ChevronsUpDown className="h-3 w-3" />
                              )}
                            </span>
                          )}
                        </div>
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {table.getRowModel().rows.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="text-center py-12 text-sm text-zinc-400">
                      No customers match your filters.
                    </td>
                  </tr>
                ) : (
                  table.getRowModel().rows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => navigate(`/organizations/${row.original.id}`)}
                      className="hover:bg-zinc-50 cursor-pointer transition-colors"
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className="px-4 py-3.5">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {table.getPageCount() > 1 && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-zinc-100 text-xs text-zinc-500">
            <span>Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}</span>
            <div className="flex gap-1">
              <Button size="icon-sm" variant="outline" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button size="icon-sm" variant="outline" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
