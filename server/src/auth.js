// JWT checks with WebCrypto (no libraries):
//  - Firebase ID tokens from the app (Authorization: Bearer <token>)
//  - Cloudflare Access tokens for the moderation panel (Cf-Access-Jwt-Assertion)
// Keys are fetched from the public JWKS URLs and cached in memory.

const FIREBASE_JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const keyCache = new Map(); // url -> { until, keys: Map(kid -> CryptoKey) }

function b64urlToBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodePart(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

async function keysFor(url, fetcher) {
  const hit = keyCache.get(url);
  if (hit && hit.until > Date.now()) return hit.keys;
  const res = await fetcher(url);
  if (!res.ok) throw Object.assign(new Error('jwks_fetch'), { status: res.status });
  const body = await res.json();
  const keys = new Map();
  for (const jwk of body.keys || []) {
    if (jwk.kty !== 'RSA' || !jwk.kid) continue;
    keys.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
  keyCache.set(url, { until: Date.now() + Math.min(Number(m ? m[1] : 3600), 6 * 3600) * 1000, keys });
  return keys;
}

export function _clearKeyCache() { keyCache.clear(); }

// -> claims, or throws Error('jwt_*')
export async function verifyJwt(token, { jwksUrl, issuer, audience, fetcher = fetch, now = Date.now() }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('jwt_format');
  let header;
  let claims;
  try { header = decodePart(parts[0]); claims = decodePart(parts[1]); } catch (e) { throw new Error('jwt_format'); }
  if (header.alg !== 'RS256' || !header.kid) throw new Error('jwt_alg');
  const keys = await keysFor(jwksUrl, fetcher);
  const key = keys.get(header.kid);
  if (!key) throw new Error('jwt_kid');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('jwt_signature');
  const sec = Math.floor(now / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= sec) throw new Error('jwt_expired');
  if (typeof claims.iat === 'number' && claims.iat > sec + 300) throw new Error('jwt_iat');
  if (claims.iss !== issuer) throw new Error('jwt_iss');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(audience)) throw new Error('jwt_aud');
  return claims;
}

// Firebase ID token -> { uid, email, verified, provider }
export async function verifyFirebase(request, env, opts = {}) {
  const h = request.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) throw new Error('jwt_missing');
  if (!env.FIREBASE_PROJECT_ID) throw new Error('auth_not_configured');
  const c = await verifyJwt(token, {
    jwksUrl: FIREBASE_JWKS,
    issuer: 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID,
    audience: env.FIREBASE_PROJECT_ID,
    fetcher: opts.fetcher || fetch
  });
  if (!c.sub || typeof c.sub !== 'string' || c.sub.length > 128) throw new Error('jwt_sub');
  const provider = (c.firebase && c.firebase.sign_in_provider) || '';
  return {
    uid: c.sub,
    email: typeof c.email === 'string' ? c.email.toLowerCase() : null,
    verified: c.email_verified === true || provider === 'google.com',
    provider
  };
}

// Cloudflare Access token on /admin -> { email }. The panel is ALSO behind Access at the edge;
// checking here means a mis-configured route can't expose it.
export async function verifyAccess(request, env, opts = {}) {
  const token = request.headers.get('cf-access-jwt-assertion') || '';
  if (!token) throw new Error('jwt_missing');
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) throw new Error('auth_not_configured');
  const team = 'https://' + env.ACCESS_TEAM_DOMAIN;
  const c = await verifyJwt(token, {
    jwksUrl: team + '/cdn-cgi/access/certs',
    issuer: team,
    audience: env.ACCESS_AUD,
    fetcher: opts.fetcher || fetch
  });
  if (!c.email) throw new Error('jwt_email');
  return { email: String(c.email).toLowerCase() };
}
