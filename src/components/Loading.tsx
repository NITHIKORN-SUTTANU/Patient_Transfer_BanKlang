import type { ReactNode } from 'react'

/** The turning ring with a short text, for use inside a button or a line of text while it works. */
export function Busy({ children }: { children: ReactNode }) {
  return <span className="loading-inline"><i className="loading-ring" aria-hidden="true" /><span>{children}</span></span>
}
/** Says what is being loaded. `page` is for a whole screen that has nothing to show yet. */
export function Loading({ children, page = false }: { children: ReactNode; page?: boolean }) {
  return <p role="status" className={page ? 'loading-sign is-page' : 'loading-sign'}><i className="loading-ring" aria-hidden="true" /><span>{children}</span></p>
}
