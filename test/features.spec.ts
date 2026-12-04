import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { Browser, PASSWORD, signup } from "./helpers";

type Member = Awaited<ReturnType<typeof signup>>;

describe("the rest of the app", () => {
  let admin: Member, mentor: Member, mentee: Member, other: Member;
  let pairId = 0;

  beforeAll(async () => {
    admin = await signup({ role: "mentee", name: "Ada Admin", courses: "Statistics", goal: "Run the program" });
    mentor = await signup({ role: "mentor", name: "Grace Hopper", career: "Software", courses: "JavaScript, Databases", goal: "Web careers" });
    mentee = await signup({ role: "mentee", name: "Maya Lin", career: "Software", courses: "JavaScript, HTML and CSS", goal: "Frontend internship" });
    other = await signup({ role: "mentee", name: "Olu Other", career: "Software", courses: "JavaScript", goal: "Backend job" });
    const chosen = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: mentor.userId });
    pairId = Number(chosen.headers.get("location")!.match(/\d+/)![0]);
  });

  it("saves a profile and uses it for matching", async () => {
    const res = await mentee.browser.post(`/profile/${mentee.userId}`, {
      name: "Maya Lin",
      pronouns: "she/her",
      headline: "ASU sophomore",
      career: "Software",
      bio: "Learning React",
      courses: "JavaScript, React",
      goal: "Frontend internship",
      availability: "Weekends",
      format: "Online",
      area: "Phoenix",
      confidence: 6,
      interests: "Hiking",
    });
    expect(res.headers.get("location")).toBe(`/profile/${mentee.userId}?saved=1`);
    const page = await mentee.browser.text(`/profile/${mentee.userId}?saved=1`);
    expect(page.body).toContain("Learning React");
    // Someone else cannot edit it.
    expect((await other.browser.post(`/profile/${mentee.userId}`, { name: "Hacked" })).status).toBe(403);
  });

  it("books, exports and cancels a meeting, and blocks unsafe video links", async () => {
    const book = await mentee.browser.post(`/pair/${pairId}/meetings`, {
      kind: "Virtual",
      starts_at: "2027-01-15T18:00",
      minutes: 30,
      link: "javascript:alert(1)",
      topic: "Portfolio review",
    });
    expect(book.headers.get("location")).toBe(`/pair/${pairId}?scheduled=1#meetings`);
    const page = await mentor.browser.text(`/pair/${pairId}`);
    expect(page.body).toContain("Portfolio review");
    expect(page.body).not.toContain("javascript:alert");
    const row = await env.DB.prepare(`SELECT id, link FROM meetings WHERE pair_id = ?`).bind(pairId).first<{ id: number; link: string }>();
    expect(row!.link).toBe("");

    const ics = await mentor.browser.get(`/pair/${pairId}/meetings/${row!.id}.ics`);
    expect(ics.status).toBe(200);
    expect(await ics.text()).toContain("BEGIN:VCALENDAR");
    expect((await other.browser.get(`/pair/${pairId}/meetings/${row!.id}.ics`)).status).toBe(403);

    // Booking from the calendar page works too.
    const cal = await mentor.browser.post("/calendar", { pair: pairId, starts_at: "2027-01-20T17:30", minutes: 20, kind: "Virtual", link: "https://meet.example.com/x" });
    expect(cal.headers.get("location")).toBe("/calendar?month=2027-01&scheduled=1#schedule");
    expect((await mentor.browser.text("/calendar?month=2027-01")).body).toContain("meet.example.com/x");
    // ...but not for a pair you're not in.
    expect((await other.browser.post("/calendar", { pair: pairId, starts_at: "2027-01-21T17:30" })).headers.get("location")).toBe("/calendar?bad=1");

    const cancel = await mentee.browser.post(`/pair/${pairId}/meetings/${row!.id}/cancel`, {});
    expect(cancel.headers.get("location")).toBe(`/pair/${pairId}?cancelled=1#meetings`);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM meetings WHERE id = ?`).bind(row!.id).first<{ n: number }>())!.n).toBe(0);
  });

  it("ticks milestones", async () => {
    const ms = await env.DB.prepare(`SELECT id, done FROM milestones WHERE pair_id = ? ORDER BY position LIMIT 1`).bind(pairId).first<{ id: number; done: number }>();
    expect(ms).toBeTruthy();
    await mentee.browser.post(`/pair/${pairId}/milestone/${ms!.id}`, {});
    const after = await env.DB.prepare(`SELECT done FROM milestones WHERE id = ?`).bind(ms!.id).first<{ done: number }>();
    expect(after!.done).toBe(1 - ms!.done);
    expect((await other.browser.post(`/pair/${pairId}/milestone/${ms!.id}`, {})).status).toBe(403);
  });

  it("sends direct messages privately", async () => {
    const thread = await mentee.browser.text(`/messages/u:${other.userId}`);
    expect(thread.res.status).toBe(200);
    const threadId = Number(thread.body.match(/\/api\/dm\/(\d+)/)![1]);
    const sent = await mentee.browser.fetch(`/api/dm/${threadId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "Hello Olu" }) });
    expect(sent.status).toBe(200);
    const read = (await (await other.browser.get(`/api/dm/${threadId}`)).json()) as { messages: { body: string }[] };
    expect(read.messages.map((m) => m.body)).toContain("Hello Olu");
    expect((await other.browser.text("/messages")).body).toContain("Maya");
    // A third person cannot read it.
    expect((await mentor.browser.get(`/api/dm/${threadId}`)).status).toBe(403);
  });

  it("lets the admin post an opportunity and shows each student only their own fit", async () => {
    const post = await admin.browser.post("/opportunities", {
      kind: "Internship",
      title: "Frontend Intern",
      org: "Desert Labs",
      career: "Software",
      courses: "JavaScript, React",
      area: "Phoenix",
      format: "Online",
      description: "Build UI",
      link: "https://example.com/apply",
      deadline: "2027-03-01",
    });
    expect(post.status).toBe(303);
    const id = Number(post.headers.get("location")!.match(/\/opportunities\/(\d+)/)![1]);
    expect((await mentee.browser.post("/opportunities", { title: "x" })).status).toBe(403);

    const staffView = await admin.browser.text(`/opportunities/${id}`);
    expect(staffView.body).toContain("Best-fit students");
    expect(staffView.body).toContain("Maya Lin");

    const studentView = await other.browser.text(`/opportunities/${id}`);
    expect(studentView.body).toContain("Your fit");
    expect(studentView.body).not.toContain("Maya Lin");
    const list = await other.browser.text("/opportunities");
    expect(list.body).not.toContain("Maya Lin");
    expect(list.body).not.toContain('href="/opportunities/new"');
  });

  it("only lets a mentee ask ember about their own matches", async () => {
    expect((await other.browser.get(`/api/why?mentee=${mentee.userId}&mentor=${mentor.userId}`)).status).toBe(403);
    const own = await other.browser.get(`/api/why?mentee=${other.userId}&mentor=${mentor.userId}`);
    expect(own.status).toBe(200);
    expect(((await own.json()) as { text: string }).text.length).toBeGreaterThan(0);
  });

  it("lets a mentor share a course, which students can open", async () => {
    const add = await mentor.browser.post("/courses", {
      title: "JavaScript From Zero",
      provider: "Grace",
      career: "Software",
      level: "Beginner",
      cost: "Free",
      format: "Self-paced",
      length: "4 weeks",
      link: "https://example.com/js",
      description: "Variables, functions, the DOM.",
      tags: "javascript, web",
      lessons: "Variables\nFunctions\nThe DOM",
    });
    expect(add.status).toBe(303);
    expect((await mentee.browser.text("/courses")).body).toContain("JavaScript From Zero");
    expect((await mentee.browser.post("/courses", { title: "Nope" })).status).toBe(403);
  });

  it("runs the employer approval flow", async () => {
    const emp = await signup({ role: "employer", name: "Erin Employer", org: `Saguaro Health ${Date.now()}` });
    expect(emp.location).toBe("/pending");
    expect((await emp.browser.get("/employer")).headers.get("location")).toBe("/pending");
    const acct = await env.DB.prepare(`SELECT id FROM accounts WHERE email = ?`).bind(emp.email).first<{ id: number }>();
    expect((await mentee.browser.post(`/admin/accounts/${acct!.id}/approve`, {})).status).toBe(403);
    await admin.browser.post(`/admin/accounts/${acct!.id}/approve`, {});
    expect((await emp.browser.get("/employer")).status).toBe(200);
    const posting = await emp.browser.post("/employer/postings", {
      kind: "Job",
      title: "Junior Developer",
      career: "Software",
      courses: "JavaScript",
      area: "Phoenix",
      format: "Online",
      description: "Help build our patient portal",
      link: "https://example.com/jobs",
      deadline: "",
    });
    expect(posting.status).toBe(303);
    const opp = await env.DB.prepare(`SELECT id FROM opportunities WHERE title = 'Junior Developer'`).first<{ id: number }>();
    const view = await emp.browser.text(`/opportunities/${opp!.id}`);
    expect(view.body).toContain("Best-fit students");
  });

  it("changes a password and keeps the session", async () => {
    const m = await signup({ role: "mentee", name: "Pat Password", courses: "Statistics", goal: "Data job" });
    const bad = await m.browser.post("/account/password", { current: "wrong password!", next: "another long pass", next2: "another long pass" });
    expect(bad.headers.get("location")).toBe("/account?badsaved=1");
    const ok = await m.browser.post("/account/password", { current: PASSWORD, next: "another long pass", next2: "another long pass" });
    expect(ok.headers.get("location")).toBe("/account?saved=1");
    expect((await m.browser.get("/home")).status).toBe(200);
    expect((await new Browser().post("/login", { email: m.email, password: "another long pass" })).headers.get("location")).toBe("/home");
  });

  it("exports and deletes an account with all of its data", async () => {
    const m = await signup({ role: "mentee", name: "Del Delete", career: "Software", courses: "JavaScript", goal: "Web dev" });
    const exp = await m.browser.get("/account/export");
    expect(exp.status).toBe(200);
    expect(await exp.text()).toContain("Del Delete");

    // A conversation with someone else should disappear entirely, both sides.
    const thread = await other.browser.text(`/messages/u:${m.userId}`);
    const threadId = Number(thread.body.match(/\/api\/dm\/(\d+)/)![1]);
    await other.browser.fetch(`/api/dm/${threadId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "hi Del" }) });

    expect((await m.browser.post("/account/delete", { password: PASSWORD, confirm: "nope" })).headers.get("location")).toBe("/account?baddelete=1");
    const del = await m.browser.post("/account/delete", { password: PASSWORD, confirm: "delete" });
    expect(del.status).toBe(303);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE id = ?`).bind(m.userId).first<{ n: number }>())!.n).toBe(0);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM dm_messages WHERE thread_id = ?`).bind(threadId).first<{ n: number }>())!.n).toBe(0);
    expect((await new Browser().post("/login", { email: m.email, password: PASSWORD })).status).toBe(200); // login page with an error
  });

  it("lets the admin nudge a pair and see the campfire", async () => {
    const nudge = await admin.browser.post(`/nudge/${pairId}`, {});
    expect(nudge.status).toBeLessThan(500);
    const camp = await admin.browser.text("/campfire");
    expect(camp.body).toContain("Maya");
    expect((await mentee.browser.text(`/pair/${pairId}`)).body).toContain("From the program team");
  });
});
