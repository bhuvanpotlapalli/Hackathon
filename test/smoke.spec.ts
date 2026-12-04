import { beforeAll, describe, expect, it } from "vitest";
import { Browser, PASSWORD, signup } from "./helpers";

// Every page, as every kind of member: nothing should ever return a 500.
describe("every page loads for every role", () => {
  let admin: Awaited<ReturnType<typeof signup>>;
  let mentor: Awaited<ReturnType<typeof signup>>;
  let mentee: Awaited<ReturnType<typeof signup>>;
  let employer: Awaited<ReturnType<typeof signup>>;
  let pairId = 0;

  beforeAll(async () => {
    admin = await signup({ role: "mentee", name: "Ada Admin", courses: "Statistics", goal: "Run the program" });
    mentor = await signup({ role: "mentor", name: "Grace Hopper", courses: "JavaScript, Databases", goal: "Web careers" });
    mentee = await signup({ role: "mentee", name: "Maya Lin", courses: "JavaScript", goal: "Frontend internship" });
    employer = await signup({ role: "employer", name: "Erin Employer", org: `Saguaro Health ${Date.now()}` });
    const chosen = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: mentor.userId });
    pairId = Number(chosen.headers.get("location")!.match(/\d+/)![0]);
  });

  const pages = () => [
    "/",
    "/home",
    "/account",
    "/account/export",
    "/messages",
    `/messages/u:${mentor.userId}`,
    `/messages/u:${mentee.userId}`,
    "/calendar",
    "/calendar?month=2026-02",
    "/courses",
    "/courses/new",
    "/courses/personal",
    "/opportunities",
    "/opportunities/new",
    "/orgs",
    "/orgs/new",
    `/profile/${mentor.userId}`,
    `/profile/${mentee.userId}`,
    `/profile/${mentee.userId}?edit=1`,
    `/pair/${pairId}`,
    `/matches/${mentee.userId}`,
    `/mentor/${mentor.userId}`,
    "/campfire",
    "/admin/accounts",
    "/employer",
    "/employer/org",
    "/employer/postings/new",
    "/pending",
    "/logout",
    "/login",
    "/signup",
    "/forgot",
    "/health",
    "/api/me",
    "/does-not-exist",
  ];

  for (const who of ["admin", "mentor", "mentee", "employer", "visitor"] as const) {
    it(`no server errors as ${who}`, async () => {
      const b: Browser = who === "visitor" ? new Browser() : { admin, mentor, mentee, employer }[who].browser;
      const failures: string[] = [];
      for (const p of pages()) {
        const res = await b.get(p);
        if (res.status >= 500) failures.push(`${p} -> ${res.status}`);
        await res.arrayBuffer();
      }
      expect(failures).toEqual([]);
    });
  }

  it("visitors are sent to sign in", async () => {
    const v = new Browser();
    const res = await v.get("/home");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/login?next=%2Fhome");
  });

  it("members only reach their own pages", async () => {
    expect((await mentee.browser.get("/campfire")).status).toBe(403);
    expect((await mentee.browser.get("/admin/accounts")).status).toBe(403);
    expect((await mentee.browser.get(`/mentor/${mentor.userId}`)).status).toBe(403);
    expect((await mentor.browser.get(`/matches/${mentee.userId}`)).status).toBe(403);
    expect((await admin.browser.get("/campfire")).status).toBe(200);
    // An unapproved employer only sees the waiting page.
    expect((await employer.browser.get("/home")).headers.get("location")).toBe("/pending");
  });
});

describe("log out", () => {
  it("shows a log out button to signed-in members and ends the session", async () => {
    const m = await signup({ role: "mentee", name: "Lou Logout", courses: "Statistics", goal: "Data job" });
    const home = await m.browser.text("/home");
    expect(home.body).toContain('id="logoutForm"');
    expect(home.body).toMatch(/<form method="post" action="\/logout"[^>]*>\s*<button class="btn small ghost" type="submit">Log out<\/button>/);

    const page = await m.browser.text("/logout");
    expect(page.body).toContain("signed in as");

    const out = await m.browser.post("/logout", {});
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe("/login?out=1");
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await m.browser.text("/login?out=1")).body).toContain("logged out.");

    // The old session no longer works even if the cookie is replayed.
    const replay = new Browser();
    replay.cookie = m.browser.cookie || "ember_session=stale";
    expect((await replay.get("/home")).status).toBe(303);
    const me = (await (await m.browser.get("/api/me")).json()) as { user: unknown };
    expect(me.user).toBeNull();

    // Signing back in works.
    const back = await new Browser().post("/login", { email: m.email, password: PASSWORD });
    expect(back.status).toBe(303);
    expect(back.headers.get("location")).toBe("/home");
  });

  it("rejects a cross-site logout post", async () => {
    const m = await signup({ role: "mentee", name: "Cy Cross", courses: "Statistics", goal: "Data job" });
    const res = await m.browser.post("/logout", {}, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect((await m.browser.get("/home")).status).toBe(200);
  });
});
