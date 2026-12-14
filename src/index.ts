import * as auth from "./auth";
import * as courses from "./courses";
import * as employer from "./employer";
import * as inbox from "./inbox";
import * as legal from "./legal";
import { fontResponse } from "./font";
import * as gcal from "./gcal";
import * as notify from "./notify";
import { serviceWorkerResponse } from "./push";
import { LOGO_MARK } from "./logo";
import * as pages from "./pages";
import * as personal from "./personal";
import * as social from "./social";
// TechWomenAZ mentorship (Ember): one Cloudflare Worker, server-rendered, D1-backed.
// Every page except the marketing home, sign in and sign up needs a session.

import { ensureDb } from "./db";
import type { Env } from "./auth";
import type { Me } from "./auth";
import { esc, html, layout } from "./ui";

export type { Env };

const redirect = (to: string) => new Response(null, { status: 303, headers: { location: to } });

async function pairIdsFor(env: Env, userId: number): Promise<Set<number>> {
  const { results } = await env.DB.prepare(`SELECT id FROM pairs WHERE mentor_id = ? OR mentee_id = ?`).bind(userId, userId).all<{ id: number }>();
  return new Set(results.map((r) => r.id));
}

async function pairBelongsTo(env: Env, userId: number, pairId: number): Promise<boolean> {
  const row = await env.DB.prepare(`SELECT id FROM pairs WHERE id = ? AND (mentor_id = ? OR mentee_id = ?)`).bind(pairId, userId, userId).first<{ id: number }>();
  return !!row;
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  if (path === "/health") return Response.json({ ok: true, db: !!env.DB, ai: !!env.AI });
  // Static, public and database-free: the self-hosted font and the legal pages.
  if (method === "GET" || method === "HEAD") {
    if (path.startsWith("/fonts/")) {
      const font = fontResponse(path);
      if (font) return font;
    }
    if (path === "/sw.js") return serviceWorkerResponse();
    if (path === "/icon.png") {
      const bytes = Uint8Array.from(atob(LOGO_MARK.split(",")[1]), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
    }
    if (path === "/privacy" || path === "/privacy-policy") return legal.privacyPage();
    if (path === "/terms" || path === "/terms-and-conditions") return legal.termsPage();
    if (path === "/cookies" || path === "/cookie-policy") return legal.cookiesPage();
  }

  if (!env.DB) {
    return html(layout("Setup needed", `<div class="card"><h1>Database not connected</h1><p>The D1 binding <code>DB</code> is missing from this deployment.</p></div>`), 500);
  }

  try {
    await ensureDb(env.DB);
    if (!auth.sameOrigin(request)) return html(layout("Not allowed", `<div class="card"><h1>Cross-site request blocked</h1><p>Please try again from the site itself.</p></div>`), 403);
    const user = await auth.me(request, env);
    const m = (re: RegExp) => path.match(re);
    let r: RegExpMatchArray | null;

    // ---------------- Public
    if (method === "GET") {
      if (path === "/") return pages.home(env, user);
      if (path === "/login")
        return auth.loginPage(
          url.searchParams.get("next") ?? "",
          "",
          url.searchParams.get("reset")
            ? "Password saved. Sign in with your new password."
            : url.searchParams.get("deleted")
              ? "Your account and its data were deleted. Sorry to see you go."
              : url.searchParams.get("out")
                ? "You're logged out."
                : "",
        );
      if (path === "/signup") return auth.signupPage();
      if (path === "/reset") return auth.resetForm(request, env, url);
      if (path === "/forgot") return auth.forgotPage();
      if (path === "/logout") return auth.logoutPage(user);
    }
    if (method === "POST") {
      if (path === "/login") return auth.loginSubmit(request, env);
      if (path === "/signup") return auth.signupSubmit(request, env);
      if (path === "/reset") return auth.resetSubmit(request, env);
      if (path === "/forgot") return auth.forgotSubmit(request, env);
      if (path === "/logout") return auth.logout(request, env);
    }
    if (path === "/start" || path === "/join") return redirect("/signup");
    if (path === "/api/me") return user ? inbox.apiMe(env, user) : Response.json({ user: null });

    // ---------------- Everything below needs an account
    if (!user) {
      if (method === "GET" && path !== "/" && path !== "/login" && path !== "/signup") {
        return redirect(`/login?next=${encodeURIComponent(path)}`);
      }
      return redirect("/login");
    }
    const admin = user.admin;
    const isSelf = (id: number) => user.userId === id;

    // Employer contacts wait for approval; they can still manage their account and export data.
    if (user.role === "employer" && !user.approved) {
      if (method === "GET" && path === "/pending") return employer.pendingPage(env, user);
      const allowedGet = path === "/account" || path === "/account/export";
      const allowedPost = path === "/account/password" || path === "/account/delete";
      if (!(method === "GET" ? allowedGet : allowedPost)) return redirect("/pending");
    }

    if (method === "GET") {
      if (path === "/home") return user.role === "employer" ? employer.dashboard(env, user, url) : pages.dashboard(env, user);
      if (path === "/account") return auth.accountPage(request, env, url);
      if (path === "/account/export") return auth.exportAccount(request, env);
      // Employer (company contact) pages.
      if (path === "/pending")
        return user.role === "employer" ? (user.approved ? redirect("/employer") : employer.pendingPage(env, user)) : redirect("/home");
      if (path === "/employer") return user.role === "employer" ? employer.dashboard(env, user, url) : auth.forbidden();
      if (path === "/employer/postings/new") {
        if (user.role !== "employer") return auth.forbidden();
        const org = await employer.orgFor(env, user.orgId);
        return org ? employer.postingForm(org) : redirect("/employer");
      }
      if (path === "/employer/org") {
        if (user.role !== "employer") return auth.forbidden();
        const org = await employer.orgFor(env, user.orgId);
        return org ? employer.orgForm(org) : redirect("/employer");
      }
      if (path === "/admin/accounts") return admin ? auth.adminAccounts(request, env, url) : auth.forbidden();
      if (path === "/campfire") return admin ? pages.campfire(env, url) : auth.forbidden();
      if ((r = m(/^\/mentor\/(\d+)$/))) return admin || isSelf(+r[1]) ? pages.mentorWelcome(env, +r[1], user) : auth.forbidden();
      if ((r = m(/^\/matches\/(\d+)$/))) return admin || isSelf(+r[1]) ? pages.matches(env, +r[1], url, user) : auth.forbidden();
      if ((r = m(/^\/pair\/(\d+)$/))) {
        const pairId = +r[1];
        if (!admin && !(await pairBelongsTo(env, user.userId, pairId))) return auth.forbidden();
        return pages.pairPage(env, pairId, url, user);
      }
      if ((r = m(/^\/pair\/(\d+)\/meetings\/(\d+)\.ics$/))) {
        const pairId = +r[1];
        if (!admin && !(await pairBelongsTo(env, user.userId, pairId))) return auth.forbidden();
        return social.meetingIcs(env, pairId, +r[2]);
      }
      if ((r = m(/^\/api\/pair\/(\d+)\/messages$/))) {
        const pairId = +r[1];
        if (!admin && !(await pairBelongsTo(env, user.userId, pairId))) return auth.forbidden();
        return social.apiMessages(request, env, pairId, user);
      }
      if ((r = m(/^\/profile\/(\d+)$/))) return social.profilePage(env, +r[1], url, user);
      if (path === "/orgs") return social.orgsPage(env, url, user);
      if (path === "/orgs/new") return admin ? social.orgForm(url) : auth.forbidden();
      if (path === "/org") return social.orgByName(env, url);
      if ((r = m(/^\/orgs\/(\d+)$/))) return social.orgPage(env, +r[1], url, user);
      if (path === "/courses") return courses.coursesPage(env, url, user);
      if (path === "/courses/new") {
        if (user.role === "employer") {
          const org = await employer.orgFor(env, user.orgId);
          return courses.courseForm(env, url, { name: org?.name ?? user.name, role: "employer" });
        }
        return user.role === "mentor" || admin ? courses.courseForm(env, url, user) : auth.forbidden();
      }
      if (path === "/courses/personal") return personal.personalPage(env, url, user);
      if ((r = m(/^\/courses\/personal\/(\d+)$/))) return personal.personalDetail(env, +r[1], url, user);
      if ((r = m(/^\/courses\/(\d+)$/))) return courses.courseDetail(env, +r[1], url, user);
      if ((r = m(/^\/courses\/(\d+)\/edit$/))) return courses.courseEditForm(env, +r[1], url, user);
      if ((r = m(/^\/api\/opp-courses\/(\d+)$/))) return courses.apiOppCourses(env, +r[1]);
      if (path === "/opportunities") return pages.opportunities(env, url, user);
      if (path === "/opportunities/new") return admin ? pages.oppForm(url) : auth.forbidden();
      if ((r = m(/^\/opportunities\/(\d+)$/))) return pages.oppDetail(env, +r[1], url, user);
      if (path === "/api/why") return pages.apiWhy(env, url, user);
      if (path === "/messages") return inbox.inboxPage(env, user, url);
      if ((r = m(/^\/messages\/u:(\d+)$/))) return inbox.threadPage(env, user, +r[1]);
      if ((r = m(/^\/api\/dm\/(\d+)$/))) return inbox.apiDm(request, env, user, +r[1]);
      if (path === "/calendar") return inbox.calendarPage(env, user, url);
      if (path === "/notifications") return notify.notificationsPage(env, user, url);
      if (path === "/api/notifications") return notify.apiNotifications(env, user, url);
      if (path === "/google/connect") return gcal.connectStart(request, env);
      if (path === "/google/callback") return gcal.connectCallback(request, env, user, url);
    }

    if (method === "POST") {
      if ((r = m(/^\/admin\/accounts\/(\d+)\/reset$/))) return admin ? auth.adminIssueReset(request, env, +r[1]) : auth.forbidden();
      if ((r = m(/^\/admin\/accounts\/(\d+)\/role$/))) return admin ? auth.adminSetRole(request, env, +r[1]) : auth.forbidden();
      if (path === "/account/password") return auth.changePassword(request, env);
      if (path === "/account/delete") return auth.deleteOwnAccount(request, env);
      if ((r = m(/^\/employer\/postings\/(\d+)\/delete$/))) return user.role === "employer" ? employer.postingDelete(env, user, +r[1]) : auth.forbidden();
      if (path === "/employer/postings") return user.role === "employer" ? employer.postingSubmit(request, env, user) : auth.forbidden();
      if (path === "/employer/org") return user.role === "employer" ? employer.orgSubmit(request, env, user) : auth.forbidden();
      if ((r = m(/^\/admin\/accounts\/(\d+)\/delete$/))) return admin ? auth.adminDeleteAccount(request, env, +r[1]) : auth.forbidden();
      if ((r = m(/^\/admin\/accounts\/(\d+)\/approve$/))) return admin ? auth.adminApproveAccount(request, env, +r[1]) : auth.forbidden();
      if (path === "/choose") return pages.choose(request, env, user);
      if ((r = m(/^\/pair\/(\d+)\/log$/))) {
        const pairId = +r[1];
        return admin || (await pairBelongsTo(env, user.userId, pairId)) ? pages.logMeeting(request, env, pairId) : auth.forbidden();
      }
      if ((r = m(/^\/pair\/(\d+)\/end$/))) {
        const pairId = +r[1];
        return admin || (await pairBelongsTo(env, user.userId, pairId)) ? pages.endPair(request, env, pairId, user) : auth.forbidden();
      }
      if ((r = m(/^\/pair\/(\d+)\/milestone\/(\d+)$/))) {
        const pairId = +r[1];
        return admin || (await pairBelongsTo(env, user.userId, pairId)) ? pages.milestone(env, pairId, +r[2]) : auth.forbidden();
      }
      if ((r = m(/^\/pair\/(\d+)\/meetings$/))) {
        const pairId = +r[1];
        return admin || (await pairBelongsTo(env, user.userId, pairId)) ? social.meetingSubmit(request, env, pairId) : auth.forbidden();
      }
      if ((r = m(/^\/pair\/(\d+)\/meetings\/(\d+)\/cancel$/))) {
        const pairId = +r[1];
        return admin || (await pairBelongsTo(env, user.userId, pairId)) ? social.meetingCancel(env, pairId, +r[2]) : auth.forbidden();
      }
      if ((r = m(/^\/api\/pair\/(\d+)\/messages$/))) {
        const pairId = +r[1];
        return admin || (await pairBelongsTo(env, user.userId, pairId)) ? social.apiMessages(request, env, pairId, user) : auth.forbidden();
      }
      if ((r = m(/^\/api\/agenda\/(\d+)$/))) {
        const pairId = +r[1];
        return admin || (await pairBelongsTo(env, user.userId, pairId)) ? pages.apiAgenda(env, pairId) : auth.forbidden();
      }
      if ((r = m(/^\/nudge\/(\d+)$/))) return admin ? pages.nudge(env, +r[1]) : auth.forbidden();
      if (path === "/api/rise") return admin ? pages.apiRise(env) : auth.forbidden();
      if (path === "/opportunities") return admin ? pages.oppSubmit(request, env) : auth.forbidden();
      if (path === "/orgs") return admin ? social.orgSubmit(request, env) : auth.forbidden();
      if ((r = m(/^\/profile\/(\d+)$/))) return admin || isSelf(+r[1]) ? social.profileSubmit(request, env, +r[1]) : auth.forbidden();
      if (path === "/courses") return user.role === "mentor" || user.role === "employer" || admin ? courses.courseSubmit(request, env, user) : auth.forbidden();
      if (path === "/courses/personal") return user.role === "mentor" || admin ? personal.personalSubmit(request, env, user) : auth.forbidden();
      if ((r = m(/^\/courses\/(\d+)$/))) return courses.courseUpdate(request, env, +r[1], user);
      if ((r = m(/^\/courses\/(\d+)\/delete$/))) return courses.courseDelete(env, +r[1], user);
      if (path === "/calendar") return inbox.calendarSchedule(request, env, user);
      if (path === "/notifications/read") return notify.markAllRead(env, user);
      if (path === "/notifications/prefs") return notify.prefsSubmit(request, env, user);
      if (path === "/notifications/test") return notify.testNotification(env, user);
      if (path === "/api/push/subscribe") return notify.pushSubscribe(request, env, user);
      if (path === "/api/push/unsubscribe") return notify.pushUnsubscribe(request, env, user);
      if (path === "/google/disconnect") return gcal.disconnect(env, user);
      if ((r = m(/^\/api\/dm\/(\d+)$/))) return inbox.apiDm(request, env, user, +r[1]);
    }

    return html(layout("Not found", `<div class="card"><h1>Page not found</h1><p><a href="/home">Back to your dashboard</a></p></div>`), 404);
  } catch (err) {
    // Never show internals to members; log a reference they can quote to the program team.
    const ref = crypto.randomUUID().slice(0, 8);
    console.error(`[${ref}]`, err);
    return html(
      layout("Something went wrong", `<div class="card"><h1>Something went wrong</h1><p class="muted">The page could not be loaded. Try again, or tell the program team the reference <code>${ref}</code>.</p><p><a href="/home">Back to your dashboard</a></p></div>`),
      500,
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return auth.secure(await route(request, env));
  },
} satisfies ExportedHandler<Env>;
