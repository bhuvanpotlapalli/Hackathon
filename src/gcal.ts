// Google Calendar: a member connects their Google account once (OAuth, calendar.events scope) and
// every mentorship meeting they book or cancel is added to or removed from their Google Calendar.
// Runs only in the Worker; the browser never talks to Google. Needs GOOGLE_CLIENT_ID and the
// GOOGLE_CLIENT_SECRET secret (see README). Without them the connect button explains it is off.
import type { Me } from "./auth";

export interface GcalEnv {
  DB: D1Database;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APP_ORIGIN?: string;
}

export const GCAL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS google_accounts (
    user_id INTEGER PRIMARY KEY,
    email TEXT NOT NULL DEFAULT '',
    refresh_token TEXT NOT NULL,
    access_token TEXT NOT NULL DEFAULT '',
    expires_at INTEGER NOT NULL DEFAULT 0,
    connected_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS google_events (
    meeting_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    event_id TEXT NOT NULL,
    PRIMARY KEY (meeting_id, user_id)
  )`,
];

const SCOPE = "openid email https://www.googleapis.com/auth/calendar.events";
const STATE_COOKIE = "g_oauth";
const TZ = "America/Phoenix"; // Meetings are stored in Arizona wall time (no daylight saving).

export const gcalConfigured = (env: GcalEnv) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

const redirectUri = (req: Request) => `${new URL(req.url).origin}/google/callback`;
const go = (to: string, cookie?: string) => new Response(null, { status: 303, headers: { location: to, ...(cookie ? { "set-cookie": cookie } : {}) } });

export async function connection(env: GcalEnv, userId: number): Promise<{ email: string; connected_at: string } | null> {
  return env.DB.prepare(`SELECT email, connected_at FROM google_accounts WHERE user_id = ?`).bind(userId).first<{ email: string; connected_at: string }>();
}

// ---------------------------------------------------------------- OAuth
export function connectStart(req: Request, env: GcalEnv): Response {
  if (!gcalConfigured(env)) return go("/account?google=off#google");
  const state = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return new Response(null, {
    status: 302,
    headers: {
      location: `https://accounts.google.com/o/oauth2/v2/auth?${q}`,
      "set-cookie": `${STATE_COOKIE}=${state}; Path=/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    },
  });
}

const clearState = `${STATE_COOKIE}=; Path=/google; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

function cookie(req: Request, name: string): string {
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return m ? m[1] : "";
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  error?: string;
}

async function tokenRequest(env: GcalEnv, fields: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...fields }),
    signal: AbortSignal.timeout(8000),
  });
  return (await res.json().catch(() => ({ error: `http ${res.status}` }))) as TokenResponse;
}

/** The email in an ID token that came straight from Google's token endpoint over TLS. */
function idTokenEmail(idToken = ""): string {
  try {
    const part = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return String(JSON.parse(atob(part + "===".slice((part.length + 3) % 4))).email ?? "").slice(0, 200);
  } catch {
    return "";
  }
}

export async function connectCallback(req: Request, env: GcalEnv, user: Me, url: URL): Promise<Response> {
  if (!gcalConfigured(env)) return go("/account?google=off#google");
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (!state || state !== cookie(req, STATE_COOKIE)) return go("/account?google=failed#google", clearState);
  if (!code) return go("/account?google=cancelled#google", clearState);
  try {
    const t = await tokenRequest(env, { code, redirect_uri: redirectUri(req), grant_type: "authorization_code" });
    if (!t.access_token || !t.refresh_token) {
      console.error("[gcal] token exchange failed", t.error);
      return go("/account?google=failed#google", clearState);
    }
    // People can untick the calendar box on Google's consent screen.
    if (!(t.scope ?? "").includes("calendar.events")) return go("/account?google=scope#google", clearState);
    await env.DB.prepare(
      `INSERT INTO google_accounts (user_id, email, refresh_token, access_token, expires_at, connected_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, refresh_token = excluded.refresh_token, access_token = excluded.access_token, expires_at = excluded.expires_at, connected_at = excluded.connected_at`,
    )
      .bind(user.userId, idTokenEmail(t.id_token), t.refresh_token, t.access_token, Date.now() + (t.expires_in ?? 3600) * 1000, new Date().toISOString())
      .run();
    // Add the meetings already on the books.
    const { results } = await env.DB.prepare(
      `SELECT m.id FROM meetings m JOIN pairs p ON p.id = m.pair_id WHERE (p.mentor_id = ? OR p.mentee_id = ?) AND m.starts_at >= ? ORDER BY m.starts_at LIMIT 25`,
    )
      .bind(user.userId, user.userId, new Date(Date.now() - 7 * 3600e3).toISOString().slice(0, 16))
      .all<{ id: number }>();
    for (const m of results) await addEventFor(env, m.id, user.userId);
    return go("/account?google=connected#google", clearState);
  } catch (err) {
    console.error("[gcal] connect failed", err);
    return go("/account?google=failed#google", clearState);
  }
}

export async function disconnect(env: GcalEnv, user: Me): Promise<Response> {
  await forget(env, user.userId);
  return go("/account?google=disconnected#google");
}

/** Revokes Google access and forgets the tokens. Events already added stay in their calendar. */
export async function forget(env: GcalEnv, userId: number): Promise<void> {
  const row = await env.DB.prepare(`SELECT refresh_token FROM google_accounts WHERE user_id = ?`).bind(userId).first<{ refresh_token: string }>();
  if (row) {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: row.refresh_token }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM google_accounts WHERE user_id = ?`).bind(userId),
    env.DB.prepare(`DELETE FROM google_events WHERE user_id = ?`).bind(userId),
  ]);
}

async function accessToken(env: GcalEnv, userId: number): Promise<string | null> {
  if (!gcalConfigured(env)) return null;
  const row = await env.DB.prepare(`SELECT refresh_token, access_token, expires_at FROM google_accounts WHERE user_id = ?`)
    .bind(userId)
    .first<{ refresh_token: string; access_token: string; expires_at: number }>();
  if (!row) return null;
  if (row.access_token && row.expires_at > Date.now() + 60_000) return row.access_token;
  const t = await tokenRequest(env, { refresh_token: row.refresh_token, grant_type: "refresh_token" });
  if (!t.access_token) {
    // The member revoked access from their Google account: stop trying.
    if (t.error === "invalid_grant") await env.DB.prepare(`DELETE FROM google_accounts WHERE user_id = ?`).bind(userId).run();
    return null;
  }
  await env.DB.prepare(`UPDATE google_accounts SET access_token = ?, expires_at = ? WHERE user_id = ?`)
    .bind(t.access_token, Date.now() + (t.expires_in ?? 3600) * 1000, userId)
    .run();
  return t.access_token;
}

// ---------------------------------------------------------------- events
interface MeetingRow {
  id: number;
  pair_id: number;
  kind: string;
  starts_at: string;
  minutes: number;
  place: string;
  link: string;
  topic: string;
  mentor_name: string;
  mentee_name: string;
}

/** "2026-12-03T18:00" + 30 → "2026-12-03T18:30:00" (wall time, Arizona has no daylight saving). */
export function wallEnd(start: string, minutes: number): string {
  const m = start.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)!;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + minutes * 60e3);
  return d.toISOString().slice(0, 19);
}

const meetingTitle = (m: { topic: string; mentor_name: string; mentee_name: string }) =>
  `Mentorship: ${m.mentor_name.split(" ")[0]} + ${m.mentee_name.split(" ")[0]}${m.topic ? ` · ${m.topic}` : ""}`;

/** A link that opens Google Calendar with the meeting filled in (no connection needed). */
export function googleTemplateUrl(m: { pair_id: number; kind: string; starts_at: string; minutes: number; place: string; link: string; topic: string; mentor_name?: string; mentee_name?: string }, origin: string): string {
  const s = m.starts_at.slice(0, 16).replace(/[-:]/g, "") + "00";
  const e = wallEnd(m.starts_at, m.minutes).replace(/[-:]/g, "");
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: m.mentor_name && m.mentee_name ? meetingTitle({ topic: m.topic, mentor_name: m.mentor_name, mentee_name: m.mentee_name }) : `TechWomenAZ mentor meeting${m.topic ? `: ${m.topic}` : ""}`,
    dates: `${s}/${e}`,
    ctz: TZ,
    details: `Pair page: ${origin}/pair/${m.pair_id}${m.kind === "Virtual" && m.link ? `\nVideo call: ${m.link}` : ""}`,
    location: m.kind === "Virtual" ? m.link || "Online" : m.place,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

async function meetingRow(env: GcalEnv, meetingId: number): Promise<MeetingRow | null> {
  return env.DB.prepare(
    `SELECT m.id, m.pair_id, m.kind, m.starts_at, m.minutes, m.place, m.link, m.topic, a.name AS mentor_name, b.name AS mentee_name
     FROM meetings m JOIN pairs p ON p.id = m.pair_id JOIN users a ON a.id = p.mentor_id JOIN users b ON b.id = p.mentee_id WHERE m.id = ?`,
  )
    .bind(meetingId)
    .first<MeetingRow>();
}

async function addEventFor(env: GcalEnv, meetingId: number, userId: number): Promise<void> {
  try {
    const have = await env.DB.prepare(`SELECT 1 AS x FROM google_events WHERE meeting_id = ? AND user_id = ?`).bind(meetingId, userId).first();
    if (have) return;
    const m = await meetingRow(env, meetingId);
    const token = m && (await accessToken(env, userId));
    if (!m || !token) return;
    const origin = (env.APP_ORIGIN || "https://fortfein.firebytehack.workers.dev").replace(/\/$/, "");
    const res = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        summary: meetingTitle(m),
        description: `TechWomenAZ mentorship meeting.${m.kind === "Virtual" && m.link ? `\nVideo call: ${m.link}` : ""}\nPair page: ${origin}/pair/${m.pair_id}`,
        location: m.kind === "Virtual" ? m.link || "Online" : m.place,
        start: { dateTime: `${m.starts_at.slice(0, 16)}:00`, timeZone: TZ },
        end: { dateTime: wallEnd(m.starts_at, m.minutes), timeZone: TZ },
        reminders: { useDefault: true },
        source: { title: "TechWomenAZ", url: `${origin}/pair/${m.pair_id}` },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error(`[gcal] insert ${res.status} ${await res.text().catch(() => "")}`);
      return;
    }
    const ev = (await res.json()) as { id?: string };
    if (ev.id) await env.DB.prepare(`INSERT OR REPLACE INTO google_events (meeting_id, user_id, event_id) VALUES (?, ?, ?)`).bind(meetingId, userId, ev.id).run();
  } catch (err) {
    console.error("[gcal] insert failed", err);
  }
}

/** Adds a newly booked meeting to the Google Calendar of each pair member who connected one. */
export async function syncMeeting(env: GcalEnv, meetingId: number): Promise<void> {
  if (!gcalConfigured(env)) return;
  const { results } = await env.DB.prepare(
    `SELECT g.user_id FROM meetings m JOIN pairs p ON p.id = m.pair_id JOIN google_accounts g ON g.user_id IN (p.mentor_id, p.mentee_id) WHERE m.id = ?`,
  )
    .bind(meetingId)
    .all<{ user_id: number }>();
  for (const r of results) await addEventFor(env, meetingId, r.user_id);
}

/** Removes a cancelled meeting from every Google Calendar it was added to. Call before deleting the row. */
export async function removeMeeting(env: GcalEnv, meetingId: number): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT user_id, event_id FROM google_events WHERE meeting_id = ?`).bind(meetingId).all<{ user_id: number; event_id: string }>();
  for (const r of results) {
    try {
      const token = await accessToken(env, r.user_id);
      if (token) {
        const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(r.event_id)}?sendUpdates=none`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok && res.status !== 404 && res.status !== 410) console.error(`[gcal] delete ${res.status}`);
      }
    } catch (err) {
      console.error("[gcal] delete failed", err);
    }
  }
  await env.DB.prepare(`DELETE FROM google_events WHERE meeting_id = ?`).bind(meetingId).run();
}

/** The Google Calendar card for /account and /calendar. */
export async function googleCard(env: GcalEnv, user: Me, url?: URL): Promise<string> {
  const conn = await connection(env, user.userId);
  const status = url?.searchParams.get("google") ?? "";
  const msg: Record<string, [string, boolean]> = {
    connected: ["Google Calendar connected. Your upcoming meetings were added.", false],
    disconnected: ["Google Calendar disconnected. Meetings already added stay in your calendar.", false],
    off: ["Google Calendar isn't set up on this site yet. Ask the program team to add the Google keys.", true],
    failed: ["Google didn't finish connecting. Please try again.", true],
    cancelled: ["You cancelled the Google sign-in. Nothing was connected.", true],
    scope: ["Google Calendar wasn't connected because calendar access was unticked. Try again and allow calendar events.", true],
  };
  const note = msg[status]
    ? `<div class="notice"${msg[status][1] ? ' role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16"' : ""}>${msg[status][0]}</div>`
    : "";
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  return `<div class="card gcal" id="google" style="margin-top:1rem">${note}
  <div class="row" style="gap:.8rem;align-items:flex-start;flex-wrap:nowrap"><span class="gcal-ico" aria-hidden="true">31</span><div style="flex:1">
  <h2 style="font-size:1.2rem;margin:0 0 .2rem">Google Calendar</h2>
  ${
    conn
      ? `<p class="muted" style="margin:0 0 .6rem">Connected${conn.email ? ` as <b>${esc(conn.email)}</b>` : ""}. Meetings you book or cancel show up in your Google Calendar automatically.</p>
  <form method="post" action="/google/disconnect"><button class="btn small ghost" type="submit">Disconnect</button></form>`
      : `<p class="muted" style="margin:0 0 .6rem">Connect your Google account and every mentorship meeting is added to your Google Calendar, and removed if it's cancelled.</p>
  <a class="btn small" href="/google/connect">Connect Google Calendar</a>`
  }</div></div></div>`;
}

export const GCAL_CSS = `.gcal-ico{flex:none;width:44px;height:44px;border-radius:10px;border:2px solid #4285f4;color:#1a56c4;display:grid;place-items:center;font:700 1rem "Jost",system-ui,sans-serif;background:#fff}`;
