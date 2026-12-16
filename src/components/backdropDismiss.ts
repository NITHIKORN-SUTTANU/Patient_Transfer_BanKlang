import { useRef } from 'react'
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react'

// Close a modal <dialog> only when the press and the release both happen on the
// backdrop. A drag that starts inside (selecting text, moving a map pin) and ends
// outside, or the reverse, keeps the dialog open.
export function useBackdropDismiss(close: () => void) {
  const pressedOnBackdrop = useRef(false)
  const releasedOnBackdrop = useRef(false)
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => { pressedOnBackdrop.current = event.target === event.currentTarget; releasedOnBackdrop.current = false },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => { releasedOnBackdrop.current = event.target === event.currentTarget },
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      const dismiss = event.target === event.currentTarget && pressedOnBackdrop.current && releasedOnBackdrop.current
      pressedOnBackdrop.current = false; releasedOnBackdrop.current = false
      if (dismiss) close()
    },
  }
}
