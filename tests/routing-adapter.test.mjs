import {test} from 'node:test'
import assert from 'node:assert/strict'
import {osrmRouting} from '../server/routing.mjs'

const origin={latitude:18.58,longitude:99.04},pickup={latitude:18.59,longitude:99.05}
test('routing retains verified provenance and identifies the application',async()=>{
  const route=osrmRouting('https://routing.invalid/',{minimumIntervalMs:0,userAgent:'Synthetic routing test',fetcher:async(url,options)=>{
    assert.equal(url.pathname,'/route/v1/driving/99.04,18.58;99.05,18.59')
    assert.equal(options.headers['User-Agent'],'Synthetic routing test')
    return{ok:true,json:async()=>({code:'Ok',routes:[{duration:150}]})}
  }})
  assert.deepEqual(await route(origin,pickup),{minutes:2.5,source:'OSRM'})
})
test('parallel callers obey provider spacing even when a provider request fails',async()=>{
  const starts=[]
  const route=osrmRouting('https://routing.invalid/',{minimumIntervalMs:50,fetcher:async()=>{
    starts.push(performance.now())
    if(starts.length===1)throw Error('Synthetic outage')
    return{ok:true,json:async()=>({code:'Ok',routes:[{duration:60}]})}
  }})
  const results=await Promise.allSettled([1,2,3].map(n=>route({latitude:18+n,longitude:99},pickup)))
  assert.equal(results[0].status,'rejected');assert.equal(results[0].reason.status,503)
  assert.equal(results[1].status,'fulfilled');assert.equal(results[2].status,'fulfilled')
  assert.ok(starts[1]-starts[0]>=45);assert.ok(starts[2]-starts[1]>=45)
})
test('missing and unverifiable routes never yield invented estimates; invalid pacing fails startup',async()=>{
  await assert.rejects(osrmRouting(undefined)(origin,pickup),error=>error.status===503)
  for(const result of [{code:'NoRoute',routes:[]},{code:'Ok',routes:[{duration:-1}]},{code:'Ok',routes:[{duration:null}]}]){
    await assert.rejects(osrmRouting('https://routing.invalid/',{minimumIntervalMs:0,fetcher:async()=>({ok:true,json:async()=>result})})(origin,pickup),error=>error.status===503)
  }
  assert.throws(()=>osrmRouting('https://routing.invalid/',{minimumIntervalMs:-1}),/Invalid OSRM/)
})

const place=(latitude,longitude)=>({latitude,longitude})
const answer=seconds=>({ok:true,status:200,json:async()=>({code:'Ok',routes:[{duration:seconds}]})})
test('the same route is asked once: repeated and simultaneous requests share one answer until it expires',async()=>{
  let calls=0,clock=0
  const route=osrmRouting('https://route.example',{minimumIntervalMs:0,cacheMs:600000,now:()=>clock,fetcher:async()=>{calls++;return answer(600)}})
  const a=place(18.6,99),b=place(18.7,99.1)
  const results=await Promise.all([route(a,b),route(a,b),route({...a,name:'same point'},b)])
  assert.deepEqual(results.map(result=>[result.minutes,result.source]),[[10,'OSRM'],[10,'OSRM'],[10,'OSRM']])
  await route(a,b);assert.equal(calls,1)
  await route(b,a);assert.equal(calls,2)
  clock=600000;await route(a,b);assert.equal(calls,3)
})
test('a failure is never remembered, so pressing again asks again',async()=>{
  let calls=0
  const route=osrmRouting('https://route.example',{minimumIntervalMs:0,fetcher:async()=>{if(++calls===1)throw new Error('socket closed');return answer(60)}})
  await assert.rejects(route(place(18,98),place(19,98)),error=>error.status===503)
  assert.equal((await route(place(18,98),place(19,98))).minutes,1);assert.equal(calls,2)
})
test('optional advice never takes a place in a busy queue',{timeout:5000},async()=>{
  let release
  const gate=new Promise(resolve=>{release=resolve})
  let calls=0
  const route=osrmRouting('https://route.example',{minimumIntervalMs:1,fetcher:async()=>{calls++;await gate;return answer(60)}})
  const needed=[1,2].map(n=>route(place(18+n,99),place(18,99)))
  await assert.rejects(route(place(30,99),place(18,99),{optional:true}),error=>error.status===503)
  release();await Promise.all(needed)
  assert.equal(calls,2)
  assert.equal((await route(place(30,99),place(18,99),{optional:true})).minutes,1)
})
