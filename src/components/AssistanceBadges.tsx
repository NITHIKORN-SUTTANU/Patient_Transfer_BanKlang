import type { Booking } from '../data/seed'
import { mobilityThaiLabel, normalizeMobilityCode } from '../domain/capacity'
import { ServiceSymbol } from './ServiceSymbol'
import './assistance-badges.css'

/** Mobility and extra help as the same pills on every staff screen (dispatcher and driver). */
export function AssistanceBadges({ booking, large = false, label }: { booking: Booking; large?: boolean; label?: string }) {
  const mobility = normalizeMobilityCode(booking.details?.assistance)
  const mobilityIcon = mobility === 'stretcher' ? 'bed' : mobility === 'wheelchair' ? 'wheel' : 'walk'
  return (
    <div className={`dispatch-dashboard-assistance ${large ? 'is-large' : ''}`.trim()} role={label ? 'group' : undefined} aria-label={label}>
      <span className={`dispatch-mobility-badge ${mobility}`}><ServiceSymbol kind={mobilityIcon} />{mobility === 'standard' ? 'เดินได้' : mobilityThaiLabel(mobility)}</span>
      {booking.details?.extras.map(extra => {
        const caregiver = extra.includes('ผู้ดูแลเดินทาง')
        const text = caregiver ? 'ผู้ดูแลไปด้วย' : extra.includes('พยุงขึ้น-ลงรถ') ? 'ช่วยขึ้นลงรถ' : extra
        return <span key={extra} className="dispatch-mobility-badge extra-assistance">
          <ServiceSymbol kind={caregiver ? 'people' : 'person'} />{text}
        </span>
      })}
    </div>
  )
}
