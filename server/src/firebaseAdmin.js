// Server-side deletion of the Firebase sign-in account (Update 22).
// "Delete my account" must not depend on the phone finishing the job: the Worker deletes the
// Firebase user itself with a service account, and keeps retrying from a queue until Firebase
// confirms. Secrets (never in the repo): FIREBASE_SA_EMAIL, FIREBASE_SA_KEY (PKCS#8 PEM).
//
// Identity Toolkit: POST https://identitytoolkit.googleapis.com/v1/projects/{project}/accounts:delete {localId}
// OAuth: a JWT signed by the service account, exchanged at https://oauth2.googleapis.com/token
import { now, all, run } from './community.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
const MAX_BACKOFF = 24 * 3600 * 1000;

let tokenCache = null; // { token, until, email }
export function _clearAdminToken() { tokenCache = null; }

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));

function pemToBytes(pem) {
  const body = String(pem).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function accessToken(env, fetcher) {
  if (tokenCache && tokenCache.email === env.FIREBASE_SA_EMAIL && tokenCache.until > Date.now() + 60000) return tokenCache.token;
  const key = await crypto.subtle.importKey('pkcs8', pemToBytes(env.FIREBASE_SA_KEY), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const iat = Math.floor(Date.now() / 1000);
  const head = b64urlJson({ alg: 'RS256', typ: 'JWT' }) + '.' + b64urlJson({ iss: env.FIREBASE_SA_EMAIL, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 });
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head));
  const res = await fetcher(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + b64url(sig)
  });
  if (!res.ok) throw new Error('oauth_' + res.status);
  const j = await res.json();
  tokenCache = { token: j.access_token, until: Date.now() + (Number(j.expires_in) || 3600) * 1000, email: env.FIREBASE_SA_EMAIL };
  return tokenCache.token;
}

// -> true when the Firebase user is gone (deleted now, or already missing)
export async function deleteFirebaseUser(env, uid, fetcher = fetch) {
  if (!env.FIREBASE_SA_EMAIL || !env.FIREBASE_SA_KEY || !env.FIREBASE_PROJECT_ID) throw new Error('not_configured');
  const at = await accessToken(env, fetcher);
  const res = await fetcher(`https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:delete`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' },
    body: JSON.stringify({ localId: uid })
  });
  if (res.ok) return true;
  let msg = '';
  try { msg = ((await res.json()).error || {}).message || ''; } catch (e) { /* no body */ }
  if (/USER_NOT_FOUND/.test(msg)) return true;
  if (res.status === 401) tokenCache = null;
  throw new Error('delete_' + res.status);
}

// Runs from the cron (and once right after "delete my account"). Only error CODES are stored, never user data.
export async function processDeletions(env, { fetcher = fetch, uid = null, t = now(), limit = 25 } = {}) {
  const rows = uid
    ? await all(env.DB, 'SELECT uid, attempts FROM firebase_deletions WHERE uid = ?', uid)
    : await all(env.DB, 'SELECT uid, attempts FROM firebase_deletions WHERE next_try <= ? ORDER BY next_try LIMIT ?', t, limit);
  const out = { deleted: 0, failed: 0 };
  for (const r of rows) {
    try {
      await deleteFirebaseUser(env, r.uid, fetcher);
      await run(env.DB, 'DELETE FROM firebase_deletions WHERE uid = ?', r.uid);
      out.deleted++;
    } catch (e) {
      const wait = Math.min(MAX_BACKOFF, 5 * 60000 * 2 ** Math.min(r.attempts, 10));
      await run(env.DB, 'UPDATE firebase_deletions SET attempts = attempts + 1, next_try = ?, last_error = ? WHERE uid = ?',
        t + wait, String((e && e.message) || 'error').slice(0, 40), r.uid);
      out.failed++;
    }
  }
  return out;
}
