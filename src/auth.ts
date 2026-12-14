// Accounts, sessions, and access control. Email + password with PBKDF2-SHA256,
// server-side sessions in D1, and a one-time admin bootstrap.
import * as db from "./db";
import { adminPeople, appUrl, mail, mailConfigured, sendMail, sendMails } from "./email";
import { ALL_PATHS, AREAS, AVAILABILITY, FORMATS, clamp, normCareer } from "./logic";
import { esc, html, layout, options } from "./ui";
import { TERMS_VERSION } from "./legal";
import * as gcal from "./gcal";

export interface Env {
  DB: D1Database;
  AI?: Ai;
  /** Comma-separated emails that become program admins when they sign up. */
  ADMIN_EMAIL?: string;
  /** Resend API key. Without it the site runs fine and simply sends no email. */
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_REPLY_TO?: string;
  /** "1" logs emails to the console instead of sending them (local development). */
  EMAIL_LOG?: string;
  /** Absolute origin used in email links, e.g. https://fortfein.firebytehack.workers.dev */
  APP_ORIGIN?: string;
  /** Google OAuth client for Google Calendar sync (secret via `wrangler secret put GOOGLE_CLIENT_SECRET`). */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Web Push (VAPID) keys: run `node scripts/vapid-keys.mjs`. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

const COOKIE = "ember_session";
const SESSION_DAYS = 30;
const ITERATIONS = 100_000;
const MIN_PASSWORD = 10;
const MAX_FAILED = 8;
const LOCK_MINUTES = 15;

export interface Me {
  accountId: number;
  userId: number;
  email: string;
  name: string;
  /** employer = a company contact with an organization (see accounts.org_id). */
  role: "mentee" | "mentor" | "employer" | "admin";
  /** Program admin permission, separate from the role above. */
  admin: boolean;
  /** Employer accounts stay unapproved until a program admin approves them. */
  approved: boolean;
  /** What the member signed up as, independent of the admin permission. */
  profileRole: "mentee" | "mentor";
  /** Organization this account manages, for employer accounts. */
  orgId: number | null;
}

// ---------------------------------------------------------------- crypto
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** pbkdf2$<iterations>$<salt>$<hash> */
async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" }, key, 256);
  return `pbkdf2$${ITERATIONS}$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, want] = stored.split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !want) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromB64url(salt), iterations: parseInt(iter, 10), hash: "SHA-256" }, key, 256);
  const got = b64url(new Uint8Array(bits));
  // Constant-time-ish compare.
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------- sessions
function cookieValue(req: Request, name: string): string {
  const raw = req.headers.get("cookie") ?? "";
  const m = raw.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return m ? m[1] : "";
}

function sessionCookie(token: string, maxAge: number): string {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export async function me(req: Request, env: Env): Promise<Me | null> {
  const token = cookieValue(req, COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT a.id AS account_id, a.email, a.role AS account_role, a.org_id, a.approved, a.user_id, u.name, u.role AS user_role
     FROM sessions s JOIN accounts a ON a.id = s.account_id JOIN users u ON u.id = a.user_id
     WHERE s.id = ? AND s.expires_at > ?`,
  )
    .bind(await sha256(token), new Date().toISOString())
    .first<{ account_id: number; email: string; account_role: string; org_id: number | null; approved: number; user_id: number; name: string; user_role: string }>();
  if (!row) return null;
  return {
    accountId: row.account_id,
    userId: row.user_id,
    email: row.email,
    name: row.name,
    // An employer contact keeps the employer view even if they also administer the program.
    role: row.org_id ? "employer" : row.account_role === "admin" ? "admin" : row.user_role === "mentor" ? "mentor" : "mentee",
    admin: row.account_role === "admin",
    approved: row.approved !== 0,
    profileRole: row.user_role === "mentor" ? "mentor" : "mentee",
    orgId: row.org_id ?? null,
  };
}

async function startSession(env: Env, accountId: number): Promise<Response> {
  const token = randomToken();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).bind(new Date(now).toISOString()),
    env.DB
      .prepare(`INSERT INTO sessions (id, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)`)
      .bind(await sha256(token), accountId, new Date(now).toISOString(), new Date(now + SESSION_DAYS * 864e5).toISOString()),
  ]);
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": sessionCookie(token, SESSION_DAYS * 86400) } });
}

export async function logout(req: Request, env: Env): Promise<Response> {
  const token = cookieValue(req, COOKIE);
  if (token) await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(await sha256(token)).run();
  return new Response(null, { status: 303, headers: { location: "/login?out=1", "set-cookie": sessionCookie("", 0) } });
}

/** A plain page with a sign-out button, for anyone who opens /logout directly. */
export function logoutPage(user: Me | null): Response {
  const body = user
    ? `<div class="card" style="max-width:26rem"><h1>Log out</h1><p class="muted">You're signed in as ${esc(user.email)}.</p>
<form method="post" action="/logout"><button class="btn" type="submit" style="width:100%">Log out</button></form>
<p style="margin-top:.8rem"><a href="/home">Back to your dashboard</a></p></div>`
    : `<div class="card" style="max-width:26rem"><h1>You're logged out</h1><p><a class="btn" href="/login">Sign in</a></p></div>`;
  return html(layout("Log out", body));
}

/** Only same-site form posts are accepted (cookies are SameSite=Lax as well). */
export function sameOrigin(req: Request): boolean {
  if (req.method !== "POST") return true;
  const origin = req.headers.get("origin");
  if (!origin) return true; // some browsers omit it on same-origin posts
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}

/** Adds the headers a public site should always send. */
export function secure(res: Response): Response {
  const h = new Headers(res.headers);
  h.set("x-content-type-options", "nosniff");
  h.set("x-frame-options", "DENY");
  h.set("referrer-policy", "strict-origin-when-cross-origin");
  h.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  h.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  h.set(
    "content-security-policy",
    "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; " +
      "img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "font-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'",
  );
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// ---------------------------------------------------------------- pages
const field = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200;

export function loginPage(next = "", error = "", notice = ""): Response {
  const body = `
<div class="banner"><h1>Sign in</h1><p>TechWomenAZ mentoring: matched by coursework, kept going with a flame for every pair.</p></div>
${notice ? `<div class="notice">${esc(notice)}</div>` : ""}
${error ? `<div class="notice" role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16">${esc(error)}</div>` : ""}
<form method="post" action="/login" class="card" style="max-width:26rem">
  <input type="hidden" name="next" value="${esc(next)}">
  <label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email" maxlength="200">
  <label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="current-password">
  <button class="btn" type="submit" style="margin-top:1rem;width:100%">Sign in</button>
  <p class="muted" style="font-size:.9rem;margin-top:.8rem">New here? <a href="/signup">Create an account</a> · <a href="/forgot">Forgot your password?</a></p>
</form>`;
  return html(layout("Sign in", body, "/login"));
}

export async function loginSubmit(req: Request, env: Env): Promise<Response> {
  const f = await req.formData();
  const email = field(f, "email", 200).toLowerCase();
  const password = String(f.get("password") ?? "");
  const next = field(f, "next", 300);
  const back = `/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  if (!validEmail(email) || !password) return loginPage(next, "Enter your email and password.");
  const account = await env.DB.prepare(`SELECT id, pass_hash, failed, locked_until FROM accounts WHERE email = ?`)
    .bind(email)
    .first<{ id: number; pass_hash: string; failed: number; locked_until: string }>();
  const bad = "That email and password don't match an account.";
  if (!account) return loginPage(next, bad);
  if (account.locked_until && account.locked_until > new Date().toISOString())
    return loginPage(next, `Too many attempts. Try again after ${new Date(account.locked_until).toLocaleTimeString("en-US", { timeZone: "America/Phoenix" })} (Arizona).`);
  if (!(await verifyPassword(password, account.pass_hash))) {
    const failed = account.failed + 1;
    const locked = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60e3).toISOString() : "";
    await env.DB.prepare(`UPDATE accounts SET failed = ?, locked_until = ? WHERE id = ?`).bind(failed, locked, account.id).run();
    return loginPage(next, locked ? "Too many attempts. This account is locked for 15 minutes." : bad);
  }
  await env.DB.prepare(`UPDATE accounts SET failed = 0, locked_until = '' WHERE id = ?`).bind(account.id).run();
  const res = await startSession(env, account.id);
  const loc = next.startsWith("/") && !next.startsWith("//") ? next : "/home";
  return new Response(null, { status: 303, headers: { location: loc, "set-cookie": res.headers.get("set-cookie")! } });
}

export function signupPage(error = "", form: Record<string, string> = {}): Response {
  const body = `
<div class="banner"><h1>Create your account</h1><p>For college students and adults (18+). No tech degree needed.</p></div>
${error ? `<div class="notice" role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16">${esc(error)}</div>` : ""}
<form method="post" action="/signup" class="card">
  <fieldset><legend><b>I want to…</b></legend>
    <label class="check"><input type="radio" name="role" value="mentee" ${form.role !== "mentor" ? "checked" : ""} onchange="roleChange()"> Find a mentor</label>
    <label class="check"><input type="radio" name="role" value="mentor" ${form.role === "mentor" ? "checked" : ""} onchange="roleChange()"> Be a mentor</label>
    <label class="check"><input type="radio" name="role" value="employer" ${form.role === "employer" ? "checked" : ""} onchange="roleChange()"> I represent an employer</label>
  </fieldset>
  <div id="employerBox" style="display:none">
    <label for="org">Organization</label><input id="org" name="org" maxlength="120" value="${esc(form.org ?? "")}" placeholder="e.g. Saguaro Health">
    <label for="website">Organization website (optional)</label><input id="website" name="website" maxlength="300" value="${esc(form.website ?? "")}" placeholder="https://">
    <p class="muted" style="font-size:.85rem;margin:.2rem 0 0">Your account posts roles and prep courses for this organization, and sees which students fit.</p>
  </div>
  <div class="two">
    <div><label for="name">Name</label><input id="name" name="name" required maxlength="80" autocomplete="name" value="${esc(form.name ?? "")}"></div>
    <div><label for="email">Email</label><input id="email" name="email" type="email" required maxlength="200" autocomplete="email" value="${esc(form.email ?? "")}"></div>
    <div><label for="password">Password</label><input id="password" name="password" type="password" required minlength="${MIN_PASSWORD}" autocomplete="new-password" aria-describedby="pwhint"></div>
    <div><label for="password2">Password again</label><input id="password2" name="password2" type="password" required minlength="${MIN_PASSWORD}" autocomplete="new-password"></div>
  </div>
  <p class="muted" id="pwhint" style="font-size:.85rem;margin:.3rem 0 0">At least ${MIN_PASSWORD} characters. We never email you your password.</p>
  <div class="two">
    <div class="not-employer"><label for="career">Career path</label><select id="career" name="career">${options(ALL_PATHS, form.career ?? "")}</select></div>
    <div><label for="headline"><span id="headlineLabel">Where you are now</span> <span class="muted">(optional)</span></label><input id="headline" name="headline" maxlength="120" value="${esc(form.headline ?? "")}" placeholder="e.g. ASU junior, Graphic Design"></div>
    <div class="not-employer"><label for="school">School or program <span class="muted">(optional)</span></label><input id="school" name="school" maxlength="120" value="${esc(form.school ?? "")}"></div>
    <div class="not-employer"><label for="availability">Availability</label><select id="availability" name="availability">${options(AVAILABILITY)}</select></div>
    <div class="not-employer"><label for="format">Meeting format</label><select id="format" name="format">${options(FORMATS, "Both")}</select></div>
    <div><label for="area">Area</label><select id="area" name="area">${options(AREAS)}</select></div>
    <div id="capBox" style="display:none"><label for="capacity">Mentees you can take</label><input id="capacity" name="capacity" type="number" min="1" max="20" value="2"></div>
    <div class="mentee-only"><label for="confidence">Confidence about your tech career, 1 to 10 <span class="muted">(optional)</span></label><input id="confidence" name="confidence" type="number" min="1" max="10" placeholder="e.g. 5" aria-describedby="confhint"><p class="muted" id="confhint" style="font-size:.85rem;margin:.3rem 0 0">Only used, anonymously and combined with others, to show how the program helps.</p></div>
  </div>
  <div class="not-employer">
  <label for="courses" id="coursesLabel">Courses you're taking or have taken</label>
  <input id="courses" name="courses" maxlength="400" required placeholder="Separate with commas: Intro to UX Design, Statistics, SQL Databases" value="${esc(form.courses ?? "")}">
  <label for="goal" id="goalLabel">Your main goal</label>
  <input id="goal" name="goal" maxlength="200" required value="${esc(form.goal ?? "")}" placeholder="e.g. Land a UX internship by May">
  </div>
  <label class="check mentee-only" style="margin-top:.8rem"><input type="checkbox" name="no_degree" value="1"> I don't have a tech degree <span class="muted">&nbsp;(optional)</span></label>
  <label class="check" style="margin-top:.8rem"><input type="checkbox" name="adult" value="1" required> <span id="adultText">I'm 18 or older and in college or beyond</span></label>
  <label class="check consent"><input type="checkbox" name="consent" value="1" required aria-describedby="consentNote"> <span>I agree to the <a href="/terms" target="_blank" rel="noopener">Terms of use</a> and have read the <a href="/privacy" target="_blank" rel="noopener">Privacy policy</a>, including who can see my profile.</span></label>
  <p class="muted" id="consentNote" style="font-size:.85rem;margin:.3rem 0 0">TechWomenAZ stores your answers to run the program and only ever reports combined, anonymous results. You can download or delete your data at any time from your account page. Links open in a new tab.</p>
  <button class="btn" type="submit" style="margin-top:1rem">Create account</button>
  <p class="muted" style="font-size:.9rem;margin-top:.6rem">Already have an account? <a href="/login">Sign in</a></p>
</form>
<script>
function roleChange(){var r=document.querySelector('input[name=role]:checked').value,m=r==='mentor',e=r==='employer';
document.getElementById('capBox').style.display=m?'block':'none';
document.getElementById('employerBox').style.display=e?'block':'none';
document.getElementById('courses').required=!e;document.getElementById('goal').required=!e;
[].forEach.call(document.querySelectorAll('.not-employer'),function(x){x.style.display=e?'none':''});
[].forEach.call(document.querySelectorAll('.mentee-only'),function(x){x.style.display=r==='mentee'?'':'none'});
document.getElementById('adultText').textContent=e?"I'm 18 or older and authorized to act for this organization":"I'm 18 or older and in college or beyond";
document.getElementById('coursesLabel').textContent=e?'Coursework you want students to have (optional)':m?'Courses you have taken or teach':'Courses you are taking or have taken';
document.getElementById('goalLabel').textContent=e?'What you are hiring for (optional)':m?'What you can help with':'Your main goal';
document.getElementById('headlineLabel').textContent=e?'Your title':'Where you are now';}
roleChange();
</script>`;
  return html(layout("Create account", body, "/signup"));
}

export async function signupSubmit(req: Request, env: Env): Promise<Response> {
  const f = await req.formData();
  const roleField = field(f, "role", 20);
  const role: "mentee" | "mentor" | "employer" = roleField === "mentor" ? "mentor" : roleField === "employer" ? "employer" : "mentee";
  const employer = role === "employer";
  const name = field(f, "name", 80);
  const email = field(f, "email", 200).toLowerCase();
  const password = String(f.get("password") ?? "");
  const password2 = String(f.get("password2") ?? "");
  const goal = field(f, "goal", 200);
  const courses = field(f, "courses", 400);
  const orgName = field(f, "org", 120);
  const area = AREAS.includes(field(f, "area", 40)) ? field(f, "area", 40) : AREAS[0];
  const form = {
    role,
    name,
    email,
    goal,
    courses,
    career: field(f, "career", 60),
    headline: field(f, "headline", 120),
    school: field(f, "school", 120),
    org: orgName,
    website: field(f, "website", 300),
  };
  const fail = (msg: string) => signupPage(msg, form);
  if (!name) return fail("Add your name.");
  if (employer ? !orgName : !goal || !courses) return fail(employer ? "Add the name of the organization you work for." : "Add your courses and goal.");
  if (!validEmail(email)) return fail("Enter a valid email address.");
  if (password.length < MIN_PASSWORD) return fail(`Use at least ${MIN_PASSWORD} characters for your password.`);
  if (password !== password2) return fail("The two passwords don't match.");
  if (!f.get("adult")) return fail("TechWomenAZ mentoring is for people 18+ in college or beyond.");
  if (!f.get("consent")) return fail("Please tick the data consent box so we can match you.");
  const taken = await env.DB.prepare(`SELECT id FROM accounts WHERE email = ?`).bind(email).first<{ id: number }>();
  if (taken) return fail("An account with that email already exists. Try signing in.");
  if (employer) {
    const listed = await env.DB.prepare(`SELECT id FROM orgs WHERE name = ?`).bind(orgName).first<{ id: number }>();
    if (listed) return fail("That organization is already listed. Ask the program team to attach your account to it.");
  }
  const userId = await db.createUser(env.DB, {
    name,
    // Employer contacts keep a mentor-shaped profile row so they can message students and appear in the directory.
    role: employer ? "mentor" : role === "mentor" ? "mentor" : "mentee",
    career: normCareer(form.career),
    // Data minimization: each role only stores the fields it is asked for.
    no_degree: role === "mentee" && f.get("no_degree") ? 1 : 0,
    goal: employer ? `Hiring for ${orgName}` : goal,
    headline: form.headline,
    courses: employer ? "" : courses,
    school: employer ? "" : form.school,
    availability: AVAILABILITY.includes(field(f, "availability", 40)) ? field(f, "availability", 40) : AVAILABILITY[0],
    format: FORMATS.includes(field(f, "format", 20)) ? field(f, "format", 20) : "Both",
    area,
    confidence: role !== "mentee" ? 5 : clamp(parseInt(field(f, "confidence", 2), 10) || 5, 1, 10),
    capacity: role === "mentor" ? clamp(parseInt(field(f, "capacity", 2), 10) || 2, 1, 20) : 0,
  });
  let orgId: number | null = null;
  if (employer) {
    const web = form.website;
    const org = await env.DB.prepare(`INSERT INTO orgs (name, kind, about, website, area, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`)
      .bind(orgName, "Company", "", /^https?:\/\//.test(web) ? web : "", area, new Date().toISOString())
      .first<{ id: number }>();
    orgId = org!.id;
  }
  // ADMIN_EMAIL (or, failing that, the very first account) is the program admin,
  // so a fresh install always has someone who can post opportunities and invite people.
  const others = await env.DB.prepare(`SELECT COUNT(*) AS n FROM accounts`).first<{ n: number }>();
  const allowed = (env.ADMIN_EMAIL ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  // The very first account bootstraps the program even if it is an employer contact, so a fresh
  // install always has someone who can administer it.
  const admin = allowed.includes(email) || !others || others.n === 0;
  const row = await env.DB.prepare(`INSERT INTO accounts (user_id, email, pass_hash, role, org_id, approved, created_at, terms_version, terms_accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(userId, email, await hashPassword(password), admin ? "admin" : "member", orgId, employer && !admin ? 0 : 1, new Date().toISOString(), TERMS_VERSION, new Date().toISOString())
    .first<{ id: number }>();
  const res = await startSession(env, row!.id);
  // Welcome the member and tell the program team who joined. Both are best effort.
  const home = employer ? "/employer" : "/home";
  await sendMail(
    env,
    mail.welcome(email, name, employer ? `an employer contact for ${orgName}` : role === "mentor" ? "a mentor" : "a mentee", appUrl(env, home)),
  );
  const admins = await adminPeople(env);
  await sendMails(
    env,
    admins
      .filter((a) => a.email !== email)
      .map((a) => mail.newMember(a.email, a.name, name, email, employer ? "employer" : role === "mentor" ? "mentor" : "mentee", appUrl(env, "/admin/accounts"))),
  );
  return new Response(null, {
    status: 303,
    headers: {
      location: employer ? (admin ? "/employer" : "/pending") : role === "mentor" ? `/mentor/${userId}` : `/matches/${userId}?new=1`,
      "set-cookie": res.headers.get("set-cookie")!,
    },
  });
}

// ---------------------------------------------------------------- account + reset
export async function accountPage(req: Request, env: Env, url: URL): Promise<Response> {
  const user = (await me(req, env))!;
  const google = user.role === "employer" ? "" : await gcal.googleCard(env, user, url);
  const body = `
<div class="banner"><h1>Your account</h1><p>${esc(user.email)} · ${user.role === "admin" ? "Program admin" : user.role === "employer" ? "Employer contact" : user.role === "mentor" ? "Mentor" : "Mentee"}</p></div>
${url.searchParams.get("saved") ? `<div class="notice">Account updated.</div>` : ""}
${url.searchParams.get("badsaved") ? `<div class="notice" role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16">Could not change your password. Check your current password and use at least ${MIN_PASSWORD} characters.</div>` : ""}
${url.searchParams.get("baddelete") ? `<div class="notice" role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16">Your account was not deleted. Check your password and type <b>delete</b> to confirm.</div>` : ""}
${url.searchParams.get("lastadmin") ? `<div class="notice" role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16">You are the last admin. Make someone else an admin before deleting your account.</div>` : ""}
<div class="two" style="align-items:start">
  <div class="card"><h2 style="font-size:1.2rem;margin-top:0">Change password</h2>
    <form method="post" action="/account/password">
      <label for="current">Current password</label><input id="current" name="current" type="password" required autocomplete="current-password">
      <label for="next">New password</label><input id="next" name="next" type="password" required minlength="${MIN_PASSWORD}" autocomplete="new-password">
      <label for="next2">New password again</label><input id="next2" name="next2" type="password" required minlength="${MIN_PASSWORD}" autocomplete="new-password">
      <button class="btn" type="submit" style="margin-top:1rem">Change password</button>
    </form></div>
  <div class="card"><h2 style="font-size:1.2rem;margin-top:0">Your profile</h2>
    <p class="muted">Your name, courses, goal, availability and bio live on your profile.</p>
    ${user.role === "employer" ? `<a class="btn ghost" href="/employer">Employer dashboard</a>` : `<a class="btn ghost" href="/profile/${user.userId}">Edit my profile</a>`}
    <a class="btn ghost" href="/notifications#settings">Notification settings</a>
    <a class="btn ghost" href="/account/export">Download my data (JSON)</a>
    ${user.admin ? `<a class="btn ghost" href="/campfire">Program overview</a><a class="btn ghost" href="/admin/accounts">Manage accounts</a>` : ""}
    <form method="post" action="/logout" style="margin-top:.8rem"><button class="btn ghost" type="submit">Log out</button></form>
  </div>
</div>
${google}
<div class="card" style="margin-top:1rem;border-color:#f5c2bd">
  <h2 style="font-size:1.2rem;margin-top:0">Delete my account</h2>
  <p class="muted">This removes your account, your pairs, meetings, messages and courses for good. Download anything you want to keep first.</p>
  <form method="post" action="/account/delete" onsubmit="return confirm('Delete your account and all of its data? This cannot be undone.')">
    <div class="two">
      <div><label for="dpassword">Your password</label><input id="dpassword" name="password" type="password" required autocomplete="current-password"></div>
      <div><label for="dconfirm">Type delete to confirm</label><input id="dconfirm" name="confirm" required pattern="delete" title="Type the word delete"></div>
    </div>
    <button class="btn" type="submit" style="margin-top:1rem;background:#b3261e">Delete my account</button>
  </form>
</div>`;
  return html(layout("Account", body, "/account"));
}

export async function changePassword(req: Request, env: Env): Promise<Response> {
  const user = (await me(req, env))!;
  const f = await req.formData();
  const current = String(f.get("current") ?? "");
  const next = String(f.get("next") ?? "");
  const next2 = String(f.get("next2") ?? "");
  const account = await env.DB.prepare(`SELECT pass_hash FROM accounts WHERE id = ?`).bind(user.accountId).first<{ pass_hash: string }>();
  if (!account || !(await verifyPassword(current, account.pass_hash)) || next.length < MIN_PASSWORD || next !== next2) {
    return new Response(null, { status: 303, headers: { location: "/account?badsaved=1" } });
  }
  await env.DB.prepare(`UPDATE accounts SET pass_hash = ? WHERE id = ?`).bind(await hashPassword(next), user.accountId).run();
  // Keep this session, drop the others.
  const keep = cookieValue(req, COOKIE);
  await env.DB.prepare(`DELETE FROM sessions WHERE account_id = ? AND id <> ?`).bind(user.accountId, await sha256(keep)).run();
  return new Response(null, { status: 303, headers: { location: "/account?saved=1" } });
}

export function resetPage(token: string, error = ""): Response {
  const body = `
<div class="banner"><h1>Set a new password</h1><p>This link works once and expires in 24 hours.</p></div>
${error ? `<div class="notice" role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16">${esc(error)}</div>` : ""}
<form method="post" action="/reset" class="card" style="max-width:26rem">
  <input type="hidden" name="token" value="${esc(token)}">
  <label for="password">New password</label><input id="password" name="password" type="password" required minlength="${MIN_PASSWORD}" autocomplete="new-password">
  <label for="password2">New password again</label><input id="password2" name="password2" type="password" required minlength="${MIN_PASSWORD}" autocomplete="new-password">
  <button class="btn" type="submit" style="margin-top:1rem;width:100%">Save password</button>
</form>`;
  return html(layout("Set a new password", body, ""));
}

export async function resetForm(req: Request, env: Env, url: URL): Promise<Response> {
  const token = (url.searchParams.get("token") ?? "").slice(0, 100);
  if (!token) return resetPage("", "That reset link is missing its token. Ask a program admin for a new one.");
  const row = await env.DB.prepare(`SELECT used, expires_at FROM password_resets WHERE token = ?`).bind(await sha256(token)).first<{ used: number; expires_at: string }>();
  if (!row || row.used || row.expires_at <= new Date().toISOString()) return resetPage("", "That reset link has expired or was already used. Ask a program admin for a new one.");
  return resetPage(token);
}

export async function resetSubmit(req: Request, env: Env): Promise<Response> {
  const f = await req.formData();
  const token = field(f, "token", 100);
  const password = String(f.get("password") ?? "");
  const password2 = String(f.get("password2") ?? "");
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(`SELECT account_id, used, expires_at FROM password_resets WHERE token = ?`)
    .bind(tokenHash)
    .first<{ account_id: number; used: number; expires_at: string }>();
  if (!row || row.used || row.expires_at <= new Date().toISOString()) return resetPage("", "That reset link has expired or was already used. Ask a program admin for a new one.");
  if (password.length < MIN_PASSWORD) return resetPage(token, `Use at least ${MIN_PASSWORD} characters.`);
  if (password !== password2) return resetPage(token, "The two passwords don't match.");
  await env.DB.batch([
    env.DB.prepare(`UPDATE accounts SET pass_hash = ?, failed = 0, locked_until = '' WHERE id = ?`).bind(await hashPassword(password), row.account_id),
    env.DB.prepare(`UPDATE password_resets SET used = 1 WHERE token = ?`).bind(tokenHash),
    env.DB.prepare(`DELETE FROM sessions WHERE account_id = ?`).bind(row.account_id),
  ]);
  return new Response(null, { status: 303, headers: { location: "/login?reset=1" } });
}

// ---------------------------------------------------------------- admin: accounts
export async function adminAccounts(req: Request, env: Env, url: URL): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT a.id, a.user_id, a.email, a.role, a.org_id, a.approved, a.created_at, u.name, u.role AS user_role, o.name AS org_name,
      (SELECT COUNT(*) FROM sessions s WHERE s.account_id = a.id AND s.expires_at > ?) AS sessions
     FROM accounts a JOIN users u ON u.id = a.user_id LEFT JOIN orgs o ON o.id = a.org_id ORDER BY a.created_at`,
  )
    .bind(new Date().toISOString())
    .all<{ id: number; user_id: number; email: string; role: string; org_id: number | null; approved: number; org_name: string | null; created_at: string; name: string; user_role: string; sessions: number }>();
  const link = url.searchParams.get("link") ?? "";
  const origin = new URL(url).origin;
  const body = `
<div class="banner"><div class="row" style="justify-content:space-between;position:relative;z-index:1"><h1>Accounts</h1><a class="btn light" href="/campfire">Campfire</a></div>
<p>Invite people by having them sign up at /signup. Issue a reset link if someone is locked out.</p></div>
${link ? `<div class="notice">One-time reset link (share it privately, it expires in 24 hours):<br><code style="word-break:break-all">${esc(origin)}/reset?token=${esc(link)}</code></div>` : ""}
${url.searchParams.get("role") ? `<div class="notice">Role updated.</div>` : ""}
${url.searchParams.get("self") ? `<div class="notice" role="alert">You cannot remove your own admin access. Ask another admin to do it.</div>` : ""}
${url.searchParams.get("last") ? `<div class="notice" role="alert">That is the last admin account. Make someone else an admin first.</div>` : ""}
${url.searchParams.get("removed") ? `<div class="notice">Account and its data deleted.</div>` : ""}
${url.searchParams.get("emailed") ? `<div class="notice">Reset link emailed to the member.</div>` : ""}
${url.searchParams.get("approved") ? `<div class="notice">Employer account approved and emailed.</div>` : ""}
<div class="card"><h2 style="font-size:1.2rem;margin-top:0">${rows.results.length} account${rows.results.length === 1 ? "" : "s"}</h2>
${rows.results
  .map(
    (a) => `<div class="dm" style="cursor:default">
  <span class="pavatar sm">${esc(a.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase())}</span>
  <span class="tbody"><span class="tname">${esc(a.name)} ${a.role === "admin" ? `<span class="chip sage">Admin</span>` : ""}${a.org_id ? `<span class="chip">Employer</span>` : ""}${a.org_id && !a.approved ? `<span class="chip" style="background:#fdecea;color:#7a1f16">Pending</span>` : ""}</span>
  <span class="tlast">${esc(a.email)} · ${a.org_name ? esc(a.org_name) : esc(a.user_role)} · joined ${esc(a.created_at.slice(0, 10))}${a.sessions ? ` · ${a.sessions} active session${a.sessions === 1 ? "" : "s"}` : ""}</span></span>
  <span class="row" style="gap:.3rem;flex-wrap:wrap">
    ${a.org_id && !a.approved ? `<form method="post" action="/admin/accounts/${a.id}/approve"><button class="btn small" type="submit">Approve</button></form>` : ""}
    <a class="btn small ghost" href="/profile/${a.user_id}">View profile</a>
    <form method="post" action="/admin/accounts/${a.id}/reset"><button class="btn small ghost" type="submit">Reset link</button></form>
    <form method="post" action="/admin/accounts/${a.id}/role"><input type="hidden" name="role" value="${a.role === "admin" ? "member" : "admin"}"><button class="btn small ghost" type="submit">${a.role === "admin" ? "Remove admin" : "Make admin"}</button></form>
    <form method="post" action="/admin/accounts/${a.id}/delete" onsubmit="return confirm('Delete ${esc(a.name.replace(/'/g, "\\'"))} and all of their data? This cannot be undone.')"><button class="btn small ghost" type="submit" style="border-color:#f5c2bd;color:#b3261e">Delete</button></form>
  </span>
</div>`,
  )
  .join("") || `<p class="muted">No accounts yet.</p>`}
</div>`;
  return html(layout("Accounts", body, "/admin/accounts"));
}

export async function adminIssueReset(req: Request, env: Env, accountId: number): Promise<Response> {
  const account = await env.DB.prepare(`SELECT id FROM accounts WHERE id = ?`).bind(accountId).first<{ id: number }>();
  if (!account) return new Response(null, { status: 303, headers: { location: "/admin/accounts" } });
  const token = await issueReset(env, accountId);
  // Email it when a sender is configured; the link is also shown on the accounts page as a fallback.
  const who = await env.DB.prepare(`SELECT a.email, u.name FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.id = ?`)
    .bind(accountId)
    .first<{ email: string; name: string }>();
  const sent = who ? await sendMail(env, mail.reset(who.email, who.name, appUrl(env, `/reset?token=${token}`))) : false;
  return new Response(null, { status: 303, headers: { location: `/admin/accounts?link=${token}${sent ? "&emailed=1" : ""}` } });
}

export async function adminSetRole(req: Request, env: Env, accountId: number): Promise<Response> {
  const f = await req.formData();
  const role = field(f, "role", 10) === "admin" ? "admin" : "member";
  const back = (q: string) => new Response(null, { status: 303, headers: { location: `/admin/accounts?${q}` } });
  const current = await me(req, env);
  if (current && current.accountId === accountId && role !== "admin") return back("self=1");
  if (role !== "admin") {
    // Never leave the program without an admin.
    const admins = await env.DB.prepare(`SELECT COUNT(*) AS n FROM accounts WHERE role = 'admin'`).first<{ n: number }>();
    if ((admins?.n ?? 0) <= 1) return back("last=1");
  }
  await env.DB.prepare(`UPDATE accounts SET role = ? WHERE id = ?`).bind(role, accountId).run();
  return back("role=1");
}

// ---------------------------------------------------------------- forgot password
/** Creates a one-time reset token and returns the raw value (only its hash is stored). */
async function issueReset(env: Env, accountId: number): Promise<string> {
  const token = randomToken(24);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM password_resets WHERE expires_at <= ? OR used = 1`).bind(new Date(now).toISOString()),
    env.DB.prepare(`INSERT INTO password_resets (token, account_id, expires_at, used) VALUES (?, ?, ?, 0)`)
      .bind(await sha256(token), accountId, new Date(now + 864e5).toISOString()),
  ]);
  return token;
}

export function forgotPage(notice = "", error = ""): Response {
  const body = `
<div class="banner"><h1>Forgot your password?</h1><p>We email you a link that works once and expires in 24 hours.</p></div>
${error ? `<div class="notice" role="alert" style="background:#fdecea;border-color:#f5c2bd;color:#7a1f16">${esc(error)}</div>` : ""}
${notice ? `<div class="notice">${esc(notice)}</div>` : ""}
<form method="post" action="/forgot" class="card" style="max-width:26rem">
  <label for="email">Email</label><input id="email" name="email" type="email" required maxlength="200" autocomplete="email">
  <button class="btn" type="submit" style="margin-top:1rem;width:100%">Email me a reset link</button>
  <p class="muted" style="font-size:.9rem;margin-top:.8rem">Remembered it? <a href="/login">Sign in</a>. No email coming? Ask the program team for a link.</p>
</form>`;
  return html(layout("Forgot your password", body, ""));
}

export async function forgotSubmit(req: Request, env: Env): Promise<Response> {
  const f = await req.formData();
  const email = field(f, "email", 200).toLowerCase();
  if (!validEmail(email)) return forgotPage("", "Enter a valid email address.");
  const account = await env.DB.prepare(`SELECT a.id, u.name FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.email = ?`)
    .bind(email)
    .first<{ id: number; name: string }>();
  if (account) {
    // Don't stack links, and don't let a stranger hammer an address.
    const recent = await env.DB.prepare(`SELECT 1 AS x FROM password_resets WHERE account_id = ? AND used = 0 AND expires_at > ?`)
      .bind(account.id, new Date(Date.now() + 23.5 * 3600e3).toISOString())
      .first();
    if (!recent) {
      const token = await issueReset(env, account.id);
      await sendMail(env, mail.reset(email, account.name, appUrl(env, `/reset?token=${token}`)));
    }
  }
  // Same answer either way, so the form cannot be used to find out who has an account.
  return forgotPage(
    mailConfigured(env)
      ? "If that email has an account, a reset link is on its way. Check your inbox and spam folder."
      : "If that email has an account, the program team can send a link. Email sending is not switched on yet, so ask them directly.",
  );
}

// ---------------------------------------------------------------- data export
/** Everything this account holds, as a JSON download. */
export async function exportAccount(req: Request, env: Env): Promise<Response> {
  const user = (await me(req, env))!;
  type Row = Record<string, unknown>;
  const rows = <T = Row>(r: D1Result<T>) => (r.results ?? []) as T[];
  const [account, profile, pairs, threads, courses, personal, org] = await Promise.all([
    env.DB.prepare(`SELECT email, role, org_id, created_at, terms_version, terms_accepted_at FROM accounts WHERE id = ?`).bind(user.accountId).first<Row>(),
    env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(user.userId).first<Row>(),
    env.DB.prepare(
      `SELECT p.id, p.goal, p.active, p.created_at, p.mentor_id, p.mentee_id, m.name AS mentor_name, e.name AS mentee_name
       FROM pairs p JOIN users m ON m.id = p.mentor_id JOIN users e ON e.id = p.mentee_id
       WHERE p.mentor_id = ? OR p.mentee_id = ?`,
    ).bind(user.userId, user.userId).all<Row>(),
    env.DB.prepare(`SELECT id, a_key, b_key, created_at FROM dm_threads WHERE a_key = ? OR b_key = ?`)
      .bind(`u:${user.userId}`, `u:${user.userId}`).all<Row>(),
    env.DB.prepare(`SELECT * FROM courses WHERE account_id = ?`).bind(user.accountId).all<Row>(),
    env.DB.prepare(`SELECT * FROM personal_courses WHERE mentor_id = ? OR mentee_id = ?`).bind(user.userId, user.userId).all<Row>(),
    user.orgId ? env.DB.prepare(`SELECT name, kind, about, website, area, created_at FROM orgs WHERE id = ?`).bind(user.orgId).first<Row>() : Promise.resolve(null),
  ]);
  const pairIds = rows(pairs).map((p) => Number(p.id)).filter(Boolean);
  const inPairs = pairIds.map(() => "?").join(",");
  const [meetings, checkins, milestones] = pairIds.length
    ? await Promise.all([
        env.DB.prepare(`SELECT * FROM meetings WHERE pair_id IN (${inPairs})`).bind(...pairIds).all<Row>(),
        env.DB.prepare(`SELECT * FROM checkins WHERE pair_id IN (${inPairs})`).bind(...pairIds).all<Row>(),
        env.DB.prepare(`SELECT * FROM milestones WHERE pair_id IN (${inPairs})`).bind(...pairIds).all<Row>(),
      ])
    : [null, null, null];
  const threadIds = rows(threads).map((t) => Number(t.id)).filter(Boolean);
  const inThreads = threadIds.map(() => "?").join(",");
  const messages = threadIds.length
    ? await env.DB.prepare(`SELECT * FROM dm_messages WHERE thread_id IN (${inThreads})`).bind(...threadIds).all<Row>()
    : null;
  const data = {
    exported_at: new Date().toISOString(),
    account,
    profile,
    organization: org,
    pairs: rows(pairs).map((p) => ({
      ...p,
      meetings: meetings ? rows(meetings).filter((m) => m.pair_id === p.id) : [],
      checkins: checkins ? rows(checkins).filter((c) => c.pair_id === p.id) : [],
      milestones: milestones ? rows(milestones).filter((m) => m.pair_id === p.id) : [],
    })),
    direct_messages: rows(threads).map((t) => ({
      ...t,
      messages: messages ? rows(messages).filter((m) => m.thread_id === t.id) : [],
    })),
    courses: rows(courses),
    personalized_courses: rows(personal),
    notifications: rows(await env.DB.prepare(`SELECT title, body, href, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY id DESC`).bind(user.userId).all<Row>()),
    notification_settings: (await env.DB.prepare(`SELECT email FROM notify_prefs WHERE user_id = ?`).bind(user.userId).first<Row>()) ?? { email: 1 },
    push_devices: (await env.DB.prepare(`SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?`).bind(user.userId).first<{ n: number }>())?.n ?? 0,
    google_calendar: await env.DB.prepare(`SELECT email, connected_at FROM google_accounts WHERE user_id = ?`).bind(user.userId).first<Row>(),
  };
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="techwomenaz-export.json"`,
      "cache-control": "no-store",
    },
  });
}

// ---------------------------------------------------------------- delete account
export async function deleteOwnAccount(req: Request, env: Env): Promise<Response> {
  const user = await me(req, env);
  if (!user) return new Response(null, { status: 303, headers: { location: "/login" } });
  const f = await req.formData();
  const password = String(f.get("password") ?? "");
  const bad = new Response(null, { status: 303, headers: { location: "/account?baddelete=1" } });
  if (field(f, "confirm", 10) !== "delete") return bad;
  const account = await env.DB.prepare(`SELECT pass_hash, role FROM accounts WHERE id = ?`).bind(user.accountId).first<{ pass_hash: string; role: string }>();
  if (!account || !(await verifyPassword(password, account.pass_hash))) return bad;
  if (account.role === "admin") {
    const admins = await env.DB.prepare(`SELECT COUNT(*) AS n FROM accounts WHERE role = 'admin'`).first<{ n: number }>();
    if ((admins?.n ?? 0) <= 1) return new Response(null, { status: 303, headers: { location: "/account?lastadmin=1" } });
  }
  await gcal.forget(env, user.userId).catch(() => {});
  const who = await db.deleteAccount(env.DB, user.accountId);
  if (who) await sendMail(env, mail.deleted(who.email, who.name));
  return new Response(null, { status: 303, headers: { location: "/login?deleted=1", "set-cookie": sessionCookie("", 0) } });
}

export async function adminApproveAccount(req: Request, env: Env, accountId: number): Promise<Response> {
  const account = await env.DB.prepare(
    `SELECT a.id, a.email, a.org_id, u.name FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.id = ?`,
  )
    .bind(accountId)
    .first<{ id: number; email: string; org_id: number | null; name: string }>();
  const back = (q: string) => new Response(null, { status: 303, headers: { location: `/admin/accounts?${q}` } });
  if (!account) return back("");
  await env.DB.prepare(`UPDATE accounts SET approved = 1 WHERE id = ?`).bind(accountId).run();
  const org = account.org_id ? await env.DB.prepare(`SELECT name FROM orgs WHERE id = ?`).bind(account.org_id).first<{ name: string }>() : null;
  await sendMail(env, mail.employerApproved(account.email, account.name, org?.name ?? "your organization", appUrl(env, "/employer")));
  return back("approved=1");
}

export async function adminDeleteAccount(req: Request, env: Env, accountId: number): Promise<Response> {
  const back = (q: string) => new Response(null, { status: 303, headers: { location: `/admin/accounts?${q}` } });
  const current = await me(req, env);
  if (current && current.accountId === accountId) return back("self=1");
  const account = await env.DB.prepare(`SELECT role FROM accounts WHERE id = ?`).bind(accountId).first<{ role: string }>();
  if (!account) return back("");
  if (account.role === "admin") {
    const admins = await env.DB.prepare(`SELECT COUNT(*) AS n FROM accounts WHERE role = 'admin'`).first<{ n: number }>();
    if ((admins?.n ?? 0) <= 1) return back("last=1");
  }
  const uid = await env.DB.prepare(`SELECT user_id FROM accounts WHERE id = ?`).bind(accountId).first<{ user_id: number }>();
  if (uid) await gcal.forget(env, uid.user_id).catch(() => {});
  const who = await db.deleteAccount(env.DB, accountId);
  if (who) await sendMail(env, mail.deletedByAdmin(who.email, who.name));
  return back("removed=1");
}

/** Small helper for page code: a 403 with a way back. */
export function forbidden(): Response {
  return html(layout("Not allowed", `<div class="card"><h1>You don't have access to that</h1><p>Sign in with the right account, or <a href="/home">go to your dashboard</a>.</p></div>`), 403);
}
