import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { AppShell } from '@/components/layout/AppShell'
import { DevApiCheck } from '@/components/dev/DevApiCheck'
import { FullscreenKeys } from '@/components/desktop/FullscreenKeys'
import { TitleBar } from '@/components/layout/TitleBar'
import { isTauri } from '@/hooks/useTauri'
import { useAuthStore } from '@/stores/auth'
import { RouteError } from '@/components/shared/RouteError'
import { isLocalMode } from '@/lib/local-mode'
import { LicenceGate } from '@/components/licence/LicenceGate'
import type { Role } from '@/types'

const LoginPage = lazy(() => import('@/pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })))
const SignupPage = lazy(() => import('@/pages/auth/SignupPage').then((m) => ({ default: m.SignupPage })))
const DashboardPage = lazy(() => import('@/pages/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const POSPage = lazy(() => import('@/pages/pos/POSPage').then((m) => ({ default: m.POSPage })))
const InventoryPage = lazy(() => import('@/pages/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })))
const SalesPage = lazy(() => import('@/pages/sales/SalesPage').then((m) => ({ default: m.SalesPage })))
const UsersPage = lazy(() => import('@/pages/users/UsersPage').then((m) => ({ default: m.UsersPage })))
const SettingsPage = lazy(() => import('@/pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const CustomersPage = lazy(() => import('@/pages/customers/CustomersPage').then((m) => ({ default: m.CustomersPage })))
const ReportsPage = lazy(() => import('@/pages/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const AuditPage = lazy(() => import('@/pages/audit/AuditPage').then((m) => ({ default: m.AuditPage })))
const ProfilePage = lazy(() => import('@/pages/profile/ProfilePage').then((m) => ({ default: m.ProfilePage })))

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
        <Suspense fallback={null}>
          <RouterProvider router={router} />
        </Suspense>
      </LicenceGate>
    </>
  )
}
