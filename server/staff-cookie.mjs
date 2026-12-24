// FR-066: staff pages keep their session in a cookie that page scripts cannot read. Pages ask for it with a header
// another website cannot send without permission (CORS), so a cookie without the header is ignored.
export const STAFF_SESSION_SECONDS=12*3600
const attributes='Path=/api; Max-Age='
const protection='; HttpOnly; Secure; SameSite=Strict'

export const usesStaffCookie=request=>request.headers['x-staff-session']==='cookie'
export const staffCookie=token=>`staff_session=${token}; ${attributes}${STAFF_SESSION_SECONDS}${protection}`
export const clearedStaffCookie=`staff_session=; ${attributes}0${protection}`

/** The session key of a request: the Authorization header, or the staff cookie when the page asks for it. */
export function requestToken(request) {
  const {authorization}=request.headers
  if(authorization!==undefined) return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization)?.[1]
  return usesStaffCookie(request)?/(?:^|;\s*)staff_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(request.headers.cookie??'')?.[1]:undefined
}
