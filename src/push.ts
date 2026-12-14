// Web Push (browser notifications) with VAPID, using only WebCrypto so it runs in a Worker.
// Pushes carry no payload: the service worker (/sw.js) fetches the newest notification with the
// member's own session, so nothing private ever passes through the browser vendor's push service.
// Keys: run `node scripts/vapid-keys.mjs`, then `wrangler secret put VAPID_PRIVATE_KEY` and put the
// public key in VAPID_PUBLIC_KEY (wrangler.jsonc vars). Without both keys push is simply off.

export interface PushEnv {
  DB: D1Database;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** Contact for push services, e.g. mailto:team@example.org. Falls back to EMAIL_REPLY_TO. */
  VAPID_SUBJECT?: string;
  EMAIL_REPLY_TO?: string;
}

export const PUSH_SCHEMA = `CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
)`;

export const pushConfigured = (env: PushEnv) => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

/**
 * Only the browser vendors' push services are allowed as endpoints, so a member cannot make the
 * Worker send requests to arbitrary hosts.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9.-]+\.push\.apple\.com$/,
  /^[a-z0-9.-]+\.notify\.windows\.com$/,
];

export function validEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.port && raw.length <= 1000 && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

const b64u = (bytes: ArrayBuffer | Uint8Array): string => {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64u = (s: string): Uint8Array => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const utf8 = (s: string) => new TextEncoder().encode(s);

let keyCache: { pub: string; key: Promise<CryptoKey> } | null = null;
function signingKey(env: PushEnv): Promise<CryptoKey> {
  if (keyCache && keyCache.pub === env.VAPID_PUBLIC_KEY) return keyCache.key;
  const pub = fromB64u(env.VAPID_PUBLIC_KEY!);
  const jwk: JsonWebKey = { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: env.VAPID_PRIVATE_KEY!.trim(), ext: true };
  const key = crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  keyCache = { pub: env.VAPID_PUBLIC_KEY!, key };
  return key;
}

export async function vapidHeader(env: PushEnv, endpoint: string): Promise<string> {
  const sub = env.VAPID_SUBJECT || (env.EMAIL_REPLY_TO ? `mailto:${env.EMAIL_REPLY_TO}` : "mailto:admin@example.org");
  const head = b64u(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(utf8(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(env), utf8(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

/** Wakes every browser this member turned push on in. Never throws. */
export async function pushTo(env: PushEnv, userId: number): Promise<number> {
  if (!pushConfigured(env)) return 0;
  let sent = 0;
  try {
    const { results } = await env.DB.prepare(`SELECT id, endpoint FROM push_subs WHERE user_id = ?`).bind(userId).all<{ id: number; endpoint: string }>();
    for (const s of results) {
      try {
        const res = await fetch(s.endpoint, {
          method: "POST",
          headers: { authorization: await vapidHeader(env, s.endpoint), ttl: "86400", urgency: "normal", "content-length": "0" },
          signal: AbortSignal.timeout(6000),
        });
        // Gone or not found: the browser unsubscribed, so forget it.
        if (res.status === 404 || res.status === 410) await env.DB.prepare(`DELETE FROM push_subs WHERE id = ?`).bind(s.id).run();
        else if (res.ok) sent++;
        else console.warn(`[push] ${res.status} from ${new URL(s.endpoint).hostname}`);
      } catch (err) {
        console.error("[push:failed]", err);
      }
    }
  } catch (err) {
    console.error("[push:failed]", err);
  }
  return sent;
}

/** The service worker: shows the newest notification when a push arrives, and opens it on click. */
export const SERVICE_WORKER = `
self.addEventListener('install',function(){self.skipWaiting()});
self.addEventListener('activate',function(e){e.waitUntil(self.clients.claim())});
self.addEventListener('push',function(e){
  e.waitUntil(fetch('/api/notifications?latest=1',{credentials:'same-origin',headers:{accept:'application/json'}})
    .then(function(r){return r.json()})
    .then(function(d){var n=d&&d.items&&d.items[0];
      return self.registration.showNotification(n?n.title:'TechWomenAZ',{body:n?n.body:'You have a new notification.',tag:n?'n'+n.id:'tw',icon:'/icon.png',badge:'/icon.png',data:{href:(n&&n.href)||'/notifications'}})})
    .catch(function(){return self.registration.showNotification('TechWomenAZ',{body:'You have a new notification.',icon:'/icon.png',data:{href:'/notifications'}})}));
});
self.addEventListener('notificationclick',function(e){e.notification.close();var href=(e.notification.data&&e.notification.data.href)||'/notifications';
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(function(list){
    for(var i=0;i<list.length;i++){var c=list[i];if('focus' in c){c.navigate(href);return c.focus()}}
    return self.clients.openWindow(href)}));
});
`;

export function serviceWorkerResponse(): Response {
  return new Response(SERVICE_WORKER, {
    headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-cache", "service-worker-allowed": "/" },
  });
}
