import pg from 'pg'
import { createApi } from './app.mjs'
import { linePushSender } from './line.mjs'
import { deliverNotifications } from './notifications.mjs'

if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL required')
const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3001)
const host = process.env.HOST ?? process.env.API_HOST ?? '0.0.0.0'
if(!['127.0.0.1','0.0.0.0'].includes(host)) throw new Error('Invalid API_HOST')
if(!Number.isInteger(port)||port<1||port>65535) throw new Error('Invalid API_PORT')
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:10,connectionTimeoutMillis:10000})
const server=createApi({pool})

let deliveryTimer
if(process.env.ALLOW_LINE_DELIVERY==='true'&&process.env.LINE_CHANNEL_ACCESS_TOKEN) {
  const sender=linePushSender(process.env.LINE_CHANNEL_ACCESS_TOKEN)
  let running=false
  const runDelivery=()=>{
    if(running) return
    running=true
    deliverNotifications(pool,sender)
      .catch(err=>process.stderr.write(`Notification delivery error: ${err.message}\n`))
      .finally(()=>{running=false})
  }
  runDelivery()
  deliveryTimer=setInterval(runDelivery,15000)
  deliveryTimer.unref()
}

server.listen(port,host,()=>process.stdout.write(`Patient transfer API listening on ${host}:${port}\n`))
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
  if(deliveryTimer) clearInterval(deliveryTimer)
  server.close(()=>pool.end().then(()=>process.exit(0)))
})