import type { ResourceOption } from '../domain/resourceOptions'
import type { ResourcePickerOption } from '../components/DispatcherUI'
import { dispatchTime } from './dispatch'

export interface ResourceAdvice { /** False when no route was available, so overlaps are unknown. */ timesKnown: boolean; vehicles: ResourceOption[]; drivers: ResourceOption[] }
/** The id to fill in: the first one that is free, or nothing. */
export const suggested = (options: ResourceOption[]) => options[0]?.status === 'FREE' ? options[0].id : ''
const mobilityNames: Record<string, string> = { standard: 'ผู้ป่วยเดินได้', wheelchair: 'รถเข็น', stretcher: 'เปลนอน' }

/** FR-061: the picker's own list in the server's order, each with the reason it fits or not. */
export function adviseOptions(options: ResourcePickerOption[], advice: ResourceOption[] | undefined, mobility: string, chosen: string): ResourcePickerOption[] {
  if (!advice) return options
  const best = suggested(advice)
  const last = advice.length
  const rank = new Map(advice.map((option, index) => [option.id, { option, index }]))
  return options.map(item => {
    const found = rank.get(item.id)?.option
    if (!found) return item
    const at = found.otherAppointmentAt ? ` ${dispatchTime(found.otherAppointmentAt)} น.` : ''
    const [meta, tone, selectable] = ({
      FREE: [found.trips ? `ว่างเวลานี้ · วันนั้นมี ${found.trips} งาน` : 'ว่างทั้งวัน', 'free', true],
      OVERLAP: [`เวลาทับกับงาน${at}`, 'busy', true],
      HELD: ['รอยืนยันความพร้อม', 'warn', true],
      HOUR_GAP: [`มีงาน${at} ห่างกันไม่ถึง 1 ชั่วโมง`, 'inactive', false],
      CAPABILITY: [`ไม่รองรับ${mobilityNames[mobility] ?? 'ผู้ป่วยรายนี้'}`, 'inactive', false],
      DAY_OFF: ['วันหยุด หรืออยู่นอกเวลาทำงาน', 'inactive', false],
      INACTIVE: ['ปิดใช้งาน', 'inactive', false],
    } as const)[found.status]
    // The current choice stays selectable, so a saved assignment is never shown as impossible to keep.
    return { ...item, meta, tone, selectable: selectable || item.id === chosen, ...(item.id === best ? { badge: 'แนะนำ' } : {}) }
  }).sort((a, b) => (rank.get(a.id)?.index ?? last) - (rank.get(b.id)?.index ?? last))
}
