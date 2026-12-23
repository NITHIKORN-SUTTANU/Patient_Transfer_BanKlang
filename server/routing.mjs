import { ApiError } from './errors.mjs'

function estimateDrivingMinutes(from, to) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const R = 6371
  const dLat = toRad(to.latitude - from.latitude)
  const dLon = toRad(to.longitude - from.longitude)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.sin(dLon / 2) ** 2
  const straightKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  const roadKm = straightKm * 1.35
  const minutes = Math.max(3, Math.ceil((roadKm / 40) * 60))
  return { minutes, source: 'ESTIMATE' }
}

export function osrmRouting(baseUrl,{minimumIntervalMs=Number(process.env.OSRM_MIN_INTERVAL_MS??0),fetcher=globalThis.fetch,cacheMs=10*60000,now=Date.now,userAgent=process.env.OSRM_USER_AGENT??'PatientTransfer/0.1'}={}) {
  if (!baseUrl) return async () => { throw new ApiError(503, 'Routing unavailable; request remains pending') }
  const base = new URL(baseUrl)
  if (!['http:', 'https:'].includes(base.protocol)) throw new Error('OSRM_URL must use HTTP or HTTPS')
  if(!Number.isSafeInteger(minimumIntervalMs)||minimumIntervalMs<0||minimumIntervalMs>8000) throw new Error('Invalid OSRM_MIN_INTERVAL_MS')
  if(typeof userAgent!=='string'||!userAgent.trim()||userAgent.length>256||/[\r\n]/.test(userAgent)) throw new Error('Invalid OSRM_USER_AGENT')
  const allowFallback = process.env.OSRM_FALLBACK_ESTIMATE === 'true'
  let tail=Promise.resolve(),lastStart=-Infinity,queued=0
  const request = async (from, to) => {
    const path = `route/v1/driving/${from.longitude},${from.latitude};${to.longitude},${to.latitude}`
    const url = new URL(path, base.href.endsWith('/') ? base : `${base.href}/`)
    url.searchParams.set('overview', 'false')
    try {
      const response = await fetcher(url, { headers:{'User-Agent':userAgent},signal: AbortSignal.timeout(allowFallback ? 4000 : 8000) })
      const result = await response.json()
      const duration = result.routes?.[0]?.duration
      if (!response.ok || result.code !== 'Ok' || !Number.isFinite(duration) || duration < 0) {
        throw new Error(`No verified route (HTTP ${response.status}, code ${String(result?.code).slice(0, 40)})`)
      }
      return { minutes: Math.ceil(duration * 1000) / 60000, source: 'OSRM' }
    } catch (error) {
      console.error('[OSRM ERROR]', error?.name ?? 'Error', error?.message?.slice(0, 200) ?? '')
      if (
        allowFallback &&
        Number.isFinite(from?.latitude) &&
        Number.isFinite(from?.longitude) &&
        Number.isFinite(to?.latitude) &&
        Number.isFinite(to?.longitude)
      ) {
        return estimateDrivingMinutes(from, to)
      }
      throw new ApiError(503, 'Routing unavailable; existing request and assignment retained')
    }
  }
  const busy=()=>{console.error('[OSRM BUSY]',`${queued} requests waiting`);return new ApiError(503,'Routing busy; existing request and assignment retained')}
  const paced=async(from,to,optional)=>{
    if(!minimumIntervalMs)return request(from,to)
    // Advice (FR-061) gives way: work the dispatcher is waiting for must not queue behind it.
    if(optional&&queued>=2)throw new ApiError(503,'Routing busy; advice continues without times')
    if(queued>=8)throw busy()
    const entered=performance.now();queued++
    const pending=tail.then(async()=>{
      if(performance.now()-entered>8000)throw busy()
      const remaining=minimumIntervalMs-(performance.now()-lastStart)
      if(remaining>0)await new Promise(resolve=>setTimeout(resolve,Math.ceil(remaining)))
      lastStart=performance.now()
      return request(from,to)
    })
    tail=pending.catch(()=>undefined)
    try{return await pending}finally{queued--}
  }
  // Opening a trip, calculating and assigning ask for the same two routes within minutes, so an answer is kept
  // briefly and simultaneous requests share it. Failures and estimates are never kept.
  const answers=new Map()
  return (from,to,{optional=false}={})=>{
    const key=[from.latitude,from.longitude,to.latitude,to.longitude].join()
    const known=answers.get(key)
    if(known&&(known.until===null||now()<known.until))return known.answer
    const entry={until:null,answer:paced(from,to,optional)}
    answers.delete(key);answers.set(key,entry)
    if(answers.size>500)answers.delete(answers.keys().next().value)
    const forget=()=>{if(answers.get(key)===entry)answers.delete(key)}
    entry.answer.then(result=>{if(result.source==='OSRM')entry.until=now()+cacheMs;else forget()},forget)
    return entry.answer
  }
}
