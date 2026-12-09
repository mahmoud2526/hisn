// Firebase App Check, verified inside the Worker (Update 22).
// Header: X-Firebase-AppCheck: <token>. The token is an RS256 JWT:
//   iss = https://firebaseappcheck.googleapis.com/<PROJECT_NUMBER>
//   aud contains projects/<PROJECT_NUMBER>
//   sub = the Firebase app id (one per edition: Play and GitHub have different app ids — Update 21)
// APP_CHECK = off (default) | monitor (verify and count failures, still allow) | enforce (reject).
// Start with monitor, read the numbers, then enforce. Turning it on never needs a new app release.
import { verifyJwt } from './auth.js';

const JWKS = 'https://firebaseappcheck.googleapis.com/v1/jwks';

export function appCheckMode(env) {
  const m = String(env.APP_CHECK || 'off').toLowerCase();
  return m === 'enforce' || m === 'monitor' ? m : 'off';
}

// -> { ok, app?, error? }
export async function checkAppCheck(request, env, { fetcher = fetch } = {}) {
  const token = request.headers.get('x-firebase-appcheck') || '';
  if (!token) return { ok: false, error: 'app_check_missing' };
  if (!env.FIREBASE_PROJECT_NUMBER) return { ok: false, error: 'app_check_not_configured' };
  let c;
  try {
    c = await verifyJwt(token, {
      jwksUrl: JWKS,
      issuer: 'https://firebaseappcheck.googleapis.com/' + env.FIREBASE_PROJECT_NUMBER,
      audience: 'projects/' + env.FIREBASE_PROJECT_NUMBER,
      fetcher
    });
  } catch (e) {
    return { ok: false, error: 'app_check_' + String(e.message || 'bad').replace(/^jwt_/, '') };
  }
  const allowed = String(env.APP_CHECK_APP_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(c.sub)) return { ok: false, error: 'app_check_app' };
  return { ok: true, app: c.sub };
}
