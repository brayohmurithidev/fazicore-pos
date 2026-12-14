import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { AppShell } from '@/components/layout/AppShell'
import { LoginPage } from '@/pages/auth/LoginPage'
import { SignupPage } from '@/pages/auth/SignupPage'
import { DashboardPage } from '@/pages/dashboard/DashboardPage'
import { POSPage } from '@/pages/pos/POSPage'
import { InventoryPage } from '@/pages/inventory/InventoryPage'
import { SalesPage } from '@/pages/sales/SalesPage'
import { UsersPage } from '@/pages/users/UsersPage'
import { SettingsPage } from '@/pages/settings/SettingsPage'
import { CustomersPage } from '@/pages/customers/CustomersPage'
import { ReportsPage } from '@/pages/reports/ReportsPage'
import { AuditPage } from '@/pages/audit/AuditPage'
import { ProfilePage } from '@/pages/profile/ProfilePage'
import { DevApiCheck } from '@/components/dev/DevApiCheck'
import { FullscreenKeys } from '@/components/desktop/FullscreenKeys'
import { TitleBar } from '@/components/layout/TitleBar'
import { isTauri } from '@/hooks/useTauri'
import { useAuthStore } from '@/stores/auth'
import { RouteError } from '@/components/shared/RouteError'
import { isLocalMode } from '@/lib/local-mode'
import { LicenceGate } from '@/components/licence/LicenceGate'
import type { Role } from '@/types'

function roleHome(role: string): string {
  if (role === 'cashier') return '/pos'
  if (role === 'stock') return '/inventory'
  return '/dashboard'
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user } = useAuthStore()
  if (!user) return <Navigate to="/login" replace />
  return <>{children}</>
}

function RequireRole({ allow, children }: { allow: Role[]; children: React.ReactNode }) {
  const { user } = useAuthStore()
  if (!user) return <Navigate to="/login" replace />
  if (!allow.includes(user.role)) return <Navigate to={roleHome(user.role)} replace />
  return <>{children}</>
}

function RoleHome() {
  const { user } = useAuthStore()
  if (!user) return <Navigate to="/login" replace />
  return <Navigate to={roleHome(user.role)} replace />
}

const router = createBrowserRouter([
  {
    path: '/login',
    // The signed-in shell draws its own title bar; the login screen needs one
    // too, or the frameless desktop window cannot be moved, minimised or closed.
    element: (
      <>
        {isTauri && <div className="fixed top-0 inset-x-0 z-50"><TitleBar /></div>}
        <LoginPage />
      </>
    ),
  },
  {
    path: '/signup',
    element: (
      <>
        {isTauri && <div className="fixed top-0 inset-x-0 z-50"><TitleBar /></div>}
        <SignupPage />
      </>
    ),
  },
  {
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [{
    errorElement: <RouteError />,
    children: [
      { index: true, element: <RoleHome /> },
      { path: '/dashboard',  element: <RequireRole allow={['admin','manager']}><DashboardPage /></RequireRole> },
      { path: '/pos',        element: <RequireRole allow={['admin','manager','cashier']}><POSPage /></RequireRole> },
      { path: '/inventory',  element: <RequireRole allow={['admin','manager','stock']}><InventoryPage /></RequireRole> },
      { path: '/sales',      element: <RequireRole allow={['admin','manager','cashier']}><SalesPage /></RequireRole> },
      { path: '/customers',  element: <RequireRole allow={['admin','manager','cashier']}><CustomersPage /></RequireRole> },
      { path: '/reports',    element: <RequireRole allow={['admin','manager','stock']}><ReportsPage /></RequireRole> },
      { path: '/users',      element: <RequireRole allow={['admin']}><UsersPage /></RequireRole> },
      { path: '/audit',        element: isLocalMode ? <Navigate to="/settings" replace /> : <RequireRole allow={['admin']}><AuditPage /></RequireRole> },
      { path: '/settings',   element: <RequireRole allow={['admin','manager','cashier','stock']}><SettingsPage /></RequireRole> },
      { path: '/profile',    element: <RequireAuth><ProfilePage /></RequireAuth> },
    ],
    }],
  },
  {
    path: '*',
    element: <RequireAuth><RoleHome /></RequireAuth>,
  },
])

export default function App() {
  return (
    <>
      {import.meta.env.DEV && <DevApiCheck />}
      <FullscreenKeys />
      <LicenceGate>
        <RouterProvider router={router} />
      </LicenceGate>
    </>
  )
}
