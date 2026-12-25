import { useRef, useState } from 'react'
import { staffDownload } from '../services/staffSession'
import { dispatcherError } from '../services/dispatcherApi'

/** One report download at a time: which button is working, the error, and how many records the file holds. */
export function useReportDownload<Kind extends string>() {
  const [making, setMaking] = useState<Kind | ''>('')
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ rows: number | null } | null>(null)
  const pending = useRef(false)
  const reset = () => { setError(''); setDone(null) }
  async function download(kind: Kind, path: string, body: unknown) {
    if (pending.current) return
    pending.current = true; setMaking(kind); reset()
    try {
      const file = await staffDownload(path, body)
      const url = URL.createObjectURL(file.blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = file.filename; document.body.append(anchor); anchor.click(); anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDone({ rows: file.rows ?? null })
    } catch (failure) { setError(dispatcherError(failure)) }
    finally { pending.current = false; setMaking('') }
  }
  return { making, error, done, reset, download, isPending: () => pending.current }
}
