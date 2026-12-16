import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_SETTINGS } from '@/lib/data'
import type { Settings } from '@/types'
import type { ApiOrgInfo } from '@/types/api'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { isLocalMode } from '@/lib/local-mode'
import { toast } from '@/lib/toast'
import { fromServerSwitches, toServerSwitches } from '@/lib/businessSettings'

interface SettingsState {
  settings: Settings
  seededOrgSlug: string | null   // tracks which org these settings were seeded for
  update: (patch: Partial<Settings>) => void
  seedFromOrg: (orgInfo: ApiOrgInfo) => void
  /** Online app: the server copy of name/phone/email wins on every load. */
  syncProfile: (orgInfo: ApiOrgInfo) => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      settings: DEFAULT_SETTINGS,
      seededOrgSlug: null,
      update: (patch) => {
        set((s) => ({ settings: { ...s.settings, ...patch } }))
        // Business-wide switches are saved on the server so phone and desktop agree (online app, owner only).
        const shared = toServerSwitches(patch)
        if (shared && !isLocalMode && useAuthStore.getState().user?.role === 'admin') {
          api.patch('/org/settings', { business_settings: shared }).catch(() => toast.error('Could not save to the server. Check your connection and try again.'))
        }
      },
      syncProfile: (orgInfo) => {
        const cur = get().settings
        const shared = fromServerSwitches(orgInfo.business_settings)
        const next: Partial<Settings> = { businessName: orgInfo.name, businessEmail: orgInfo.email ?? '', businessPhone: orgInfo.phone ?? '', ...shared }
        if (shared.mpesaManual !== undefined || shared.mpesaStk !== undefined) {
          next.mpesa = (shared.mpesaManual ?? cur.mpesaManual) || (shared.mpesaStk ?? cur.mpesaStk)
        }
        const same = (Object.keys(next) as Array<keyof Settings>).every((k) => cur[k] === next[k])
        if (!same) set({ settings: { ...cur, ...next } })
        // First time this business has shared switches: the owner's current choices become the shared ones.
        if (!orgInfo.business_settings && useAuthStore.getState().user?.role === 'admin') {
          const seed = toServerSwitches({ ...cur, ...next })
          if (seed) api.patch('/org/settings', { business_settings: seed }).catch(() => {})
        }
      },
      seedFromOrg: (orgInfo) => {
        if (get().seededOrgSlug === orgInfo.slug) return
        set({
          seededOrgSlug: orgInfo.slug,
          settings: {
            ...DEFAULT_SETTINGS,
            businessName: orgInfo.name,
            businessEmail: orgInfo.email ?? '',
            businessPhone: orgInfo.phone ?? '',
            country: orgInfo.country ?? DEFAULT_SETTINGS.country,
            currency: orgInfo.currency ?? DEFAULT_SETTINGS.currency,
          },
        })
      },
    }),
    { name: 'fazi-settings' }
  )
)
