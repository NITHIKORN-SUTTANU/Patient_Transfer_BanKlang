import { useMunicipality } from '../services/municipality'

export function MunicipalLogo() {
  const { logoUrl, name } = useMunicipality()
  if (logoUrl) return <span className="municipal-logo municipal-logo-image"><img src={logoUrl} alt={`ตรา${name}`} width={40} height={40} /></span>
  return <span className="municipal-logo" role="img" aria-label="ตราเทศบาลจำลอง"><svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m5 12 11-7 11 7H5ZM7 25h18M5 28h22M9 15v8m7-8v8m7-8v8" /><circle cx="16" cy="10" r="1" fill="currentColor" stroke="none" /></svg></span>
}
