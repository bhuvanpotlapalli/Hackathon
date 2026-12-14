import { describe, expect, it } from "vitest";
import { Browser, PASSWORD, signup, uniqueEmail } from "./helpers";

// Legal pages, consent, data minimization and "no third parties" checks.
describe("privacy and legal compliance", () => {
  it("serves the privacy, terms and cookie pages to signed-out visitors", async () => {
    const b = new Browser();
    for (const [path, heading] of [
      ["/privacy", "Privacy policy"],
      ["/terms", "Terms of use"],
      ["/cookies", "Cookie policy"],
      ["/privacy-policy", "Privacy policy"],
      ["/terms-and-conditions", "Terms of use"],
      ["/cookie-policy", "Cookie policy"],
    ]) {
      const { res, body } = await b.text(path);
      expect(res.status, path).toBe(200);
      expect(body).toContain(`<h1>${heading}</h1>`);
      expect(body).toContain("Arizona");
      // Missing business details are flagged, never invented.
      expect(body).toContain("to be added");
    }
    const terms = await b.text("/terms");
    expect(terms.body).toContain("laws of the State of Arizona");
  });

  it("links the legal pages from the footer of every page", async () => {
    const b = new Browser();
    for (const path of ["/", "/login", "/signup", "/forgot"]) {
      const { body } = await b.text(path);
      for (const href of ["/privacy", "/terms", "/cookies"]) expect(body, `${path} links ${href}`).toContain(`href="${href}"`);
    }
  });

  it("loads nothing from other websites and allows nothing else in the CSP", async () => {
    const b = new Browser();
    for (const path of ["/", "/login", "/signup", "/privacy"]) {
      const { res, body } = await b.text(path);
      expect(body).not.toMatch(/fonts\.googleapis|fonts\.gstatic|googletagmanager|google-analytics|gtag\(|facebook\.net|hotjar|plausible|cloudflareinsights/);
      // No <script src>, <link href>, <img src> or <iframe> pointing at another host.
      expect(body).not.toMatch(/<(script|img|iframe|link)[^>]+(src|href)="(https?:)?\/\//i);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("font-src 'self';");
      expect(csp).not.toContain("https://");
    }
  });

  it("self-hosts the fonts of techwomenaz.org (Fraunces and Jost)", async () => {
    for (const path of ["/fonts/fraunces-latin.woff2", "/fonts/jost-latin.woff2"]) {
      const res = await new Browser().get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type")).toBe("font/woff2");
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("wOF2");
    }
    const page = await (await new Browser().get("/privacy")).text();
    expect(page).toContain('font-family:"Fraunces"');
    expect(page).toContain('font-family:"Jost"');
    expect(page).not.toContain("fonts.googleapis.com");
  });

  it("sets no cookie for visitors who are not signed in", async () => {
    const b = new Browser();
    for (const path of ["/", "/login", "/signup", "/privacy", "/cookies"]) {
      const res = await b.get(path);
      expect(res.headers.get("set-cookie"), path).toBeNull();
    }
  });

  it("only sets the documented session cookie, with safe flags", async () => {
    const { browser } = await signup({ role: "mentee", name: "Cookie Check", courses: "SQL", goal: "Data job" });
    const res = await browser.post("/logout", {});
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^ember_session=;/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(set).toContain(flag);
  });

  it("asks for consent with links to the terms and privacy policy", async () => {
    const { body } = await new Browser().text("/signup");
    expect(body).toMatch(/name="consent"[^>]*required/);
    expect(body).toMatch(/name="adult"[^>]*required/);
    expect(body).toContain('href="/terms"');
    expect(body).toContain('href="/privacy"');
  });

  it("refuses sign-up without consent and records consent when given", async () => {
    const b = new Browser();
    const email = uniqueEmail("noconsent");
    const base = { role: "mentee", name: "No Consent", email, password: PASSWORD, password2: PASSWORD, courses: "SQL", goal: "Data job", adult: 1 };
    const refused = await b.post("/signup", base);
    expect(refused.status).toBe(200);
    expect(await refused.text()).toContain("consent");
    expect(b.cookie).toBe("");

    const ok = await b.post("/signup", { ...base, consent: 1 });
    expect(ok.status).toBe(303);
    const exported = (await (await b.get("/account/export")).json()) as { account: { terms_version: string; terms_accepted_at: string } };
    expect(exported.account.terms_version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Date.parse(exported.account.terms_accepted_at)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("stores only the fields each role needs", async () => {
    // The helper sends school "ASU" and confidence 4 for every role.
    const employer = await signup({ role: "employer", name: "Min Employer", org: `Minimal Org ${Date.now()}` });
    const mentor = await signup({ role: "mentor", name: "Min Mentor", courses: "SQL", goal: "Help with data" });
    const profile = async (b: Browser) =>
      ((await (await b.get("/account/export")).json()) as { profile: { school: string; confidence: number; no_degree: number } }).profile;
    const e = await profile(employer.browser);
    expect(e.school).toBe("");
    expect(e.confidence).toBe(5);
    expect(e.no_degree).toBe(0);
    const m = await profile(mentor.browser);
    expect(m.confidence).toBe(5); // the helper sent 4; mentors are not asked for a confidence rating
    expect(m.no_degree).toBe(0);
  });

  it("gives every page a skip link and a main landmark", async () => {
    const { body } = await new Browser().text("/");
    expect(body).toContain('<a class="skip" href="#main">');
    expect(body).toContain('<main id="main"');
    expect(body).toContain('<html lang="en">');
  });
});
