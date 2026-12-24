import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startAdminTestApi, syntheticPassword } from './helpers/admin-postgres.mjs'

test('FR-066 staff browser session: cookie only, 12 hours, revocable and refused without the page header',async t=>{
  const control={now:'2030-01-12T00:00:00Z'}
  const f=await startAdminTestApi(process.env.DATABASE_TEST_ADMIN_URL,{clock:()=>control.now})
  const page={'X-Staff-Session':'dispatcher'}
  const call=(path,{headers={},body}={})=>fetch(`${f.base}/api${path}`,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})})
  const login=(headers,role='dispatcher')=>call('/auth/login',{headers,body:{username:`synthetic-${role}`,password:syntheticPassword}})
  async function signIn(role='dispatcher') {
    const response=await login({'X-Staff-Session':'role'},role),set=response.headers.get('set-cookie')
    assert.equal(response.status,200)
    return {set,body:await response.json(),cookie:set.split(';')[0]}
  }
  try {
    await t.test('the key is only in a protected cookie, never in the answer',async()=>{
      const {set,body}=await signIn()
      assert.deepEqual(body,{role:'dispatcher',expiresInSeconds:43200})
      assert.match(set,/^staff_session_dispatcher=[A-Za-z0-9_-]{43}; Path=\/api; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/)
    })
    await t.test('the cookie works only together with the header another website cannot send',async()=>{
      const {cookie}=await signIn()
      assert.equal((await call('/auth/me',{headers:{Cookie:cookie}})).status,401)
      const mine=await call('/auth/me',{headers:{Cookie:`other=1; ${cookie}`,...page}})
      assert.equal(mine.status,200);assert.equal((await mine.json()).role,'dispatcher')
      assert.equal((await call('/auth/logout',{headers:{Cookie:cookie},body:{}})).status,401)
      assert.equal((await call('/auth/me',{headers:{Cookie:'staff_session_dispatcher=forged',...page}})).status,401)
      assert.equal((await call('/admin/accounts',{headers:{Cookie:cookie,...page}})).status,403,'the role is still checked')
    })
    await t.test('signing out ends the session on the server and removes the cookie',async()=>{
      const {cookie}=await signIn(),out=await call('/auth/logout',{headers:{Cookie:cookie,...page},body:{}})
      assert.equal(out.status,200)
      assert.match(out.headers.get('set-cookie'),/^staff_session_dispatcher=; Path=\/api; Max-Age=0; HttpOnly; Secure; SameSite=Strict$/)
      assert.equal((await call('/auth/me',{headers:{Cookie:cookie,...page}})).status,401)
    })
    await t.test('one browser holds one session per role; each page uses and ends only its own',async()=>{
      const jar=[]
      for(const role of ['dispatcher','driver','admin']) jar.push((await signIn(role)).cookie)
      const Cookie=jar.join('; '),as=(role,path='/auth/me',body)=>call(path,{headers:{Cookie,'X-Staff-Session':role},body})
      for(const role of ['dispatcher','driver','admin']) assert.equal((await (await as(role)).json()).role,role)
      assert.equal((await as('driver','/admin/accounts')).status,403,'an admin cookie does not help a driver page')
      for(const unknown of ['citizen','role','x','dispatcher2']) assert.equal((await as(unknown)).status,401)
      const out=await as('driver','/auth/logout',{})
      assert.match(out.headers.get('set-cookie'),/^staff_session_driver=; /)
      assert.equal((await as('driver')).status,401)
      for(const role of ['dispatcher','admin']) assert.equal((await as(role)).status,200)
    })
    await t.test('a page opened before the update keeps its single session',async()=>{
      const old={'X-Staff-Session':'cookie'},response=await login(old),set=response.headers.get('set-cookie')
      assert.deepEqual(await response.json(),{role:'dispatcher',expiresInSeconds:43200});assert.match(set,/^staff_session=[A-Za-z0-9_-]{43}; /)
      const headers={Cookie:`${(await signIn('driver')).cookie}; ${set.split(';')[0]}`,...old}
      assert.equal((await (await call('/auth/me',{headers})).json()).role,'dispatcher')
      assert.match((await call('/auth/logout',{headers,body:{}})).headers.get('set-cookie'),/^staff_session=; /)
    })
    await t.test('the session ends after 12 hours, and at once when access is taken away',async()=>{
      const first=await signIn(),me=cookie=>call('/auth/me',{headers:{Cookie:cookie,...page}})
      control.now='2030-01-12T11:59:59Z';assert.equal((await me(first.cookie)).status,200)
      control.now='2030-01-12T12:00:00Z';assert.equal((await me(first.cookie)).status,401)
      const second=await signIn()
      await f.pool.query("UPDATE patient_transfer.users SET active=false WHERE username='synthetic-dispatcher'")
      assert.equal((await me(second.cookie)).status,401)
      await f.pool.query("UPDATE patient_transfer.users SET active=true WHERE username='synthetic-dispatcher'")
    })
    await t.test('a client without the header still gets a bearer token and no cookie',async()=>{
      const response=await login({}),body=await response.json()
      assert.equal(response.headers.get('set-cookie'),null)
      assert.equal((await call('/auth/me',{headers:{Authorization:`Bearer ${body.token}`}})).status,200)
    })
  } finally { await f.close() }
})
