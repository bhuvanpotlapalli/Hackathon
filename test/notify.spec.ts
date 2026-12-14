import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { signup } from "./helpers";
import { pushConfigured, validEndpoint, vapidHeader } from "../src/push";
import { googleTemplateUrl, wallEnd } from "../src/gcal";
import { summarize } from "../src/notify";

type Member = Awaited<ReturnType<typeof signup>>;
type Feed = { unread: number; items: { id: number; title: string; body: string; href: string; read: boolean }[] };

const feed = async (m: Member, q = ""): Promise<Feed> => (await (await m.browser.get(`/api/notifications${q}`)).json()) as Feed;

describe("notifications, Google Calendar and course creation", () => {
  let mentor: Member, mentee: Member, otherMentor: Member;
  let pairId = 0;

  beforeAll(async () => {
    // The first account on a fresh database becomes the admin; keep that out of the way.
    await signup({ role: "mentee", name: "Ada Admin", courses: "Statistics", goal: "Run the program" });
    mentor = await signup({ role: "mentor", name: "Nia Notify", career: "Cybersecurity", courses: "Network Security, Linux", goal: "Mentor SOC analysts" });
    otherMentor = await signup({ role: "mentor", name: "Oona Other", career: "Cybersecurity", courses: "Network Security", goal: "Help new analysts" });
    mentee = await signup({ role: "mentee", name: "Pia Pupil", career: "Cybersecurity", courses: "Network Security", goal: "SOC analyst" });
    const chosen = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: mentor.userId });
    pairId = Number(chosen.headers.get("location")!.match(/\d+/)![0]);
  });

  it("puts every emailed event in the bell, with a link and no greeting", async () => {
    const f = await feed(mentor);
    const pair = f.items.find((n) => n.title.includes("chose you as their mentor"));
    expect(pair, JSON.stringify(f.items)).toBeTruthy();
    expect(pair!.body).not.toMatch(/^Hi /);
    expect(pair!.href).toBe(`/pair/${pairId}`);
    expect(f.unread).toBeGreaterThan(0);
    // ?after= only returns newer ones (what the pop-ups poll for).
    const max = Math.max(...f.items.map((n) => n.id));
    expect((await feed(mentor, `?after=${max}`)).items).toHaveLength(0);
  });

  it("notifies both people when a meeting is booked, and shows a Google Calendar link", async () => {
    const when = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10) + "T17:30";
    const res = await mentee.browser.post(`/pair/${pairId}/meetings`, { kind: "Virtual", starts_at: when, minutes: 30, link: "https://meet.google.com/abc", topic: "Resume" });
    expect(res.status).toBe(303);
    for (const m of [mentor, mentee]) expect((await feed(m)).items.some((n) => n.title.startsWith("Meeting booked"))).toBe(true);
    const page = await mentee.browser.text(`/pair/${pairId}`);
    expect(page.body).toContain("https://calendar.google.com/calendar/render?action=TEMPLATE");
    expect(page.body).toContain("Connect Google Calendar");
    expect(page.body).not.toContain("Outlook");
    const cal = await mentee.browser.text(`/calendar`);
    expect(cal.body).toContain("calendar.google.com");
    expect(cal.body).not.toContain("Outlook");
  });

  it("marks notifications read when the list is opened", async () => {
    const page = await mentor.browser.text("/notifications");
    expect(page.res.status).toBe(200);
    expect(page.body).toContain("chose you as their mentor");
    expect((await feed(mentor)).unread).toBe(0);
  });

  it("lets a member turn email copies off and send a test", async () => {
    expect((await mentee.browser.post("/notifications/prefs", {})).headers.get("location")).toContain("saved=1");
    const row = await env.DB.prepare(`SELECT email FROM notify_prefs WHERE user_id = ?`).bind(mentee.userId).first<{ email: number }>();
    expect(row?.email).toBe(0);
    expect((await mentee.browser.text("/notifications")).body).not.toMatch(/name="email" value="1" checked/);
    await mentee.browser.post("/notifications/test", {});
    expect((await feed(mentee)).items[0].title).toBe("Test notification");
    await mentee.browser.post("/notifications/prefs", { email: 1 });
  });

  it("keeps notifications private and needs a session", async () => {
    const anon = await (await new (await import("./helpers")).Browser().get("/api/notifications")).status;
    expect(anon).toBe(303);
    const mine = await feed(otherMentor);
    expect(mine.items.some((n) => n.title.includes("Pia"))).toBe(false);
  });

  it("serves the service worker and icon, and refuses push without keys", async () => {
    const sw = await mentee.browser.get("/sw.js");
    expect(sw.headers.get("content-type")).toContain("javascript");
    expect(await sw.text()).toContain("showNotification");
    expect((await mentee.browser.get("/icon.png")).headers.get("content-type")).toBe("image/png");
    expect(pushConfigured(env)).toBe(false);
    const res = await mentee.browser.fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://example.com" },
      body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/x" }),
    });
    expect(res.status).toBe(503);
  });

  it("only accepts real push services as endpoints", () => {
    expect(validEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(validEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(validEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(validEndpoint("https://evil.example.com/abc")).toBe(false);
    expect(validEndpoint("http://fcm.googleapis.com/abc")).toBe(false);
    expect(validEndpoint("https://fcm.googleapis.com:8443/abc")).toBe(false);
  });

  it("signs VAPID tokens a push service can verify", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
    const pub = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const header = await vapidHeader({ DB: env.DB, VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: jwk.d, VAPID_SUBJECT: "mailto:t@example.org" }, "https://fcm.googleapis.com/fcm/send/x");
    const m = header.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!;
    expect(m[4]).toBe(pub);
    const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(dec(m[2])));
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, dec(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });

  it("explains Google Calendar is off until the keys are added", async () => {
    const res = await mentee.browser.get("/google/connect");
    expect(res.headers.get("location")).toBe("/account?google=off#google");
    const page = await mentee.browser.text("/account?google=off");
    expect(page.body).toContain("Google Calendar isn't set up on this site yet");
    expect(page.body).toContain('href="/google/connect"');
    // A forged callback without the state cookie is rejected.
    expect((await mentee.browser.get("/google/callback?code=x&state=y")).headers.get("location")).toContain("google=");
  });

  it("builds Google Calendar times in Arizona wall time", () => {
    expect(wallEnd("2026-12-03T23:45", 30)).toBe("2026-12-04T00:15:00");
    const url = new URL(
      googleTemplateUrl({ pair_id: 4, kind: "In-person", starts_at: "2026-12-03T18:00", minutes: 45, place: "Library", link: "", topic: "Resume", mentor_name: "Ada L", mentee_name: "Bo K" }, "https://x.test"),
    );
    expect(url.searchParams.get("dates")).toBe("20261203T180000/20261203T184500");
    expect(url.searchParams.get("ctz")).toBe("America/Phoenix");
    expect(url.searchParams.get("location")).toBe("Library");
    expect(url.searchParams.get("text")).toContain("Ada + Bo");
  });

  it("summarizes emails into short notifications", () => {
    const s = summarize("Hi Ada,\n\nBo wrote:\n\n\"hello\"\n\nReply here: https://site.test/messages/u:3");
    expect(s.href).toBe("/messages/u:3");
    expect(s.body).toBe('Bo wrote: "hello" Reply here');
  });

  it("lets mentors create a course with their own lessons, and edit or delete only their own", async () => {
    const body = new URLSearchParams({ title: "SOC Analyst Bootcamp", provider: "Right here", career: "Cybersecurity", level: "Beginner", cost: "Free", format: "Self-paced", length: "3 weeks", tags: "siem, log analysis", description: "Learn the SOC basics" });
    for (const [t, b, l] of [["Read your first log", "Open a sample auth log and find failed logins.", "https://example.org/log"], ["Build a SIEM query", "Write a query that flags 5 failed logins.", ""], ["", "ignored because untitled", ""]]) {
      body.append("lesson_title", t);
      body.append("lesson_body", b);
      body.append("lesson_link", l);
    }
    const res = await mentor.browser.fetch("/courses", { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(res.status).toBe(303);
    const loc = res.headers.get("location")!;
    const id = Number(loc.match(/^\/courses\/(\d+)\?created=1$/)![1]);
    const page = await mentee.browser.text(`/courses/${id}`);
    expect(page.body).toContain("Read your first log");
    expect(page.body).toContain("Build a SIEM query");
    expect(page.body).toContain("https://example.org/log");
    expect(page.body).not.toContain("ignored because untitled");
    expect(page.body).not.toContain(`/courses/${id}/edit`);
    // Students on the path hear about it.
    expect((await feed(mentee)).items.some((n) => n.title === "New course: SOC Analyst Bootcamp" && n.href === `/courses/${id}`)).toBe(true);
    // Only the author edits.
    expect((await mentor.browser.text(`/courses/${id}`)).body).toContain(`/courses/${id}/edit`);
    expect((await otherMentor.browser.get(`/courses/${id}/edit`)).status).toBe(403);
    expect((await otherMentor.browser.post(`/courses/${id}`, { title: "Hijacked", tags: "x" })).status).toBe(403);
    expect((await mentee.browser.post(`/courses/${id}/delete`, {})).status).toBe(403);
    const form = await mentor.browser.text(`/courses/${id}/edit`);
    expect(form.body).toContain('value="Read your first log"');
    const saved = await mentor.browser.post(`/courses/${id}`, { title: "SOC Analyst Bootcamp v2", career: "Cybersecurity", tags: "siem", lesson_title: "Only lesson", lesson_body: "Do it", lesson_link: "" });
    expect(saved.headers.get("location")).toBe(`/courses/${id}?saved=1`);
    const after = await mentee.browser.text(`/courses/${id}`);
    expect(after.body).toContain("SOC Analyst Bootcamp v2");
    expect(after.body).toContain("Only lesson");
    expect(after.body).not.toContain("Build a SIEM query");
    expect((await mentor.browser.post(`/courses/${id}/delete`, {})).headers.get("location")).toBe("/courses?deleted=1");
    expect((await mentee.browser.get(`/courses/${id}`)).status).toBe(404);
  });

  it("mentees cannot create courses", async () => {
    expect((await mentee.browser.get("/courses/new")).status).toBe(403);
  });
});
