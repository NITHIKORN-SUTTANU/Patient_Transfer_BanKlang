// FR-066: staff pages keep their session in a cookie that page scripts cannot read, one per role so that dispatcher,
// driver and administrator tabs can stay open side by side. A page names its role in a header another website cannot
// send without permission (CORS), so a cookie without the header is ignored. The role only chooses the cookie: what
// the session may do always comes from the account.
export const STAFF_SESSION_SECONDS=12*3600
const attributes='Path=/api; Max-Age='
const protection='; HttpOnly; Secure; SameSite=Strict'
const roles=['dispatcher','driver','admin']
const header=request=>request.headers['x-staff-session']
// 'cookie' comes from pages opened before sessions were kept per role; they keep their single cookie.
const cookieName=request=>header(request)==='cookie'?'staff_session':roles.includes(header(request))?`staff_session_${header(request)}`:undefined

/** Sign-in: 'role' keeps the new session under the account's role. */
export const wantsStaffCookie=request=>['role','cookie'].includes(header(request))
export const staffCookie=(request,role,token)=>`${header(request)==='cookie'?'staff_session':`staff_session_${role}`}=${token}; ${attributes}${STAFF_SESSION_SECONDS}${protection}`
/** Sign-out removes only the cookie this page uses; undefined when it uses none. */
export const clearedStaffCookie=request=>cookieName(request)&&`${cookieName(request)}=; ${attributes}0${protection}`

/** The session key of a request: the Authorization header, or the staff cookie of the role the page names. */
export function requestToken(request) {
  const {authorization}=request.headers
  if(authorization!==undefined) return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization)?.[1]
  const name=cookieName(request)
  return name?new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(request.headers.cookie??'')?.[1]:undefined
}
