// Notifications: every message the program emails also lands in the member's bell, pops up on any
// open page, and (when they turn it on) arrives as a browser push notification. Members choose
// whether they also want the email copy.
import type { Me } from "./auth";
import { pushConfigured, pushTo, validEndpoint, type PushEnv } from "./push";
import { esc, html, layout } from "./ui";

export const NOTIFY_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    href TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    read_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS notifications_user ON notifications (user_id, id)`,
  `CREATE TABLE IF NOT EXISTS notify_prefs (
    user_id INTEGER PRIMARY KEY,
    email INTEGER NOT NULL DEFAULT 1
  )`,
];

export interface NotifyEnv extends PushEnv {}

export interface Recipient {
  user_id: number;
  email_on: number;
}

/** The member behind an email address, with their email preference (on unless turned off). */
export function recipientByEmail(env: NotifyEnv, email: string): Promise<Recipient | null> {
  return env.DB.prepare(
    `SELECT a.user_id, COALESCE(p.email, 1) AS email_on FROM accounts a LEFT JOIN notify_prefs p ON p.user_id = a.user_id WHERE a.email = ?`,
  )
    .bind(email.toLowerCase())
    .first<Recipient>();
}

/** Turns an email's text into a short notification: no greeting, sign-off or links. */
export function summarize(text: string): { body: string; href: string } {
  const url = text.match(/https?:\/\/\S+/)?.[0];
  let href = "/notifications";
  if (url) {
    try {
      const u = new URL(url);
      href = `${u.pathname}${u.search}${u.hash}` || "/notifications";
    } catch {}
  }
  const body = text
    .replace(/^Hi [^\n]*,\s*/, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/—\s*The TechWomenAZ program team/g, "")
    .replace(/\s+/g, " ")
    .replace(/[\s:]+$/, "")
    .trim();
  return { body: body.length > 220 ? `${body.slice(0, 217).trimEnd()}…` : body, href: href.startsWith("/") && !href.startsWith("//") ? href : "/notifications" };
}

/** Adds a notification to a member's bell and pushes it to their browsers. Never throws. */
export async function notify(env: NotifyEnv, userId: number, n: { title: string; body: string; href: string }): Promise<void> {
  try {
    await env.DB.prepare(`INSERT INTO notifications (user_id, title, body, href, created_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(userId, n.title.slice(0, 140), n.body.slice(0, 400), n.href.slice(0, 300), new Date().toISOString())
      .run();
    // Keep the bell short: the newest 100 per member.
    await env.DB.prepare(`DELETE FROM notifications WHERE user_id = ? AND id NOT IN (SELECT id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100)`)
      .bind(userId, userId)
      .run();
    await pushTo(env, userId);
  } catch (err) {
    console.error("[notify:failed]", err);
  }
}

interface Row {
  id: number;
  title: string;
  body: string;
  href: string;
  created_at: string;
  read_at: string | null;
}

const ago = (iso: string): string => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
};

/** JSON for the bell, the pop-ups and the service worker. ?after=<id> returns only newer ones. */
export async function apiNotifications(env: NotifyEnv, user: Me, url: URL): Promise<Response> {
  const after = parseInt(url.searchParams.get("after") ?? "", 10) || 0;
  const latest = url.searchParams.get("latest") === "1";
  const [items, unread] = await Promise.all([
    env.DB.prepare(`SELECT id, title, body, href, created_at, read_at FROM notifications WHERE user_id = ? AND id > ? ORDER BY id DESC LIMIT ?`)
      .bind(user.userId, after, latest ? 1 : 20)
      .all<Row>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL`).bind(user.userId).first<{ n: number }>(),
  ]);
  return Response.json(
    { unread: unread?.n ?? 0, items: items.results.map((r) => ({ id: r.id, title: r.title, body: r.body, href: r.href, at: r.created_at, read: !!r.read_at })) },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function markAllRead(env: NotifyEnv, user: Me): Promise<Response> {
  await env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`).bind(new Date().toISOString(), user.userId).run();
  return new Response(null, { status: 303, headers: { location: "/notifications" } });
}

export async function prefsSubmit(req: Request, env: NotifyEnv, user: Me): Promise<Response> {
  const f = await req.formData();
  const on = f.get("email") ? 1 : 0;
  await env.DB.prepare(`INSERT INTO notify_prefs (user_id, email) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET email = excluded.email`).bind(user.userId, on).run();
  return new Response(null, { status: 303, headers: { location: "/notifications?saved=1#settings" } });
}

export async function pushSubscribe(req: Request, env: NotifyEnv, user: Me): Promise<Response> {
  if (!pushConfigured(env)) return Response.json({ ok: false, error: "Push is not set up on this site yet." }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { endpoint?: string } | null;
  const endpoint = String(body?.endpoint ?? "");
  if (!validEndpoint(endpoint)) return Response.json({ ok: false, error: "That browser's push service is not supported." }, { status: 400 });
  await env.DB.prepare(
    `INSERT INTO push_subs (user_id, endpoint, created_at) VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id`,
  )
    .bind(user.userId, endpoint, new Date().toISOString())
    .run();
  return Response.json({ ok: true });
}

export async function pushUnsubscribe(req: Request, env: NotifyEnv, user: Me): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { endpoint?: string } | null;
  if (body?.endpoint) await env.DB.prepare(`DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?`).bind(user.userId, String(body.endpoint)).run();
  else await env.DB.prepare(`DELETE FROM push_subs WHERE user_id = ?`).bind(user.userId).run();
  return Response.json({ ok: true });
}

/** Sends a test notification so a member can check pop-ups and push work. */
export async function testNotification(env: NotifyEnv, user: Me): Promise<Response> {
  await notify(env, user.userId, { title: "Test notification", body: "Pop-ups and push are working on this device.", href: "/notifications" });
  return new Response(null, { status: 303, headers: { location: "/notifications?tested=1" } });
}

export async function notificationsPage(env: NotifyEnv, user: Me, url: URL): Promise<Response> {
  const [{ results }, pref, subs] = await Promise.all([
    env.DB.prepare(`SELECT id, title, body, href, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50`).bind(user.userId).all<Row>(),
    env.DB.prepare(`SELECT email FROM notify_prefs WHERE user_id = ?`).bind(user.userId).first<{ email: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?`).bind(user.userId).first<{ n: number }>(),
  ]);
  const emailOn = pref ? !!pref.email : true;
  const unread = results.filter((r) => !r.read_at).length;
  // Seeing the list counts as reading it.
  if (unread) await env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`).bind(new Date().toISOString(), user.userId).run();
  const body = `
<div class="banner"><h1>Notifications</h1><p>Pairs, meetings, messages and new opportunities, as they happen.</p></div>
${url.searchParams.get("saved") ? `<div class="notice">Notification settings saved.</div>` : ""}
${url.searchParams.get("tested") ? `<div class="notice">Test sent. You should see a pop-up${subs?.n ? " and a push notification" : ""}.</div>` : ""}
<div class="two" style="align-items:start">
  <div class="card"><div class="row" style="justify-content:space-between"><h2 style="font-size:1.2rem;margin:0">Recent</h2>${unread ? `<span class="chip">${unread} new</span>` : ""}</div>
  ${
    results.length
      ? `<ul class="nlist">${results
          .map(
            (r) => `<li class="${r.read_at ? "" : "new"}"><a href="${esc(r.href || "/notifications")}"><b>${esc(r.title)}</b><span>${esc(r.body)}</span><time datetime="${esc(r.created_at)}">${ago(r.created_at)}</time></a></li>`,
          )
          .join("")}</ul>`
      : `<p class="muted">Nothing yet. When someone pairs with you, books a meeting or messages you, it shows up here.</p>`
  }</div>
  <div class="card" id="settings"><h2 style="font-size:1.2rem;margin-top:0">Settings</h2>
    <h3 style="font-size:1rem;margin:.6rem 0 .2rem">Pop-ups</h3>
    <p class="muted" style="margin:0">New notifications pop up on any page you have open. Always on.</p>
    <h3 style="font-size:1rem;margin:1rem 0 .2rem">Push notifications</h3>
    ${
      pushConfigured(env)
        ? `<p class="muted" style="margin:0 0 .5rem" id="pushState">Get notified on this device even when the site is closed.</p>
    <div class="row"><button class="btn small" type="button" id="pushOn" data-key="${esc(env.VAPID_PUBLIC_KEY!)}">Turn on push</button><button class="btn small ghost" type="button" id="pushOff" style="display:none">Turn off on this device</button></div>`
        : `<p class="muted" style="margin:0">Push is not set up on this site yet. The program team can turn it on (see the README).</p>`
    }
    <h3 style="font-size:1rem;margin:1rem 0 .2rem">Email</h3>
    <form method="post" action="/notifications/prefs">
      <label class="check" style="font-weight:400"><input type="checkbox" name="email" value="1"${emailOn ? " checked" : ""}> Also email me a copy</label>
      <p class="muted" style="font-size:.85rem;margin:.3rem 0 .6rem">Password resets and account notices are always emailed.</p>
      <button class="btn small ghost" type="submit">Save</button>
    </form>
    <form method="post" action="/notifications/test" style="margin-top:1rem"><button class="btn small ghost" type="submit">Send me a test</button></form>
  </div>
</div>
<script>
(function(){var on=document.getElementById('pushOn'),off=document.getElementById('pushOff'),st=document.getElementById('pushState');if(!on)return;
  if(!('serviceWorker' in navigator)||!('PushManager' in window)){on.disabled=true;st.textContent='This browser does not support push notifications. On iPhone, add this site to your Home Screen first.';return}
  function b(s){s=s.replace(/-/g,'+').replace(/_/g,'/');var r=atob(s+'==='.slice((s.length+3)%4)),a=new Uint8Array(r.length);for(var i=0;i<r.length;i++)a[i]=r.charCodeAt(i);return a}
  function show(sub){on.style.display=sub?'none':'';off.style.display=sub?'':'none';st.textContent=sub?'Push is on for this device.':(Notification.permission==='denied'?'Notifications are blocked for this site in your browser settings.':'Get notified on this device even when the site is closed.')}
  navigator.serviceWorker.register('/sw.js').then(function(reg){return reg.pushManager.getSubscription()}).then(show).catch(function(){show(null)});
  on.onclick=function(){on.disabled=true;Notification.requestPermission().then(function(p){if(p!=='granted')throw new Error('denied');return navigator.serviceWorker.ready})
    .then(function(reg){return reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b(on.dataset.key)})})
    .then(function(sub){return fetch('/api/push/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint:sub.endpoint})}).then(function(r){if(!r.ok)throw new Error('save');show(sub)})})
    .catch(function(){show(null)}).then(function(){on.disabled=false})};
  off.onclick=function(){navigator.serviceWorker.ready.then(function(reg){return reg.pushManager.getSubscription()}).then(function(sub){if(!sub)return;var ep=sub.endpoint;return sub.unsubscribe().then(function(){return fetch('/api/push/unsubscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint:ep})})})}).then(function(){show(null)})};
})();
</script>`;
  return html(layout("Notifications", body, "/notifications"));
}

export const NOTIFY_CSS = `
.nlist{list-style:none;padding:0;margin:.6rem 0 0;display:flex;flex-direction:column;gap:.35rem}
.nlist a{display:grid;gap:.1rem;padding:.65rem .75rem;border-radius:12px;text-decoration:none;color:inherit;border:1px solid var(--line)}
.nlist a:hover{border-color:var(--ember)}
.nlist li.new a{border-left:4px solid var(--ember)}
.nlist span{font-size:.92rem}.nlist time{font-size:.78rem;color:var(--muted)}
.bell{position:relative}
.bell .nbadge{position:absolute;top:-3px;right:-3px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:var(--ember);color:#fff;font:700 .7rem/18px "Jost",system-ui,sans-serif;text-align:center}
.ntoasts{position:fixed;right:1rem;top:4.5rem;z-index:20;display:flex;flex-direction:column;gap:.6rem;width:min(360px,calc(100vw - 2rem))}
.ntoast{background:var(--card);color:var(--ink);border:1px solid var(--line);border-left:4px solid var(--ember);border-radius:14px;padding:.8rem 2.2rem .8rem .9rem;box-shadow:0 10px 30px rgba(90,40,15,.2);position:relative;animation:ntin .35s cubic-bezier(.22,1,.36,1) both}
.ntoast b{display:block;margin-bottom:.15rem}.ntoast p{margin:0;font-size:.9rem;color:var(--muted)}
.ntoast a.open{display:inline-block;margin-top:.4rem;font-weight:600;font-size:.9rem}
.ntoast button{position:absolute;top:.35rem;right:.4rem;background:none;border:0;color:var(--muted);font-size:1.2rem;cursor:pointer;min-height:32px;min-width:32px}
@keyframes ntin{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.ntoast{animation:none}}
`;

/** Bell badge + pop-ups, loaded on every page for signed-in members. */
export const NOTIFY_SCRIPT = `
(function(){var badge=document.getElementById('bellBadge'),box=document.getElementById('ntoasts');if(!badge||!box)return;var K='notifSeen',timer;
  function seen(){try{return parseInt(localStorage.getItem(K)||'',10)}catch(e){return NaN}}
  function setSeen(v){try{localStorage.setItem(K,String(v))}catch(e){}}
  function toast(n){var t=document.createElement('div');t.className='ntoast';t.setAttribute('role','status');
    var b=document.createElement('b');b.textContent=n.title;var p=document.createElement('p');p.textContent=n.body;t.appendChild(b);t.appendChild(p);
    if(n.href){var a=document.createElement('a');a.className='open';a.href=n.href;a.textContent='Open';t.appendChild(a)}
    var x=document.createElement('button');x.type='button';x.setAttribute('aria-label','Dismiss');x.textContent='×';x.onclick=function(){t.remove()};t.appendChild(x);
    box.appendChild(t);setTimeout(function(){t.remove()},9000)}
  function poll(){var s=seen();fetch('/api/notifications'+(s>0?'?after='+s:''),{headers:{accept:'application/json'},credentials:'same-origin'}).then(function(r){return r.ok?r.json():null}).then(function(d){if(!d)return;
    badge.textContent=d.unread>9?'9+':String(d.unread);badge.hidden=!d.unread;
    var max=d.items.reduce(function(m,n){return Math.max(m,n.id)},s>0?s:0);
    if(s>=0&&location.pathname!=='/notifications')d.items.filter(function(n){return !n.read}).slice(0,3).reverse().forEach(toast);
    if(max>0)setSeen(max);else if(isNaN(s))setSeen(0)}).catch(function(){})}
  poll();timer=setInterval(function(){if(!document.hidden)poll()},30000);document.addEventListener('visibilitychange',function(){if(!document.hidden)poll()});
})();
`;
