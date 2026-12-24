import { isIP } from 'node:net'
import { check } from './errors.mjs'

const WINDOW_MS=15*60000
// Failed sign-ins allowed per 15 minutes. The hosting proxies give everyone the same connection address, so the
// person's own address comes from X-Forwarded-For. That header can be made up when the API is called directly:
// the account and connection limits still hold then.
const LIMITS={address:{staff:10,line:20},account:30,connection:300}

function clientAddress(request) {
  const first=String(request.headers['x-forwarded-for']??'').split(',')[0].trim()
  return isIP(first)?first:request.socket.remoteAddress
}

/** Counts an attempt before it is checked, so parallel guesses cannot pass the limit; call succeeded() to take it back. */
export function signInLimit(clock=Date.now) {
  const failures=new Map()
  return function begin(request,kind,account) {
    const now=clock()
    for(const [key,entry] of failures) if(now-entry.since>WINDOW_MS) failures.delete(key)
    const limits=[[`${kind}:address:${clientAddress(request)}`,LIMITS.address[kind]],[`${kind}:connection:${request.socket.remoteAddress}`,LIMITS.connection],
      ...(account?[[`${kind}:account:${account.toLowerCase()}`,LIMITS.account]]:[])]
    check(limits.every(([key,limit])=>(failures.get(key)?.count??0)<limit),429,'Too many login attempts; retry later')
    const counted=limits.map(([key])=>{
      const entry=failures.get(key)??{since:now,count:0}
      entry.count++;failures.set(key,entry)
      return entry
    })
    return {succeeded:()=>counted.forEach(entry=>{entry.count--})}
  }
}
