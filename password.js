// Password verifier and lockout. Only a salted PBKDF2-SHA256 hash is stored.
export const ITERATIONS = 600000;
export const MAX_FAILS = 5;
export const LOCK_MS = 30000;

export const validPassword = p => typeof p === "string" && p.length >= 8 && p.length <= 128;

const b64 = bytes => btoa(String.fromCharCode(...bytes));
const unb64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

export async function makeVerifier(password, { iterations = ITERATIONS, salt = crypto.getRandomValues(new Uint8Array(16)) } = {}) {
  if (!validPassword(password)) throw new Error("Use 8 to 128 characters.");
  return { v: 1, iterations, salt: b64(salt), hash: b64(await derive(password, salt, iterations)) };
}

export async function checkPassword(password, verifier) {
  if (typeof password !== "string" || !verifier?.salt || !verifier?.hash || !(verifier.iterations > 0)) return false;
  const got = await derive(password, unb64(verifier.salt), verifier.iterations);
  const want = unb64(verifier.hash);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ (want[i] ?? 0);
  return diff === 0;
}

// failures: {count, until}. Five wrong passwords lock for 30 seconds.
export function lockWait(failures, now) {
  return failures?.until > now ? Math.ceil((failures.until - now) / 1000) : 0;
}
export function afterFailure(failures, now) {
  const count = (failures?.until && failures.until <= now ? 0 : failures?.count || 0) + 1;
  return count >= MAX_FAILS ? { count: 0, until: now + LOCK_MS } : { count, until: 0 };
}
