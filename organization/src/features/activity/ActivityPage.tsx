import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import api from "@/lib/api"
import { cn } from "@/lib/utils"
import type { Organization, PlatformAuditEntry } from "@/types"

const GROUPS: { label: string; prefix: string }[] = [
  { label: "All", prefix: "" },
  { label: "Customers", prefix: "org." },
  { label: "Users", prefix: "user." },
  { label: "Billing", prefix: "invoice." },
  { label: "Plans", prefix: "plan." },
  { label: "Licences", prefix: "licence." },
  { label: "Sign-ins", prefix: "admin." },
]

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-KE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })

export default function ActivityPage() {
  const [prefix, setPrefix] = useState("")
  const { data: log = [], isLoading } = useQuery<PlatformAuditEntry[]>({
    queryKey: ["admin", "audit-log", prefix],
    queryFn: () => api.get("/admin/audit-log", { params: { limit: 300, action: prefix || undefined } }).then((r) => r.data),
  })
  const { data: orgs = [] } = useQuery<Organization[]>({
    queryKey: ["admin", "organizations"],
    queryFn: () => api.get("/admin/organizations").then((r) => r.data),
  })
  const nameOf = (id: number | null) => orgs.find((o) => Number(o.id) === id)

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-zinc-900">Activity</h1>
        <p className="text-sm text-zinc-500 mt-0.5">Everything platform admins did, newest first.</p>
      </div>
      <div className="flex flex-wrap gap-0.5 bg-zinc-100 rounded-lg p-1 w-fit">
        {GROUPS.map((g) => (
          <button
            key={g.label}
            onClick={() => setPrefix(g.prefix)}
            className={cn(
              "px-3 py-1.5 text-xs font-medium rounded-md transition-colors",
              prefix === g.prefix ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700",
            )}
          >
            {g.label}
          </button>
        ))}
      </div>
      <div className="bg-white rounded-xl border border-zinc-200 overflow-hidden">
        {isLoading ? (
          <p className="py-10 text-center text-sm text-zinc-400">Loading…</p>
        ) : log.length === 0 ? (
          <p className="py-12 text-center text-sm text-zinc-400">Nothing recorded yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {log.map((e) => {
              const org = nameOf(e.org_id)
              return (
                <li key={e.id} className="px-5 py-3 flex items-start justify-between gap-4 text-sm hover:bg-zinc-50">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs bg-zinc-100 text-zinc-700 px-1.5 py-0.5 rounded">{e.action}</span>
                      {org && (
                        <Link to={`/organizations/${org.id}`} className="text-xs text-zinc-600 hover:underline">{org.name}</Link>
                      )}
                    </div>
                    {e.detail && <p className="text-xs text-zinc-500 break-words">{e.detail}</p>}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs text-zinc-500">{e.admin_name ?? "system"}</p>
                    <p className="text-xs text-zinc-400">{stamp(e.created_at)}</p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
