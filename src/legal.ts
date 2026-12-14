// Privacy policy, terms of use and cookie policy.
//
// Every business detail lives in BUSINESS below. A value left as null is shown on the pages as a
// highlighted "to be added" placeholder, so nothing is ever invented. Fill them in and redeploy.
//
// These texts are a starting template written from what this code actually does (see
// docs/COMPLIANCE.md). They are not legal advice: have them reviewed before relying on them.
import { esc, html, layout } from "./ui";

export const BUSINESS: {
  /** Name the program is known by. */
  name: string;
  /** Full legal name and type of entity, e.g. "TechWomenAZ, an Arizona nonprofit corporation". */
  legalEntity: string | null;
  state: string;
  country: string;
  /** Mailing address for legal and privacy notices. */
  address: string | null;
  /** Email address for privacy requests and questions about these terms. */
  email: string | null;
  /** Phone number (optional). */
  phone: string | null;
} = {
  name: "TechWomenAZ",
  legalEntity: null,
  state: "Arizona",
  country: "United States",
  address: null,
  email: null,
  phone: null,
};

/** Bump when the privacy policy or terms change in a way members should agree to again. */
export const TERMS_VERSION = "2026-12-04";
/** Date the current texts took effect, shown at the top of each page. */
export const EFFECTIVE = "December 4, 2026";

const todo = (what: string) => `<mark class="todo">[to be added: ${esc(what)}]</mark>`;
const val = (v: string | null, what: string) => (v ? esc(v) : todo(what));

const entity = () => (BUSINESS.legalEntity ? esc(BUSINESS.legalEntity) : `${esc(BUSINESS.name)} ${todo("legal entity name and type")}`);
const contactEmail = () => (BUSINESS.email ? `<a href="mailto:${esc(BUSINESS.email)}">${esc(BUSINESS.email)}</a>` : todo("contact email"));

function contactBlock(): string {
  return `<address class="legal-contact">${entity()}<br>
${val(BUSINESS.address, "mailing address")}<br>
${esc(BUSINESS.state)}, ${esc(BUSINESS.country)}<br>
Email: ${contactEmail()}${BUSINESS.phone ? `<br>Phone: ${esc(BUSINESS.phone)}` : ""}</address>`;
}

export const LEGAL_CSS = `
.legal{max-width:46rem;margin:0 auto}
.legal h2{font-size:1.3rem;margin:2rem 0 .6rem}
.legal h3{font-size:1.05rem;margin:1.2rem 0 .4rem}
.legal p,.legal li{line-height:1.65}
.legal ul{padding-left:1.3rem}
.legal table{width:100%;border-collapse:collapse;margin:.6rem 0 1rem;font-size:.95rem}
.legal th,.legal td{border:1px solid var(--line);padding:.5rem .6rem;text-align:left;vertical-align:top}
.legal th{background:rgba(127,127,127,.08)}
.legal .toc{columns:2;gap:2rem;padding-left:1.2rem}
@media (max-width:600px){.legal .toc{columns:1}.legal table{font-size:.85rem}}
.legal-contact{font-style:normal;line-height:1.6}
mark.todo{background:#fff1b8;color:#4a3500;padding:0 .25rem;border-radius:4px}
html[data-theme=dark] mark.todo{background:#5a4500;color:#fff1b8}
.legal-nav{display:flex;gap:1.2rem;flex-wrap:wrap;margin-bottom:1rem;padding-bottom:.6rem;border-bottom:1px solid var(--line)}
.legal-nav a[aria-current]{font-weight:700;text-decoration:none}
`;

function legalLayout(title: string, path: string, intro: string, body: string): Response {
  const tabs = [
    ["/privacy", "Privacy policy"],
    ["/terms", "Terms of use"],
    ["/cookies", "Cookie policy"],
  ]
    .map(([href, label]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ""}>${label}</a>`)
    .join("");
  return html(
    layout(
      title,
      `<div class="banner"><h1>${esc(title)}</h1><p>${intro}</p></div>
<article class="card legal">
<div class="legal-nav" role="navigation" aria-label="Legal pages">${tabs}</div>
<p class="muted">Effective ${EFFECTIVE}.</p>
${body}
</article>`,
      path,
      `${title} for the ${BUSINESS.name} mentorship program.`,
    ),
  );
}

// ---------------------------------------------------------------- Privacy policy
export function privacyPage(): Response {
  const n = esc(BUSINESS.name);
  const body = `
<p>This policy explains what personal information the ${n} mentorship website (the "site") collects, why, who can see it, how long it is kept and the choices you have. The site is run by ${entity()}, based in ${esc(BUSINESS.state)}, ${esc(BUSINESS.country)} ("we", "us").</p>

<h2 id="summary">The short version</h2>
<ul>
  <li>We collect what you type into the site to match mentors and mentees and run the program. Most profile fields are optional.</li>
  <li>We do not sell or rent your information, we do not show ads, and the site has no analytics, tracking pixels or third-party cookies.</li>
  <li>The site sets one cookie, to keep you signed in. See the <a href="/cookies">cookie policy</a>.</li>
  <li>You can download all of your data, and delete your account and its data at any time, from <a href="/account">your account page</a>.</li>
</ul>

<h2 id="collect">1. Information we collect</h2>
<h3>Information you give us</h3>
<table>
  <caption class="sr-only">Information you give us</caption>
  <thead><tr><th scope="col">What</th><th scope="col">Required?</th><th scope="col">Why</th></tr></thead>
  <tbody>
    <tr><td>Name, email address and password</td><td>Required</td><td>To create and secure your account and to email you about the program. Your password is never stored; only a salted, one-way hash of it is.</td></tr>
    <tr><td>Whether you are a mentee, a mentor or an employer contact</td><td>Required</td><td>To show you the right pages and matches.</td></tr>
    <tr><td>Courses you are taking, have taken or teach, and your main goal</td><td>Required for mentees and mentors</td><td>This is what the matching is based on.</td></tr>
    <tr><td>Career path, availability, meeting format and area (city or online)</td><td>Chosen from a list</td><td>To rank matches and opportunities.</td></tr>
    <tr><td>Where you are now (for example "ASU junior"), school or program</td><td>Optional</td><td>Shown on your profile and used in matching.</td></tr>
    <tr><td>For mentees: a 1–10 rating of your confidence about a tech career, and whether you have a tech degree</td><td>Optional</td><td>To measure how the program helps, reported to sponsors only as combined, anonymous numbers.</td></tr>
    <tr><td>For mentors: how many mentees you can take</td><td>Required for mentors</td><td>So you are not matched with more mentees than you want.</td></tr>
    <tr><td>Profile extras: bio, pronouns, experience, fun facts and interests</td><td>Optional</td><td>Shown on your profile to help people get to know you.</td></tr>
    <tr><td>Program activity: pairs, meetings you book or log, check-ins (with a confidence rating), milestones, pair chat, direct messages, courses you write and personalized courses</td><td>Created as you use the site</td><td>To provide those features to you and the people you share them with.</td></tr>
    <tr><td>Employer contacts: organization name and website, your title, job and internship postings, prep courses</td><td>Organization name required</td><td>To publish your postings and show which students fit them.</td></tr>
    <tr><td>Your confirmation that you are 18 or older and that you agree to these terms, with the date</td><td>Required</td><td>To keep the program adults-only and to keep a record of your agreement.</td></tr>
  </tbody>
</table>
<p>Please do not put sensitive information, such as health details, government ID numbers or financial information, in your profile or messages. The site never asks for it.</p>
<h3>Information collected automatically</h3>
<ul>
  <li><b>Sign-in cookie.</b> A random session token that keeps you signed in. It is described in the <a href="/cookies">cookie policy</a>.</li>
  <li><b>Settings saved in your browser.</b> Your light or dark theme and the courses and lessons you mark as saved or done are stored only in your own browser and are never sent to us.</li>
  <li><b>Security records.</b> We count failed sign-in attempts so we can lock an account for 15 minutes after repeated failures.</li>
  <li><b>Server logs.</b> Our hosting provider, Cloudflare, processes the technical details every website receives, such as your IP address, browser type, the page requested and the time, to deliver the site, keep it secure and help us fix errors.</li>
</ul>
<p>We do not use analytics services, advertising networks, social-media plugins, tracking pixels, fingerprinting or embedded content from other websites.</p>

<h2 id="use">2. How we use your information</h2>
<ul>
  <li>To run your account and the program: matching, pairs, meetings, messages, courses, opportunities and calendars.</li>
  <li>To send emails the program depends on: welcome, password reset, meeting booked or cancelled, new direct messages, new opportunities on your career path, notes from the program team and account notices. We do not send marketing email.</li>
  <li>To understand whether the program is working, using combined, anonymous figures (for example the average change in mentee confidence) in reports to sponsors and donors. These reports do not name you.</li>
  <li>To keep the site and its members safe: preventing abuse, locking accounts after repeated failed sign-ins, and investigating problems.</li>
  <li>To meet legal obligations.</li>
</ul>

<h2 id="ai">3. AI features</h2>
<p>Some features use an AI model to write text: why a mentor might be a good fit, starter milestones, meeting agendas, course suggestions, personalized courses and the program summary for sponsors. To do this, the relevant profile details (such as first names, career path, courses, goals and, for mentees, whether they have a tech degree) are sent to Cloudflare Workers AI, which runs the model for us. Cloudflare states that it does not use these inputs or outputs to train its models (<a href="https://developers.cloudflare.com/workers-ai/platform/data-usage/" rel="noopener">Cloudflare Workers AI data usage</a>). AI-written text can be wrong; treat it as a suggestion, not advice. No decision about you is made by AI alone: you and the program team choose matches.</p>

<h2 id="share">4. Who can see your information</h2>
<ul>
  <li><b>Other signed-in members</b> can see your profile (name, role, career path, headline, school, courses, goal, bio, pronouns, experience, fun facts, interests, availability, format and area) in the member directory and matches. Your email address, password, confidence ratings and messages are not shown on your profile.</li>
  <li><b>Your mentor or mentee</b> can see your shared pair page: goals, milestones, meetings, check-ins and the pair chat.</li>
  <li><b>The people you message</b> can see the messages you send them.</li>
  <li><b>Approved employer contacts</b> can see which students fit their postings, with links to those students' profiles. They cannot see messages, pairs or program administration.</li>
  <li><b>Program administrators</b> at ${n} can see accounts and program activity in order to run the program, approve employers, reset passwords, delete accounts and handle problems.</li>
  <li><b>Service providers</b> that process data for us under their own privacy and security commitments: <a href="https://www.cloudflare.com/privacypolicy/" rel="noopener">Cloudflare</a> (hosting, database, AI and server logs) and <a href="https://resend.com/legal/privacy-policy" rel="noopener">Resend</a> (sending email).</li>
  <li><b>Google Calendar, only if you connect it.</b> When you choose "Connect Google Calendar", you sign in with Google and allow us to add events to your calendar. We then send Google the date, time, length, place or video link and topic of your mentorship meetings, and the first names of the pair, so they appear in your calendar. We store your Google email address and the access tokens Google gives us, nothing else from your Google account. You can disconnect at any time from your account page, which revokes our access; events already added stay in your calendar. Google's handling is covered by the <a href="https://policies.google.com/privacy" rel="noopener">Google Privacy Policy</a>.</li>
  <li><b>Browser push, only if you turn it on.</b> Your browser maker (for example Google, Mozilla or Apple) delivers push notifications. We send it an empty wake-up signal only; the notification text is fetched from this site by your own browser.</li>
  <li><b>Legal reasons.</b> We may disclose information if the law requires it, or to protect the safety of a member or the public.</li>
</ul>
<p>We do not sell your personal information, and we do not share it for advertising.</p>

<h2 id="retention">5. How long we keep it</h2>
<ul>
  <li>Your account and everything linked to it are kept while your account is open.</li>
  <li>When you delete your account (or an administrator deletes it), we delete your account, profile, pairs, check-ins, milestones, meetings, nudges, pair chat, direct messages, personalized courses, postings and organization, sessions and reset links straight away. Copies in database backups are overwritten as backups roll over, normally within 30 days.</li>
  <li>Sign-in sessions expire after 30 days, and password reset links after 24 hours.</li>
  <li>Server logs are kept by Cloudflare for a limited period under its own retention rules.</li>
  <li>Combined, anonymous statistics that no longer identify anyone may be kept.</li>
</ul>

<h2 id="choices">6. Your choices and rights</h2>
<ul>
  <li><b>See and download your data:</b> <a href="/account">your account page</a> → "Download my data".</li>
  <li><b>Correct it:</b> edit your profile at any time.</li>
  <li><b>Delete it:</b> <a href="/account">your account page</a> → "Delete my account".</li>
  <li><b>Emails:</b> program emails are part of the service. If you do not want them, contact us or delete your account.</li>
  <li><b>Anything else:</b> email ${contactEmail()}. We will reply within 30 days. We will not treat you differently for using these rights.</li>
</ul>
<p>Depending on where you live, you may have additional rights under local law (for example in California or the European Union), such as the right to object to some uses or to complain to a data protection authority. Contact us and we will help.</p>

<h2 id="security">7. Security</h2>
<p>Passwords are stored as salted PBKDF2 hashes, sign-in sessions are random tokens stored only as hashes, all traffic uses HTTPS, accounts lock after repeated failed sign-ins, and each private page checks that you are allowed to see it. No system is perfectly secure. If a breach affects your personal information, we will notify you as required by law, including ${esc(BUSINESS.state)}'s data breach law (A.R.S. § 18-552).</p>

<h2 id="age">8. Adults only</h2>
<p>The program is for people 18 and older. We do not knowingly collect information from anyone under 18. If you believe someone under 18 has signed up, contact us and we will delete the account.</p>

<h2 id="where">9. Where your data is processed</h2>
<p>We are based in ${esc(BUSINESS.state)}, ${esc(BUSINESS.country)}. Your information is processed in the United States and in other countries where our service providers operate.</p>

<h2 id="changes">10. Changes to this policy</h2>
<p>If we make a significant change, we will update the effective date above and tell members by email or on the site before the change takes effect.</p>

<h2 id="contact">11. Contact us</h2>
${contactBlock()}`;
  return legalLayout("Privacy policy", "/privacy", "What we collect, why, and the control you have over it.", body);
}

// ---------------------------------------------------------------- Terms of use
export function termsPage(): Response {
  const n = esc(BUSINESS.name);
  const body = `
<p>These terms are an agreement between you and ${entity()} ("we", "us") about your use of the ${n} mentorship website (the "site"). By creating an account or using the site you agree to these terms and to our <a href="/privacy">privacy policy</a>. If you do not agree, please do not use the site.</p>

<h2 id="eligibility">1. Who can use the site</h2>
<p>You must be 18 or older. Mentees and mentors must be in college or beyond. Employer contacts must be authorized to act for the organization they register, and their accounts start once the program team approves them.</p>

<h2 id="account">2. Your account</h2>
<ul>
  <li>Give accurate information and keep it up to date.</li>
  <li>Keep your password private. You are responsible for what happens in your account. Tell us at once if you think someone else has used it.</li>
  <li>One person per account. Do not create an account for someone else or pretend to be someone you are not.</li>
</ul>

<h2 id="conduct">3. How to behave</h2>
<p>The program depends on trust. You agree not to:</p>
<ul>
  <li>harass, threaten, discriminate against, demean or pressure any member, including sexually or romantically;</li>
  <li>ask members for money, sell to them, recruit them into unrelated schemes or send spam;</li>
  <li>share another member's personal information, messages or contact details outside the program without their permission;</li>
  <li>post anything unlawful, misleading, infringing or hateful, or anything that contains viruses or harmful code;</li>
  <li>scrape, copy in bulk or try to get around the site's security or access controls;</li>
  <li>use the site to collect information about members for purposes outside the program.</li>
</ul>
<p>Report anything that worries you to the program team. We may remove content and suspend or close accounts that break these rules.</p>

<h2 id="meetings">4. Meeting in person and online</h2>
<p>Meetings are arranged between members. We do not run background checks on members unless we say so separately. Meet in public places or on video, tell someone where you will be, and leave any meeting that makes you uncomfortable. Never share passwords, financial details or government ID numbers with another member.</p>

<h2 id="mentoring">5. What mentoring is, and is not</h2>
<p>Mentors share their own experience as volunteers. Their advice, and any text written by the site's AI features, is general information, not professional, legal, financial or medical advice, and may be wrong. The program does not promise a match, a job, an internship or any other outcome.</p>

<h2 id="employers">6. Employer contacts</h2>
<ul>
  <li>Postings must be real, accurate, lawful and comply with equal-opportunity laws.</li>
  <li>Use student information you see on the site only to consider those students for the postings you made on the site, and do not copy it into other systems without the student's permission.</li>
  <li>We may edit, decline or remove postings, and approve or revoke employer access, at our discretion.</li>
</ul>

<h2 id="content">7. Content you post</h2>
<p>You keep ownership of what you write. You give us a non-exclusive, royalty-free permission to store, display and process it only to run the program for you and the members you share it with, and to include it in anonymous, combined statistics. That permission ends when you delete the content or your account, except for anonymous statistics and backups that roll over. Only post content you have the right to share.</p>

<h2 id="ours">8. Our content</h2>
<p>The site, its design and the ${n} name and logo belong to us or our licensors. You may not use them except as part of using the site. Third-party course links lead to other websites that have their own terms.</p>

<h2 id="ending">9. Ending your account</h2>
<p>You can delete your account at any time from <a href="/account">your account page</a>. We may suspend or close an account that breaks these terms or puts members at risk, and we may change or stop the program. Sections 5, 7 (for anonymous statistics), 10, 11 and 12 continue after your account ends.</p>

<h2 id="disclaimers">10. Disclaimers</h2>
<p>The site is provided "as is" and "as available". To the fullest extent the law allows, we make no warranties, express or implied, including warranties of merchantability, fitness for a particular purpose and non-infringement, and we do not promise the site will always be available or error-free. We are not responsible for what members say or do, on or off the site.</p>

<h2 id="liability">11. Limit of liability</h2>
<p>To the fullest extent the law allows, ${entity()} and its staff and volunteers will not be liable for any indirect, incidental, special, consequential or punitive damages, or for lost data, profits or opportunities, arising from your use of the site or from your dealings with other members. Our total liability for any claim about the site is limited to one hundred US dollars (US$100). Some places do not allow these limits, so they may not all apply to you.</p>

<h2 id="law">12. Governing law and disputes</h2>
<p>These terms are governed by the laws of the State of ${esc(BUSINESS.state)}, ${esc(BUSINESS.country)}, without regard to its conflict-of-law rules. Any dispute will be handled in the state or federal courts located in ${esc(BUSINESS.state)}, and you and we agree to their jurisdiction. Before going to court, please contact us so we can try to resolve the issue informally.</p>

<h2 id="changes">13. Changes to these terms</h2>
<p>We may update these terms. If a change is significant, we will update the effective date and tell members by email or on the site before it takes effect. If you keep using the site after that, you accept the new terms.</p>

<h2 id="general">14. General</h2>
<p>If part of these terms cannot be enforced, the rest still applies. Not enforcing a term is not a waiver. These terms and the privacy policy are the whole agreement between you and us about the site.</p>

<h2 id="contact">15. Contact us</h2>
${contactBlock()}`;
  return legalLayout("Terms of use", "/terms", "The rules for using the mentorship site.", body);
}

// ---------------------------------------------------------------- Cookie policy
export function cookiesPage(): Response {
  const body = `
<p>This policy lists everything the ${esc(BUSINESS.name)} mentorship site stores in your browser. We keep it short because there is very little: one sign-in cookie and a few settings that stay on your device.</p>

<h2 id="cookies">1. Cookies</h2>
<table>
  <caption class="sr-only">Cookies set by the site</caption>
  <thead><tr><th scope="col">Name</th><th scope="col">Set by</th><th scope="col">Purpose</th><th scope="col">Lasts</th><th scope="col">Type</th></tr></thead>
  <tbody><tr><td><code>ember_session</code></td><td>This site only</td><td>Keeps you signed in. It holds a random token; the matching record on our server says which account is signed in. It is <code>HttpOnly</code>, <code>Secure</code> and <code>SameSite=Lax</code>, so page scripts and other sites cannot read it. It is only set when you sign in or create an account.</td><td>30 days, or until you log out</td><td>Strictly necessary</td></tr></tbody>
</table>

<h2 id="storage">2. Settings stored on your device</h2>
<p>These are saved in your browser's local or session storage. They are never sent to us or anyone else.</p>
<table>
  <caption class="sr-only">Browser storage used by the site</caption>
  <thead><tr><th scope="col">Name</th><th scope="col">Purpose</th><th scope="col">Lasts</th></tr></thead>
  <tbody>
    <tr><td><code>theme</code></td><td>Remembers light or dark mode after you switch it.</td><td>Until you clear your browser data</td></tr>
    <tr><td><code>savedCourses</code></td><td>The courses you saved with "Save course".</td><td>Until you clear your browser data</td></tr>
    <tr><td><code>lessons-&lt;number&gt;</code>, <code>pc-&lt;number&gt;</code></td><td>Which lessons you ticked off in a course.</td><td>Until you clear your browser data</td></tr>
    <tr><td><code>notifSeen</code></td><td>The newest notification already shown as a pop-up, so each one pops up once.</td><td>Until you clear your browser data</td></tr>
    <tr><td><code>go</code> (session storage)</td><td>Picks the page-change animation for the next page. Removed as soon as that page opens.</td><td>A moment</td></tr>
  </tbody>
</table>

<h2 id="none">3. What we do not use</h2>
<p>No analytics, advertising or social-media cookies, no tracking pixels, no fingerprinting and no third-party cookies of any kind. The site does not load scripts, fonts, images or videos from other websites; everything comes from this site.</p>

<h2 id="consent">4. Why there is no cookie banner</h2>
<p>Everything listed above is either strictly necessary to provide the service you asked for (staying signed in) or a preference you set yourself and that stays on your device. Cookie-consent rules, such as the EU and UK ePrivacy rules, exempt this kind of storage, and US law, including ${esc(BUSINESS.state)} law, does not require a consent banner for it. If we ever add analytics or other optional cookies, we will ask for your consent first and update this page.</p>

<h2 id="control">5. How to control them</h2>
<p>You can delete cookies and site data at any time in your browser's settings. If you block or delete the <code>ember_session</code> cookie you will be signed out and will need to sign in again; the rest of the site still works. Logging out deletes the session on our server and clears the cookie.</p>

<h2 id="contact">6. Questions</h2>
<p>See the <a href="/privacy">privacy policy</a> or email ${contactEmail()}.</p>`;
  return legalLayout("Cookie policy", "/cookies", "Exactly what the site stores in your browser, and why.", body);
}
