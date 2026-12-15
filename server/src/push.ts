// Push through Firebase Cloud Messaging (HTTP v1). The service account lives in FCM_SERVICE_ACCOUNT on the
// server only; the app sends its device token. Without the env var, push is off and the app's local alerts remain.
import { createSign } from 'node:crypto'

type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri: string }
const sa: ServiceAccount | null = process.env.FCM_SERVICE_ACCOUNT ? JSON.parse(process.env.FCM_SERVICE_ACCOUNT) : null
export const pushEnabled = !!sa

let cached: { token: string; until: number } | null = null
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url')

// OAuth2 access token from a self-signed JWT (RS256), cached until shortly before it expires.
async function accessToken() {
  if (cached && Date.now() < cached.until) return cached.token
  const now = Math.floor(Date.now() / 1000)
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: sa!.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: sa!.token_uri, iat: now, exp: now + 3600 }))
  const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa!.private_key)
  const res = await fetch(sa!.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64url(sig)}` }),
  })
  if (!res.ok) throw new Error(`FCM auth ${res.status}`)
  const j = (await res.json()) as { access_token: string; expires_in: number }
  cached = { token: j.access_token, until: Date.now() + (j.expires_in - 120) * 1000 }
  return j.access_token
}

// Returns false when the device token is gone (app uninstalled), so the caller can forget it.
export async function sendPush(token: string, title: string, body: string, data: Record<string, string> = {}) {
  if (!sa) return true
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title, body }, data, android: { priority: 'high', notification: { channel_id: 'default' } } } }),
    signal: AbortSignal.timeout(5000),
  })
  if (res.status === 404 || res.status === 400) return false // unregistered or not a valid token: forget it
  if (!res.ok) throw new Error(`FCM send ${res.status}`)
  return true
}
