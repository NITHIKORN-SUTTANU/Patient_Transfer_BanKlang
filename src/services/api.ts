import { ApiError } from './apiError'
import { isInteractiveDemoActive } from './interactiveDemo'

export { ApiError }

// Same-origin API; prototype records are never submitted. Only staff requests use the browser's session cookie
// (FR-066), with the header that tells the API this page sent them.
interface RequestOptions { token?: string; /** The role whose sign-in to use, or 'role' when signing in. */ staffSession?: string; body?: unknown }
async function request(path: string, options: RequestOptions & { timeoutMs?: number } = {}): Promise<Response> {
  const response = await fetch(`/api${path}`, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}), ...(options.staffSession ? { 'X-Staff-Session': options.staffSession } : {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: options.staffSession ? 'same-origin' : 'omit', cache: 'no-store', signal: AbortSignal.timeout(options.timeoutMs ?? 15000),
  })
  if (!response.ok) {
    const failure = await response.json().catch(() => null)
    throw new ApiError(
      response.status,
      typeof failure?.details?.field === 'string' ? failure.details.field : undefined,
      typeof failure?.details?.code === 'string' ? failure.details.code : undefined,
      typeof failure?.message === 'string' ? failure.message : undefined,
      Array.isArray(failure?.details?.alternativeTimes) ? failure.details.alternativeTimes : undefined,
      failure?.details,
      typeof failure?.error === 'string' ? failure.error : undefined,
    )
  }
  return response
}
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (isInteractiveDemoActive()) {
    const { handleDemoApiRequest } = await import('./demoApiBackend')
    return handleDemoApiRequest<T>(path, options)
  }
  return (await request(path,options)).json() as Promise<T>
}
export async function apiDownload(path: string, options: RequestOptions): Promise<{blob:Blob;filename:string;rows?:number}> {
  if (isInteractiveDemoActive()) {
    const { handleDemoApiDownload } = await import('./demoApiBackend')
    return handleDemoApiDownload(path, options.body)
  }
  const response=await request(path,{...options,timeoutMs:60000})
  const filename=/filename="([A-Za-z0-9_.-]+)"/.exec(response.headers.get('content-disposition')??'')?.[1]
  if(!filename)throw new ApiError(502)
  const rows=response.headers.get('x-report-rows')
  return {blob:await response.blob(),filename,...(rows&&/^\d+$/.test(rows)?{rows:Number(rows)}:{})}
}
