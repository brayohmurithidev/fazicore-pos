import { useAuthStore } from '@/stores/auth'
import { usePermissions } from '@/lib/queries'
import { isLocalMode } from '@/lib/local-mode'

// Same defaults as the server (backend/app/api/v1/org.py DEFAULT_PERMISSIONS).
const DEFAULTS: Record<string, Record<string, boolean>> = {
  cashier: { edit_prices: false, view_reports: false, delete_sales: false, manage_users: false, apply_discounts: true, manage_inventory: false, process_sales: true },
  manager: { edit_prices: true, view_reports: true, delete_sales: true, manage_users: false, apply_discounts: true, manage_inventory: true, process_sales: true },
  stock:   { edit_prices: false, view_reports: false, delete_sales: false, manage_users: false, apply_discounts: false, manage_inventory: true, process_sales: false },
}

/**
 * What the signed-in person may do, following the owner's Settings > Permissions. Admins can always
 * do everything. The offline edition has no server rules, so it allows everything here.
 */
export function useCan() {
  const role = useAuthStore((s) => s.user?.role) ?? ''
  const { data } = usePermissions()
  return (key: string): boolean => {
    if (isLocalMode || role === 'admin') return true
    const saved = data?.permissions?.[role]?.[key]
    return saved ?? DEFAULTS[role]?.[key] ?? false
  }
}
