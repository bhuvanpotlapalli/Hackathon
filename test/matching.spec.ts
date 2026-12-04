import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { signup, type Browser } from "./helpers";

// End-to-end mentor–mentee matching through the real Worker: sign up, see matches,
// choose a mentor, both sides see the pair, meet, chat, and end the pair.
describe("mentor–mentee matching end to end", () => {
  let admin: Browser;
  beforeAll(async () => {
    // The first account on a fresh database becomes the program admin.
    ({ browser: admin } = await signup({ role: "mentee", name: "Ada Admin", courses: "Statistics", goal: "Run the program" }));
  });

  it("ranks the best-fit mentor first, chooses them, and shows the pair to both people", async () => {
    const strong = await signup({
      role: "mentor",
      name: "Grace Strong",
      career: "Data/AI",
      courses: "SQL Databases, Python for Data Science, Statistics",
      goal: "Help people land data analyst internships",
      capacity: 2,
    });
    const weak = await signup({ role: "mentor", name: "Wanda Weak", career: "Cybersecurity", courses: "Ethical Hacking", goal: "Security careers", format: "In-person", availability: "Weekends", capacity: 1 });
    expect(strong.location).toBe(`/mentor/${strong.userId}`);

    const mentee = await signup({
      role: "mentee",
      name: "Maya Mentee",
      career: "Data/AI",
      courses: "Intro to Python, SQL Databases, Statistics",
      goal: "Land a data analyst internship by May",
    });
    expect(mentee.location).toBe(`/matches/${mentee.userId}?new=1`);

    const { res, body } = await mentee.browser.text(`/matches/${mentee.userId}?new=1`);
    expect(res.status).toBe(200);
    expect(body).toContain("Grace Strong");
    // Grace shares the path and three courses, so she is ranked first.
    expect(body.indexOf("Grace Strong")).toBeLessThan(body.indexOf("Wanda Weak") === -1 ? Infinity : body.indexOf("Wanda Weak"));
    expect(body).toMatch(/Best match[\s\S]*Grace Strong/);
    expect(body).toContain("Knows your coursework");

    // Choose Grace.
    const chosen = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: strong.userId });
    expect(chosen.status).toBe(303);
    const pairUrl = chosen.headers.get("location")!;
    expect(pairUrl).toMatch(/^\/pair\/\d+\?new=1$/);
    const pairId = Number(pairUrl.match(/\d+/)![0]);

    const pairPage = await mentee.browser.text(pairUrl);
    expect(pairPage.res.status).toBe(200);
    expect(pairPage.body).toContain("It's a match");
    expect(pairPage.body).toContain("Milestones");

    // Choosing the same mentor again opens the existing pair instead of making a duplicate.
    const again = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: strong.userId });
    expect(again.headers.get("location")).toBe(`/pair/${pairId}`);

    // The mentor sees the mentee on her dashboard and her mentee page.
    const mentorDash = await strong.browser.text("/home");
    expect(mentorDash.body).toContain(`/pair/${pairId}`);
    const mentorPage = await strong.browser.text(`/mentor/${strong.userId}`);
    expect(mentorPage.body).toContain("Maya Mentee");
    expect(mentorPage.body).toContain(`/pair/${pairId}`);
    expect(mentorPage.body).toContain("room for 1 more mentee");
    expect((await strong.browser.get(`/pair/${pairId}`)).status).toBe(200);

    // Grace is no longer offered to Maya as a new match.
    const after = await mentee.browser.text(`/matches/${mentee.userId}`);
    expect(after.body).toContain("Your current mentor");
    expect(after.body).not.toContain(`name="mentor" value="${strong.userId}"`);

    // Someone outside the pair cannot open it.
    expect((await weak.browser.get(`/pair/${pairId}`)).status).toBe(403);
    // The admin can.
    expect((await admin.get(`/pair/${pairId}`)).status).toBe(200);

    // Logging a meeting grows the flame.
    const log = await mentee.browser.post(`/pair/${pairId}/log`, { rating: "🔥", takeaway: "Need a SQL project", next_step: "Pick a dataset", confidence: 7, from: 100 });
    expect(log.status).toBe(303);
    const logged = await mentee.browser.text(log.headers.get("location")!);
    expect(logged.body).toContain("Need a SQL project");
    expect(logged.body).toContain("<b>7/10</b>");

    // Pair chat works both ways.
    const sent = await mentee.browser.fetch(`/api/pair/${pairId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: "Hi Grace!" }),
    });
    expect(sent.status).toBe(200);
    const read = (await (await strong.browser.get(`/api/pair/${pairId}/messages`)).json()) as { messages: { body: string }[] };
    expect(read.messages.map((m) => m.body)).toContain("Hi Grace!");
  });

  it("respects mentor capacity and hides full mentors from matches", async () => {
    const solo = await signup({ role: "mentor", name: "Sol Solo", career: "UX/Design", courses: "Intro to UX Design, Figma Prototyping", goal: "UX portfolios", capacity: 1 });
    const first = await signup({ role: "mentee", name: "Fay First", career: "UX/Design", courses: "Intro to UX Design", goal: "UX internship" });
    const second = await signup({ role: "mentee", name: "Sam Second", career: "UX/Design", courses: "Figma Prototyping", goal: "UX portfolio" });

    expect((await second.browser.text(`/matches/${second.userId}`)).body).toContain("Sol Solo");
    const ok = await first.browser.post("/choose", { mentee: first.userId, mentor: solo.userId });
    expect(ok.headers.get("location")).toMatch(/^\/pair\/\d+\?new=1$/);

    // Sol is now full: not offered to Sam, and a forced submit bounces with a notice.
    expect((await second.browser.text(`/matches/${second.userId}`)).body).not.toContain(`name="mentor" value="${solo.userId}"`);
    const full = await second.browser.post("/choose", { mentee: second.userId, mentor: solo.userId });
    expect(full.headers.get("location")).toBe(`/matches/${second.userId}?full=1`);
    expect((await second.browser.text(full.headers.get("location")!)).body).toContain("filled their last spot");

    // Sol's page says the spots are taken.
    expect((await solo.browser.text(`/mentor/${solo.userId}`)).body).toContain("mentee spots are taken");
  });

  it("ending a pair frees the mentor's spot and lets the mentee match again", async () => {
    const mentor = await signup({ role: "mentor", name: "Eve Ender", career: "Product", courses: "Product Management", goal: "PM careers", capacity: 1 });
    const mentee = await signup({ role: "mentee", name: "Ivy Ink", career: "Product", courses: "Product Management", goal: "PM internship" });
    const other = await signup({ role: "mentee", name: "Oli Other", career: "Product", courses: "Product Management", goal: "PM role" });

    const chosen = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: mentor.userId });
    const pairId = Number(chosen.headers.get("location")!.match(/\d+/)![0]);
    expect((await other.browser.text(`/matches/${other.userId}`)).body).not.toContain(`name="mentor" value="${mentor.userId}"`);

    // Without the confirmation field nothing happens.
    await mentee.browser.post(`/pair/${pairId}/end`, {});
    expect((await mentor.browser.text("/home")).body).toContain(`/pair/${pairId}`);

    const end = await mentee.browser.post(`/pair/${pairId}/end`, { confirm: "end" });
    expect(end.headers.get("location")).toBe(`/matches/${mentee.userId}`);
    expect((await mentor.browser.text("/home")).body).not.toContain(`/pair/${pairId}`);
    const ended = await mentor.browser.text(`/pair/${pairId}`);
    expect(ended.body).toContain("This mentorship has ended");
    expect(ended.body).not.toContain(`action="/pair/${pairId}/log"`);
    // Logging on an ended pair is ignored.
    await mentor.browser.post(`/pair/${pairId}/log`, { rating: "🔥", takeaway: "zzLateTakeaway", next_step: "x", confidence: 5, from: 0 });
    expect((await mentor.browser.text(`/pair/${pairId}`)).body).not.toContain("zzLateTakeaway");

    // The spot is open again, and the original mentee can choose the mentor again.
    expect((await other.browser.text(`/matches/${other.userId}`)).body).toContain(`name="mentor" value="${mentor.userId}"`);
    const rematch = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: mentor.userId });
    expect(rematch.headers.get("location")).toMatch(/^\/pair\/\d+\?new=1$/);
    expect(rematch.headers.get("location")).not.toBe(`/pair/${pairId}?new=1`);
  });

  it("blocks choosing on someone else's behalf, choosing employers, and mentors using the mentee flow", async () => {
    const mentor = await signup({ role: "mentor", name: "Mo Mentor", courses: "JavaScript", goal: "Web dev" });
    const mentee = await signup({ role: "mentee", name: "Nia Mentee", courses: "JavaScript", goal: "Web dev job" });
    const victim = await signup({ role: "mentee", name: "Vic Victim", courses: "JavaScript", goal: "Web dev job" });
    const employer = await signup({ role: "employer", name: "Emp Loyer", org: `Acme ${Date.now()}` });

    // Nia cannot pick a mentor for Vic.
    const forged = await mentee.browser.post("/choose", { mentee: victim.userId, mentor: mentor.userId });
    expect(forged.headers.get("location")).toBe("/home");
    expect((await mentor.browser.text("/home")).body).not.toContain("Vic");

    // Nia cannot see Vic's matches.
    expect((await mentee.browser.get(`/matches/${victim.userId}`)).status).toBe(403);

    // Employer contacts are never matchable mentors, even through a hand-made form post.
    const meEmp = (await (await employer.browser.get("/api/me")).json()) as { user: { id: number } };
    expect((await mentee.browser.text(`/matches/${mentee.userId}`)).body).not.toContain("Emp Loyer");
    const emp = await mentee.browser.post("/choose", { mentee: mentee.userId, mentor: meEmp.user.id });
    expect(emp.status).toBe(404);

    // A mentor's matches page is not a mentee page.
    expect((await mentor.browser.get(`/matches/${mentor.userId}`)).status).toBe(404);
  });

  it("stores pairs in the database", async () => {
    const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM pairs`).first<{ n: number }>();
    expect(row!.n).toBeGreaterThan(0);
  });
});
