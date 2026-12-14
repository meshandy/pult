// Checks the Cloudflare Access token on every /api request (second lock behind Access itself).
import { unb64url } from './util.js';

const dec = new TextDecoder();
let certCache = { at: 0, keys: [] };

async function accessKeys(team, fetcher = fetch) {
  if (Date.now() - certCache.at < 3600_000 && certCache.keys.length) return certCache.keys;
  const res = await fetcher(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`certs ${res.status}`);
  const { keys } = await res.json();
  certCache = { at: Date.now(), keys };
  return keys;
}

// Returns the signed-in email, or null if the token is missing/invalid.
export async function accessUser(request, env, fetcher = fetch) {
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD) return null; // not set up → closed
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(dec.decode(unb64url(parts[0])));
    claims = JSON.parse(dec.decode(unb64url(parts[1])));
  } catch {
    return null;
  }
  if (header.alg !== 'RS256') return null;
  const jwk = (await accessKeys(env.ACCESS_TEAM, fetcher)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    unb64url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  if (claims.iss !== `https://${env.ACCESS_TEAM}`) return null;
  if (typeof claims.exp !== 'number' || claims.exp < now) return null;
  if (claims.nbf && claims.nbf > now + 60) return null;
  return claims.email || 'unknown';
}

export function _resetCache() {
  certCache = { at: 0, keys: [] };
}
