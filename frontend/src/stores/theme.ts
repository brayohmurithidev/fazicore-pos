import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ChromeTheme = 'dark' | 'light'

// Appearance is a per-device choice (not synced with the business settings).
interface ThemeState {
  chrome: ChromeTheme
  setChrome: (c: ChromeTheme) => void
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({ chrome: 'dark', setChrome: (chrome) => set({ chrome }) }),
    { name: 'fazi-theme' }
  )
)
