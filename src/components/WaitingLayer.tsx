import { Busy } from './Loading'
/**
 * Holds the screen while a change is being saved or the new data is still on its way, so nobody reads or taps
 * old information. Dialogs stay above it and show progress on their own button; messages (undo) stay usable.
 */
export function WaitingLayer({ saving = false, loading = false }: { saving?: boolean; loading?: boolean }) {
  if (!saving && !loading) return null
  return <div className="waiting-layer"><p role="status">{saving ? <Busy>กำลังบันทึก…</Busy> : <Busy>กำลังโหลดข้อมูล…</Busy>}</p></div>
}
