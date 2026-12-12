import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// A shift started while there was no internet. Kept on this computer until Clock Out, then sent
// to the server as one whole shift (see "attendance.shift" in the outbox).
interface OfflineShift {
  clockIn: string | null
  openingFloat: number | null
  start: (clockIn: string) => void
  setFloat: (v: number) => void
  clear: () => void
}

export const useOfflineShiftStore = create<OfflineShift>()(
  persist(
    (set) => ({
      clockIn: null,
      openingFloat: null,
      start: (clockIn) => set({ clockIn, openingFloat: null }),
      setFloat: (openingFloat) => set({ openingFloat }),
      clear: () => set({ clockIn: null, openingFloat: null }),
    }),
    { name: 'fazi-offline-shift' }
  )
)
