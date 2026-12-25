// One set of words and colours for a vehicle or driver on the vehicle cards, driver cards and timeline.
// Times are planned times. Text always accompanies the colour.
export type ResourceStatusKind = 'inactive' | 'incident' | 'working' | 'check' | 'late' | 'later' | 'done' | 'dayoff' | 'free'
export type ResourceTone = 'incident' | 'busy' | 'check' | 'free' | 'inactive'
export interface StatusTrip { startMs: number; endMs: number; started: boolean }
/** Why a vehicle or driver needs the dispatcher: a problem, or a normal drop-off not yet confirmed ready. */
export type ResourceAttention = 'incident' | 'check'

const tones: Record<ResourceStatusKind, ResourceTone> = {
  inactive: 'inactive', dayoff: 'inactive', incident: 'incident', check: 'check',
  working: 'busy', late: 'busy', later: 'free', done: 'free', free: 'free',
}

/** Status on the current day. `trips` are the day's unfinished trips. */
export function resourceStatus({ active, attention, trips, finished, dayOff = false, nowMs, clock }: {
  active: boolean; attention?: ResourceAttention; trips: StatusTrip[]; finished: boolean; dayOff?: boolean
  nowMs: number; clock: (ms: number) => string
}): { kind: ResourceStatusKind; tone: ResourceTone; label: string } {
  const is = (kind: ResourceStatusKind, label: string) => ({ kind, tone: tones[kind], label })
  if (!active) return is('inactive', 'ปิดใช้งาน')
  if (attention === 'incident') return is('incident', 'มีเหตุขัดข้อง')
  const sorted = [...trips].sort((a, b) => a.startMs - b.startMs)
  const running = sorted.filter(trip => trip.started)
  if (running.length) {
    // Free only after any trip that starts before the current one ends.
    let freeMs = Math.max(...running.map(trip => trip.endMs))
    for (const trip of sorted) if (!trip.started && trip.startMs <= freeMs) freeMs = Math.max(freeMs, trip.endMs)
    return is('working', freeMs > nowMs ? `กำลังวิ่งงาน · ว่าง ${clock(freeMs)} น.` : 'กำลังวิ่งงาน')
  }
  if (attention === 'check') return is('check', 'รอยืนยันความพร้อม')
  if (sorted.length) {
    const next = sorted[0].startMs
    return next > nowMs ? is('later', `ว่างถึง ${clock(next)} น.`) : is('late', `เลยเวลาออกรถ ${clock(next)} น.`)
  }
  if (finished) return is('done', 'เสร็จงานวันนี้แล้ว')
  return dayOff ? is('dayoff', 'หยุด / ลา') : is('free', 'ว่างทั้งวัน')
}
