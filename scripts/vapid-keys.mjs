// Generates a VAPID key pair for browser push notifications.
//   node scripts/vapid-keys.mjs
// Put the public key in wrangler.jsonc (VAPID_PUBLIC_KEY) and the private key in a secret:
//   npx wrangler secret put VAPID_PRIVATE_KEY
const { subtle } = globalThis.crypto;
const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const raw = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
const jwk = await subtle.exportKey("jwk", pair.privateKey);
const b64u = (b) => Buffer.from(b).toString("base64url");
console.log(`VAPID_PUBLIC_KEY=${b64u(raw)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
