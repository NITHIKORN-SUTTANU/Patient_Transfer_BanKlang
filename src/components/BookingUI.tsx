import { useId, useLayoutEffect, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { useMunicipality } from '../services/municipality'
import { useBackdropDismiss } from './backdropDismiss'

const icons = { medical: ['f113c', 54], ambulance: ['078c5', 54], pin: ['ffb39', 54], shield: ['c0c49', 54], user: ['52219', 31], smallPin: ['35260', 31], smallMedical: ['92c41', 31], walk: ['afd5f', 36], wheel: ['02815', 36], bed: ['135fe', 36], smallWheel: ['4de73', 31], check: ['0695c', 54], smallCheck: ['b4975', 31], clock: ['96e75', 31], emergency: ['8b653', 27] } as const
export function BookingIcon({ name }: { name: keyof typeof icons }) {
  const [asset, size] = icons[name]
  return <span className={`booking-icon booking-icon-${name}`} style={{ width: size, height: size }} aria-hidden="true"><img src={`/figma/${asset}.svg`} alt="" /></span>
}
/** Says beside a field's label whether it must be filled in. */
export function FieldNeed({ optional = false }: { optional?: boolean }) { return <small className="field-need"> {optional ? '(ไม่บังคับ)' : '(ต้องระบุ)'}</small> }
export function BookingButton({ secondary = false, danger = false, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { secondary?: boolean; danger?: boolean }) {
  return <button type="button" className={`booking-button ${secondary ? 'booking-secondary' : ''} ${danger ? 'booking-danger' : ''} ${className}`} {...props} />
}
export function BookingHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const { name } = useMunicipality()
  return <header className="booking-header"><p>{name}</p><h1 tabIndex={-1}>{title}</h1>{subtitle && <p className="booking-subtitle">{subtitle}</p>}</header>
}
export function BookingProgress({ step, place = 'จุดรับ' }: { step: number; place?: string }) {
  return <nav className="booking-progress" aria-label={`ขั้นตอนที่ ${step} จาก 3`}><p>ขั้นตอนที่ {step} จาก 3</p><ol>{['ข้อมูลผู้ป่วย', place, 'ตรวจสอบข้อมูล'].map((label, index) => <li key={label} aria-current={index + 1 === step ? 'step' : undefined} className={index + 1 < step ? 'complete' : ''}><span aria-hidden="true">{index + 1 < step ? '✓' : index + 1}</span><strong>{label}</strong></li>)}</ol></nav>
}
export function BookingCard({ icon, title, children, action }: { icon?: keyof typeof icons; title: string; children?: ReactNode; action?: ReactNode }) {
  return <section className="booking-card">{icon && <span className="booking-icon-tile"><BookingIcon name={icon} /></span>}<div className="booking-card-copy"><h2>{title}</h2>{children}</div>{action}</section>
}
export function EmergencyLink() { return <a className="booking-emergency" href="tel:1669">ฉุกเฉิน โทร 1669</a> }
export function BookingModal({ title, children, onClose, className = '', footer }: { title: string; children: ReactNode; onClose: () => void; className?: string; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const backdrop = useBackdropDismiss(onClose)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const previous = document.activeElement as HTMLElement | null
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return () => { dialog.close(); previous?.focus() }
  }, [])
  return <dialog ref={ref} className={`booking-modal ${className}`} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); e.stopPropagation(); onClose() }} {...backdrop}><div className="booking-modal-inner"><header><h2 id={titleId}>{title}</h2><button type="button" aria-label="ปิด" onClick={onClose}>×</button></header>{footer ? <><div className="booking-modal-content">{children}</div><footer className="booking-modal-footer">{footer}</footer></> : <>{children}</>}</div></dialog>
}
