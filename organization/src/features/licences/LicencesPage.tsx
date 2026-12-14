import { useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { KeyRound, Copy, Plus } from "lucide-react"
import api from "@/lib/api"
import { fmtDate } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

interface Licence {
  id: number
  licence_id: string
  business: string
  contact_name: string | null
  contact_phone: string | null
  platform: string
  licence: string
  price: string | null
  issued_on: string | null
  updates_until: string | null
  status: "active" | "revoked"
  notes: string | null
}

const errText = (e: unknown) =>
  (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? "Something went wrong."

function AddDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ licence: "", contact_name: "", contact_phone: "", price: "", request_code: "", notes: "" })
  const [error, setError] = useState("")
  const add = useMutation({
    mutationFn: () =>
      api.post("/admin/licences", {
        licence: f.licence,
        contact_name: f.contact_name || null,
        contact_phone: f.contact_phone || null,
        request_code: f.request_code || null,
        price: f.price ? Number(f.price) : null,
        notes: f.notes || null,
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin", "licences"] }); onClose() },
    onError: (e) => setError(errText(e)),
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Record a licence</DialogTitle></DialogHeader>
        <p className="text-xs text-zinc-500">
          Sign it on your own machine with <span className="font-mono">python -m app.scripts.licence issue</span>, then paste the result here.
          The server never holds the signing key.
        </p>
        <div className="space-y-3">
          <textarea
            value={f.licence} onChange={set("licence")} rows={4} placeholder="Paste the licence (FZ-… or long text)"
            className="w-full rounded-md border border-zinc-200 p-2 text-xs font-mono"
          />
          <Input value={f.contact_name} onChange={set("contact_name")} placeholder="Contact person" />
          <Input value={f.contact_phone} onChange={set("contact_phone")} placeholder="Phone / WhatsApp" />
          <Input value={f.price} onChange={set("price")} inputMode="numeric" placeholder="Price paid (KES)" />
          <Input value={f.request_code} onChange={set("request_code")} placeholder="Request code they sent (optional)" />
          <Input value={f.notes} onChange={set("notes")} placeholder="Notes" />
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={!f.licence.trim() || add.isPending} onClick={() => add.mutate()} className="bg-zinc-900 text-white hover:bg-zinc-800">
              Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default function LicencesPage() {
  const qc = useQueryClient()
  const [adding, setAdding] = useState(false)
  const { data = [], isLoading } = useQuery<Licence[]>({
    queryKey: ["admin", "licences"],
    queryFn: () => api.get("/admin/licences").then((r) => r.data),
  })
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) => api.patch(`/admin/licences/${id}`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "licences"] }),
  })
  const today = new Date().toISOString().slice(0, 10)

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-zinc-900">Offline licences</h1>
          <p className="text-sm text-zinc-500 mt-0.5">{data.length} sold</p>
        </div>
        <Button onClick={() => setAdding(true)} className="bg-zinc-900 text-white hover:bg-zinc-800">
          <Plus /> Record licence
        </Button>
      </div>
      <div className="bg-white rounded-xl border border-zinc-200 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs font-medium text-zinc-500 bg-zinc-50 border-b border-zinc-100">
              {["Business", "Contact", "Price", "Issued", "Updates until", "Status", ""].map((h) => (
                <th key={h} className="px-4 py-3 whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {isLoading ? (
              <tr><td colSpan={7} className="py-10 text-center text-zinc-400">Loading…</td></tr>
            ) : data.length === 0 ? (
              <tr><td colSpan={7} className="py-12 text-center text-zinc-400">No licences recorded yet.</td></tr>
            ) : data.map((l) => {
              const expired = l.updates_until !== null && l.updates_until < today
              return (
                <tr key={l.id}>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-zinc-400" />
                      <div>
                        <p className="font-medium text-zinc-900">{l.business}</p>
                        <p className="text-xs text-zinc-400 font-mono">{l.licence_id} · {l.platform}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-xs text-zinc-600">{[l.contact_name, l.contact_phone].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-4 py-3.5 text-xs tabular-nums">{l.price ? `KES ${Number(l.price).toLocaleString()}` : "—"}</td>
                  <td className="px-4 py-3.5 text-xs text-zinc-500">{fmtDate(l.issued_on)}</td>
                  <td className={`px-4 py-3.5 text-xs ${expired ? "text-amber-700" : "text-zinc-500"}`}>
                    {fmtDate(l.updates_until)}{expired ? " (ended)" : ""}
                  </td>
                  <td className="px-4 py-3.5 text-xs">{l.status === "active" ? "Active" : <span className="text-red-600">Revoked</span>}</td>
                  <td className="px-4 py-3.5">
                    <div className="flex gap-1 justify-end">
                      <Button size="xs" variant="outline" onClick={() => navigator.clipboard.writeText(l.licence)}><Copy /> Copy</Button>
                      <Button
                        size="xs" variant="outline"
                        onClick={() => setStatus.mutate({ id: l.id, status: l.status === "active" ? "revoked" : "active" })}
                      >
                        {l.status === "active" ? "Revoke" : "Restore"}
                      </Button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-zinc-400">
        Revoking marks it here only. The offline app checks the licence without the internet, so a revoked licence still runs on the machine it was issued for.
      </p>
      {adding && <AddDialog onClose={() => setAdding(false)} />}
    </div>
  )
}
