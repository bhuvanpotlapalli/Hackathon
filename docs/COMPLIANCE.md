# Compliance review (December 4, 2026)

What was checked, what was found and what changed. The legal texts in `src/legal.ts` are a template
written from what the code does. **They are not legal advice.** Have a lawyer review them before relying on them.

## Business details

Set in `BUSINESS` at the top of `src/legal.ts`. Anything left as `null` shows on the pages as a highlighted
"to be added" placeholder; nothing is invented.

| Detail | Status |
|---|---|
| Name | TechWomenAZ (confirmed) |
| State / country | Arizona, United States (confirmed). Used for governing law in the terms. |
| Legal entity name and type (e.g. "…, an Arizona nonprofit corporation") | **Needed** |
| Mailing address | **Needed** |
| Contact email for privacy and legal requests | **Needed** |
| Phone | Optional |

## Cookies and browser storage

Audited every `Set-Cookie`, `document.cookie`, `localStorage` and `sessionStorage` use in `src/`, and loaded
the live site in a browser (no cookies or storage for a signed-out visitor).

| Item | Kind | Purpose | Necessary? |
|---|---|---|---|
| `ember_session` | Cookie, HttpOnly, Secure, SameSite=Lax, 30 days | Sign-in session | Strictly necessary |
| `theme` | localStorage | Light/dark choice the user made | User preference, stays on device |
| `savedCourses`, `lessons-<id>`, `pc-<id>` | localStorage | Courses/lessons the user saved or ticked | User-requested feature, stays on device |
| `go` | sessionStorage | Page-change animation, removed on next page | Functional, stays on device |

**Cookie consent banner: not needed.** Everything is strictly necessary for a service the user asked for, or a
preference the user set that never leaves their device. That storage is exempt from consent under the EU/UK
ePrivacy rules, and US law (including Arizona, which has no comprehensive consumer privacy law) does not require
a banner for it. No banner was added. If analytics or any other optional cookie is ever added, a consent
prompt must be added first and `/cookies` updated.

## Third-party embeds, tracking and analytics

- **Analytics / tracking:** none. No analytics, tag managers, pixels, beacons, social plugins or fingerprinting in the code; the live page has no Cloudflare Web Analytics beacon.
- **Embeds:** no iframes, videos, maps or remote images. Course and posting links are plain links that open only when clicked.
- **Google Fonts (fixed):** every page loaded Space Grotesk from `fonts.googleapis.com` / `fonts.gstatic.com`, which sends each visitor's IP address to Google before any interaction (a German court found this unlawful under GDPR in 2022). The font is now served from the Worker itself (`/fonts/space-grotesk-latin.woff2`) and the CSP no longer allows any outside host. A test fails if any page references another host.
- **Server-side processors (disclosed in the privacy policy):** Cloudflare (hosting, D1 database, Workers AI, request logs) and Resend (email). Workers AI receives profile text (first names, career path, courses, goals, no-degree flag) to write suggestions.

## Forms and consent

- Sign-up now has a required checkbox agreeing to the Terms and acknowledging the Privacy policy, both linked, plus the existing 18+ confirmation. Employers confirm they are authorized to act for their organization.
- The account stores which version of the terms was accepted and when (`accounts.terms_version`, `accounts.terms_accepted_at`), and both appear in the member's data export. Bump `TERMS_VERSION` in `src/legal.ts` when the texts change materially.
- Other forms (profile, messages, meetings, postings) are used while signed in under those terms; they collect no new categories of data.

## Data minimization

| Field | Before | After |
|---|---|---|
| School, availability, meeting format, career path, courses, goal | Shown to employers too | Hidden for employers; school is not stored for employers |
| Confidence (1–10) | Asked of everyone | Mentees only, marked optional; used only in anonymous aggregate reports |
| "No tech degree" | Asked of everyone | Mentees only, marked optional |
| Headline, school | Not marked | Marked optional |

The server enforces the same rules (it ignores those fields for roles that are not asked for them), so a crafted
form post cannot store them. Not collected anywhere: date of birth, gender, phone, address, government IDs,
payment data, precise location.

## Accessibility (WCAG 2.2 AA)

Ran axe-core (WCAG 2.0/2.1/2.2 A and AA rules) with Playwright on 34 pages × light and dark themes, signed out and
as mentee, mentor, admin and employer, including a pair page and a direct-message thread.

- **Before:** 48 of 58 audited page/theme combinations failed colour contrast (white on the brand orange is 2.83:1; orange links on white/sand 2.6–2.8:1), one unlabeled input on `/courses/new`, and focusable links inside an `aria-hidden` block on the home page.
- **Fixed:** text, links and button fills use `--ember-ink` (#B93D0D, 5.6:1 on white, 5.2:1 on sand) while the bright orange stays for flames and decoration; dark-mode muted text and the delete button fixed; label added; home-page topic links exposed to assistive tech; skip-to-content link; visible focus ring on every control; legal tables have captions and header scopes.
- **After:** 0 axe violations on all 68 audited page/theme combinations.

Automated tools catch roughly a third of WCAG issues. A manual pass with a screen reader (VoiceOver or NVDA) and
keyboard only is still recommended.

## Images, fonts and copyright

| Asset | Source | Status |
|---|---|---|
| TechWomenAZ logo (`src/logo.ts`, PNG) | Provided by TechWomenAZ (per the code comment) | **Confirm** TechWomenAZ owns it or has permission to use it on this site |
| Hero landscape, charts, flames, icons | Inline SVG/CSS written for this project | No third-party rights |
| Emoji | Rendered by the visitor's own system font | No assets shipped |
| Fraunces font | The Fraunces Project Authors, SIL Open Font License 1.1 | Allowed for self-hosting; licence included in `licenses/Fraunces-OFL.txt` |
| Jost font | The Jost Project Authors, SIL Open Font License 1.1 | Allowed for self-hosting; licence included in `licenses/Jost-OFL.txt` |

No stock photos or other third-party images are used.

## Still to do (owner)

1. Send the legal entity name, mailing address and contact email; fill in `BUSINESS` in `src/legal.ts` and redeploy.
2. Confirm the right to use the TechWomenAZ logo.
3. Have the privacy policy and terms reviewed by a lawyer, especially liability limits and dispute terms.
4. Keep the privacy policy accurate if new data, providers or cookies are added.
