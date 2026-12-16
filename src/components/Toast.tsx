import { useEffect, useRef } from 'react'

/** Success message at the bottom right that hides itself after a few seconds. */
export function Toast({ message, onClose, duration = 5000, className = '' }: { message: string; onClose: () => void; duration?: number; className?: string }) {
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    if (!message) return
    const timeout = window.setTimeout(() => close.current(), duration)
    return () => window.clearTimeout(timeout)
  }, [message, duration])
  if (!message) return null
  return <div className={`app-toast ${className}`}><p role="status">{message}</p><button type="button" aria-label="ปิดข้อความ" onClick={onClose}>×</button></div>
}
