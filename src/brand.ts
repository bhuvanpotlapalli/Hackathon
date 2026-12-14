// TechWomenAZ brand layer: the colour scheme of techwomenaz.org (cream, blush, sunset orange and
// burnt orange) on top of the base styles. Loaded last, so it wins. Orange used for text and button
// fills is the site's deeper "accent-deep" so it keeps WCAG AA contrast (white on #B84E10 is 5.1:1).
export const BRAND_CSS = `
:root{
  --rust:#8A3A0C;--accent:#DE6219;--accent-text:#C85512;--accent-deep:#B84E10;--apricot:#E9A872;--blush:#EFE4DD;--cream:#F8F3EE;--surface:#FFFBF8;
  --plum:var(--rust);--ember:#DE6219;--ember-ink:#B84E10;--gold:#F5AE72;--sand:var(--cream);--card:var(--surface);
  --ink:#2E2620;--muted:#6B5E56;--line:#E1D2C7;--sage:#3f7d55}
body{background:var(--cream);color:var(--ink);-webkit-font-smoothing:antialiased}
h1{color:var(--accent-text);font-weight:400;letter-spacing:-.015em}
h2,h3{color:var(--accent-deep);font-weight:500}
.card h2,.card h3{color:var(--accent-deep)}
::selection{background:rgba(222,98,25,.22)}

/* Top bar: light, like techwomenaz.org */
nav[aria-label="Main"]{background:rgba(248,243,238,.92)!important;-webkit-backdrop-filter:saturate(1.4) blur(10px);backdrop-filter:saturate(1.4) blur(10px);color:var(--ink);border-bottom:1px solid var(--line)!important}
nav[aria-label="Main"] a{color:var(--ink)!important}
nav[aria-label="Main"] a:not(.brand){font:500 .8rem "Jost",system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;opacity:.85;background-image:linear-gradient(var(--accent),var(--accent))!important}
nav[aria-label="Main"] a:not(.brand):hover{opacity:1}
nav[aria-label="Main"] a[aria-current]{opacity:1;color:var(--accent-deep)!important;background:linear-gradient(var(--accent),var(--accent)) no-repeat left bottom/100% 2px!important}
.brand{color:var(--accent-text)!important;font-weight:500}
.brand .accent{color:var(--rust)}
.me-chip{border-color:var(--line)!important;color:var(--ink)!important;text-transform:none!important;letter-spacing:0!important}
.icon-btn,.theme-btn{border-color:var(--line)!important;color:var(--ink)!important;background:transparent}
.icon-btn:hover,.theme-btn:hover{background:var(--blush)!important}
nav[aria-label="Main"] :focus-visible{outline-color:var(--rust)!important}

/* Buttons: pill, small caps tracking, as on the site */
.btn{border-radius:999px;font:600 .82rem "Jost",system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;padding:.8rem 1.4rem;background-color:var(--accent-deep)}
.btn:hover{background-color:#A9450E}
.btn.small{font-size:.72rem;padding:.5rem .95rem;letter-spacing:.1em}
.btn.xl{font-size:.95rem;padding:1rem 1.8rem;border-radius:999px}
.btn.ghost{border-width:1px;color:var(--accent-deep);border-color:var(--accent-deep);background:transparent}
.btn.ghost:hover{background:rgba(222,98,25,.07)}
.btn.light{background:var(--surface);color:var(--accent-deep)}
input,select,textarea{border-color:var(--line);background:var(--surface);border-radius:12px}
input:focus,select:focus,textarea:focus{border-color:var(--accent)}

/* Cards and chips */
.card{background:var(--surface);border-color:var(--line);border-radius:18px}
a.card:hover{border-color:var(--apricot);box-shadow:0 12px 28px rgba(46,38,32,.08)}
.chip{background:#FCE9D8;color:#8A3A0C}
.chip.plum{background:#F6E3D3;color:#7A330A}
.chip.sage{background:#E6F1EA;color:#2d6a42}
.tag{border-color:var(--line)}

/* Page banners: the site's blush hero panel */
.banner{background:var(--blush);color:var(--ink);border:1px solid var(--line)}
.banner h1{color:var(--accent-text)}
.banner p{opacity:1;color:var(--muted)}
.banner .btn.ghost,.banner .btn.onDark{color:#9E3F0B!important;border-color:#9E3F0B!important;background:transparent}
.banner .chip[style]{background:var(--surface)!important;color:var(--accent-deep)!important}
.banner a:not(.btn){color:#9E3F0B!important}
.banner .btn:not(.ghost):not(.onDark):not(.light){background-color:#9E3F0B}
.banner .pc-prog{background:rgba(46,38,32,.12)}
html[data-theme=dark] .banner a:not(.btn){color:#F6A766!important}
a.card{text-decoration:none;color:inherit}
a.card h3{color:var(--accent-deep)}
.banner :focus-visible{outline-color:var(--rust)!important}

/* Old hero class (used outside the home page) */
.hero{background:var(--blush);color:var(--ink)}
.hero h1{color:var(--accent-text)}.hero .accent{color:var(--rust)}

/* Small details */
.steps .num,.av2,.toast{background:var(--rust)}
.stat b{color:var(--rust)}
.app{background:var(--surface);box-shadow:0 30px 60px rgba(138,58,12,.16),0 0 0 1px var(--line)}
.app .bar{background:var(--blush);color:#5E524B}
.app .r{border-color:var(--line)}
.app .meter{background:#F1E4D9}
.msg.me{background:var(--accent-deep)}
.chathead{background:var(--rust)}
.mtg.v .mtg-k{background:var(--accent-deep)}
.ring{background:conic-gradient(var(--accent) calc(var(--p)*1%),#F1E4D9 0)}

/* Footer: blush band */
footer{background:var(--blush);color:var(--muted);border-top:1px solid var(--line);margin-top:2rem;padding:2.2rem 1rem}
footer .foot-links a{color:#9E3F0B!important}

/* ---------- Home: from Arizona dusk to the site's desert sunrise ---------- */
.sx-hero{background:linear-gradient(180deg,var(--cream) 0%,var(--blush) 55%,#F9CFA6 100%);color:var(--ink)}
.sx-hero h1{color:var(--accent-text);font-weight:400}
.sx-hero .accent{color:var(--rust);font-style:italic}
.sx-hero .eyebrow{color:var(--accent-deep);opacity:1;letter-spacing:.22em}
.sx-hero .lede{color:var(--muted);opacity:1}
.sx-hero .btn.onDark{color:var(--accent-deep)!important;border-color:var(--accent-deep)!important}
.sx-hero .btn.onDark:hover{background:rgba(222,98,25,.07)}
.o1{background:#F6A766;opacity:.45}.o2{background:#FCE9D8;opacity:.8}
.ridge.r1{fill:#F5AE72;opacity:.75}.ridge.r2{fill:#DE6219}
.cue span{border-color:rgba(138,58,12,.45)}
.sx-why{background:var(--accent-deep);color:#fff}
.sx-why .why-card{border-color:rgba(255,255,255,.28);background:rgba(255,255,255,.08)}
.sx-why .why-card b{color:#FFE7D4}.sx-why .why-card em{color:#FFE7D4}.sx-why .why-card p{opacity:.9}
.sx-why .statement .dim,.statement .dim{color:#FFE7D4}
.sx-why h2,.sx-why h3,.sx-why .statement{color:#fff}
.sx-why .eyebrow{color:#FFE7D4;opacity:1}
.sx-dark .heatread b{color:#FFE7D4}.sx-dark .heatread span{color:#F9CFA6}
.sx-dark .eyebrow,.sx-go .eyebrow{color:#F9CFA6;opacity:1}
.sx-go .line,.sx-go p{color:#fff;opacity:.92}
html[data-theme=dark] .sx-go .btn:not(.ghost):not(.onDark){background:#F8F3EE;color:#8A3A0C}
html[data-theme=dark] .sx-why h2,html[data-theme=dark] .sx-why h3{color:#fff}
.sx-why .why-card:hover{border-color:#FFE7D4;background:rgba(255,255,255,.14)}
.sx-light{background:linear-gradient(180deg,var(--cream),var(--blush));color:var(--ink)}
.sx-dark{background:radial-gradient(90% 70% at 50% 100%,#B84E10 0%,#6E2D08 75%);color:#F8F3EE}
.sx-go{background:radial-gradient(80% 80% at 50% 50%,#E57A33 0%,var(--accent-deep) 75%);color:#fff}
.o3{background:#F6A766}
.s-match .big{color:var(--accent-text)}.s-learn .big{color:#9E3F0B!important}
.s-meet .big{color:#FFE7D4!important}.s-launch .big{color:#F9CFA6!important}
.sx-dark .ocard,.sx-go .ocard{background:#FFFBF8;color:var(--ink);border-color:rgba(255,255,255,.4)}
.sx-dark .ocard small,.sx-go .ocard small{color:#9E3F0B}
.sx-dark .ocard em,.sx-go .ocard em{color:#2d6a42}
.sx-go .btn:not(.ghost):not(.onDark){background:var(--surface);color:var(--accent-deep)}
.sx-go .btn.ghost,.sx-go .btn.onDark{color:#fff!important;border-color:rgba(255,255,255,.7)!important}
.storynav a.seen i{background:var(--apricot)}
@media (max-width:860px){nav.storynav{display:none!important}}
.dot.seen i{background:var(--apricot)}
.thread i{background:linear-gradient(var(--accent),var(--apricot));box-shadow:0 0 10px rgba(222,98,25,.6)}

/* ---------- Dark mode: warm ember brown, no purple or navy ---------- */
html[data-theme=dark]{--rust:#F6A766;--sand:#17100C;--cream:#17100C;--card:#221812;--surface:#221812;--blush:#2C1F17;--line:#45322A;--ink:#F6EDE5;--muted:#CDBBAE;scrollbar-color:#45322A transparent}
html[data-theme=dark] h1,html[data-theme=dark] .banner h1,html[data-theme=dark] .sx-hero h1{color:#F6A766}
html[data-theme=dark] h2,html[data-theme=dark] h3,html[data-theme=dark] .card h2,html[data-theme=dark] .card h3{color:#F5AE72}
html[data-theme=dark] nav[aria-label="Main"]{background:rgba(23,16,12,.9)!important}
html[data-theme=dark] nav[aria-label="Main"] a[aria-current]{color:#F6A766!important}
html[data-theme=dark] .brand{color:#F6A766!important}html[data-theme=dark] .brand .accent{color:#F9CFA6}
html[data-theme=dark] .banner{background:var(--blush);box-shadow:none}
html[data-theme=dark] .banner p{color:var(--muted)}
html[data-theme=dark] .banner .btn.ghost,html[data-theme=dark] .banner .btn.onDark,html[data-theme=dark] .sx-hero .btn.onDark{color:#F6A766!important;border-color:#F6A766!important}
html[data-theme=dark] .msgs,html[data-theme=dark] input,html[data-theme=dark] select,html[data-theme=dark] textarea{background:#1B130E}
html[data-theme=dark] .app{background:#221812}html[data-theme=dark] .app .bar{background:#2C1F17}
html[data-theme=dark] .app .meter,html[data-theme=dark] .app .bar i{background:#45322A}
html[data-theme=dark] .chip{background:rgba(246,167,102,.14);color:#F9CFA6}
html[data-theme=dark] .chip.plum{background:rgba(249,207,166,.12);color:#F9CFA6}
html[data-theme=dark] .sx-hero{background:linear-gradient(180deg,#17100C 0%,#2C1F17 60%,#5A2A12 100%);color:var(--ink)}
html[data-theme=dark] .sx-hero .accent{color:#F9CFA6}
html[data-theme=dark] .sx-hero .eyebrow{color:#F6A766}
html[data-theme=dark] .sx-light{background:linear-gradient(180deg,#17100C,#221812);color:var(--ink)}
html[data-theme=dark] .s-learn .big{color:#F9CFA6!important}
html[data-theme=dark] .ridge.r1{fill:#7A4A30}html[data-theme=dark] .ridge.r2{fill:#B84E10}
html[data-theme=dark] footer{background:#120C09}
html[data-theme=dark] footer .foot-links a{color:#F6A766!important}
html[data-theme=dark] .btn.light{background:#F3ECE4;color:#8A3A0C}
html[data-theme=dark] .ring{background:conic-gradient(#F6A766 calc(var(--p)*1%),#45322A 0)}
html[data-theme=dark] .steps .num,html[data-theme=dark] .av2,html[data-theme=dark] .toast,html[data-theme=dark] .chathead{background:#9E3F0B}
html[data-theme=dark] .sx-dark .ocard,html[data-theme=dark] .sx-go .ocard{background:#221812;color:var(--ink)}html[data-theme=dark] .sx-dark .ocard small{color:#F6A766}html[data-theme=dark] .sx-dark .ocard em{color:#9fd8b2}
html[data-theme=dark] .o2{background:#5A2A12;opacity:.5}html[data-theme=dark] .o1{opacity:.25}
html[data-theme=dark] .cal .day{background:#1B130E}
`;
