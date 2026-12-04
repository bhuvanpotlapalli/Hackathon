import { SELF } from "cloudflare:test";

export const BASE = "https://example.com";

/** A tiny browser: keeps the session cookie and never follows redirects. */
export class Browser {
  cookie = "";
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookie) headers.set("cookie", this.cookie);
    const res = await SELF.fetch(`${BASE}${path}`, { ...init, headers, redirect: "manual" });
    const set = res.headers.get("set-cookie");
    if (set) {
      const m = set.match(/ember_session=([^;]*)/);
      if (m) this.cookie = m[1] ? `ember_session=${m[1]}` : "";
    }
    return res;
  }
  get(path: string) {
    return this.fetch(path);
  }
  post(path: string, fields: Record<string, string | number>, headers: Record<string, string> = {}) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) body.append(k, String(v));
    return this.fetch(path, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", ...headers } });
  }
  async text(path: string) {
    const res = await this.get(path);
    return { res, body: await res.text() };
  }
}

let n = 0;
export const uniqueEmail = (tag: string) => `${tag}.${Date.now()}.${n++}@example.org`;
export const PASSWORD = "correct horse battery";

export interface SignupOpts {
  role: "mentee" | "mentor" | "employer";
  name: string;
  career?: string;
  courses?: string;
  goal?: string;
  availability?: string;
  format?: string;
  area?: string;
  capacity?: number;
  org?: string;
}

export async function signup(o: SignupOpts): Promise<{ browser: Browser; userId: number; email: string; location: string }> {
  const browser = new Browser();
  const email = uniqueEmail(o.name.toLowerCase().replace(/\W+/g, ""));
  const res = await browser.post("/signup", {
    role: o.role,
    name: o.name,
    email,
    password: PASSWORD,
    password2: PASSWORD,
    career: o.career ?? "Software",
    headline: `${o.name} headline`,
    school: "ASU",
    availability: o.availability ?? "Weekday evenings",
    format: o.format ?? "Online",
    area: o.area ?? "Phoenix",
    capacity: o.capacity ?? 2,
    confidence: 4,
    courses: o.courses ?? "",
    goal: o.goal ?? "",
    org: o.org ?? "",
    adult: 1,
    consent: 1,
  });
  if (res.status !== 303) throw new Error(`signup failed for ${o.name}: ${res.status} ${await res.text()}`);
  const location = res.headers.get("location") ?? "";
  const me = (await (await browser.get("/api/me")).json()) as { user: { id?: number; userId?: number } | null };
  const userId = Number(location.match(/\/(?:matches|mentor)\/(\d+)/)?.[1] ?? me.user?.userId ?? me.user?.id ?? 0);
  return { browser, userId, email, location };
}
