import { invoke } from '@tauri-apps/api/core'
import { useOutboxStore, type OutboxOp } from '@/stores/outbox'

// A backup is two files: the database (products, stock, sales waiting to be sent, customers) and,
// beside it, "<name>.pending.json" with the changes that are still waiting to be sent.

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')

/** Returns the path saved to, or null if the person cancelled. */
export async function backupNow(): Promise<string | null> {
  const { save } = await import('@tauri-apps/plugin-dialog')
  const dest = await save({
    defaultPath: `fazistore-backup-${stamp()}.db`,
    filters: [{ name: 'Fazistore backup', extensions: ['db'] }],
  })
  if (!dest) return null
  await invoke('backup_database', { dest })
  const { ops, rejected } = useOutboxStore.getState()
  await invoke('save_text_file', { path: `${dest}.pending.json`, content: JSON.stringify({ ops, rejected }) })
  localStorage.setItem('fazi-last-backup', new Date().toISOString())
  return dest
}

/** Stages a backup to be used the next time the app starts. Returns false if cancelled. */
export async function restoreFromBackup(): Promise<boolean> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const src = await open({ multiple: false, filters: [{ name: 'Fazistore backup', extensions: ['db'] }] })
  if (!src || Array.isArray(src)) return false
  const pending = await invoke<string | null>('restore_database', { src })
  if (pending) {
    try {
      const { ops } = JSON.parse(pending) as { ops: OutboxOp[] }
      useOutboxStore.setState((s) => {
        const have = new Set(s.ops.map((o) => o.op_id))
        return { ops: [...s.ops, ...ops.filter((o) => !have.has(o.op_id))] }
      })
    } catch { /* the database itself is still restored */ }
  }
  return true
}

export const lastBackup = (): string | null => localStorage.getItem('fazi-last-backup')

/** Once a day, keep a copy inside the app's own folder. Quiet: never bothers the person. */
export async function autoBackupIfDue(): Promise<void> {
  const last = Number(localStorage.getItem('fazi-last-auto-backup') ?? 0)
  if (Date.now() - last < 20 * 3600 * 1000) return
  try {
    await invoke('auto_backup')
    localStorage.setItem('fazi-last-auto-backup', String(Date.now()))
  } catch { /* try again next time */ }
}
