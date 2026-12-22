import { useEffect, useState } from 'react'
import { AdminButton } from './AdminForms'
import { BookingModal } from './BookingUI'

/** Admin pop-ups: leaving with unsaved edits asks first; an untouched pop-up closes at once. */
export function useUnsavedGuard(values: string) {
  const [savedValues] = useState(values)
  const dirty = values !== savedValues
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const leave = (action: () => void) => { if (dirty) setLeaving(() => action); else action() }
  const unsavedDialog = leaving && <BookingModal title="ยังไม่ได้บันทึกข้อมูล" className="admin-modal admin-unsaved-modal" onClose={() => setLeaving(null)}>
    <p>ข้อมูลที่แก้ไขจะหายไปถ้าออกตอนนี้</p>
    <div className="admin-form-actions"><AdminButton secondary onClick={leaving}>ออกโดยไม่บันทึก</AdminButton><AdminButton data-initial-focus onClick={() => setLeaving(null)}>กลับไปบันทึก</AdminButton></div>
  </BookingModal>
  return { savedValues, dirty, leave, unsavedDialog }
}
