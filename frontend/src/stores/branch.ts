import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useAuthStore } from '@/stores/auth'

// The branch an admin / head manager is currently looking at (null = all branches).
// Everyone else is always pinned to their own branch by the server.
interface BranchState {
  branchId: number | null
  setBranchId: (id: number | null) => void
  // The branch this till (device) belongs to. Used to shorten the login list.
  deviceBranchId: number | null
  setDeviceBranchId: (id: number | null) => void
}

export const useBranchStore = create<BranchState>()(
  persist(
    (set) => ({
      branchId: null,
      setBranchId: (branchId) => set({ branchId }),
      deviceBranchId: null,
      setDeviceBranchId: (deviceBranchId) => set({ deviceBranchId }),
    }),
    { name: 'fazi-active-branch' }
  )
)

/** Admins, and managers with no branch of their own (head managers), can see every branch. */
export function useSeesAllBranches(): boolean {
  const user = useAuthStore((s) => s.user)
  return user?.role === 'admin' || (user?.role === 'manager' && !user?.branch)
}

/** Branch to scope queries to: the switcher choice for head users, own branch for the rest. */
export function useActiveBranchId(): number | undefined {
  const user = useAuthStore((s) => s.user)
  const seesAll = useSeesAllBranches()
  const picked = useBranchStore((s) => s.branchId)
  if (seesAll) return picked ?? undefined
  return user?.branch ? Number(user.branch) || undefined : undefined
}
