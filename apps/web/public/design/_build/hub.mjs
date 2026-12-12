// Generates index.html (hub) and logo.html. Run: node _build/hub.mjs
import { writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const screens = JSON.parse(readFileSync(join(root, '_build/screens.json'), 'utf8'));
const markSvg = readFileSync(join(root, 'assets/logo-mark.svg'), 'utf8');
const head = (t, extra = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t}</title><link rel="icon" href="assets/favicon.svg"><link rel="stylesheet" href="assets/lumen.css"><style>
body{overflow:auto}.wrap{position:relative;z-index:1;max-width:1240px;margin:0 auto;padding:44px 40px 100px}
h1{font-size:46px;letter-spacing:-.045em;font-weight:600;margin:12px 0 8px}h2{font-size:24px;letter-spacing:-.025em;font-weight:600;margin:0 0 6px}
.kicker{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--amber);font-weight:700}.sub{color:var(--muted);max-width:760px}
section{margin-top:64px}.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:22px;margin-top:20px}
.card{padding:14px;display:flex;flex-direction:column;gap:12px}.card img{width:100%;border-radius:10px;border:1px solid var(--line);display:block}
.card h3{font-size:15px;font-weight:600}.card ol{padding-left:18px;color:var(--muted);font-size:12.5px;display:grid;gap:5px}.card .links{display:flex;gap:8px}
.tile{padding:26px;display:grid;place-items:center;border-radius:18px;border:1px solid var(--line2);min-height:220px}
${extra}</style></head><body class="scroll"><div class="ambient"></div><div class="grain"></div><div class="wrap">`;
const foot = `</div><script src="assets/lumen.js"></script></body></html>`;

const cards = screens.map(s => `<div class="card spot"><a href="screens/${s.file}.html"><img src="shots/${s.file}.jpg" alt="${s.title}" loading="lazy"></a>
<div style="display:flex;justify-content:space-between;align-items:center"><h3>${s.file.slice(0, 2)} · ${s.title}</h3><div class="links"><a class="btn sm" href="screens/${s.file}.html">Open live</a><a class="btn sm" href="shots/${s.file}-notes.jpg">Annotated</a></div></div>
<ol>${s.notes.map(n => `<li>${n}</li>`).join('')}</ol></div>`).join('');

writeFileSync(join(root, 'index.html'), head('Lumen design hub') + `
<div style="display:flex;align-items:center;gap:14px">${markSvg.replace(/<svg[^>]*>/, '<svg viewBox="0 0 64 64" width="44" height="44">').replace(/id="lm-/g, 'id="h-').replace(/url\(#lm-/g, 'url(#h-')}<div class="kicker">Lumen · design hub</div></div>
<h1>Light in the dark</h1>
<p class="sub">Definitive screens, logo and system design for the take-home build. Open any screen live (move the cursor to see the spotlight; click citations; press <kbd>N</kbd> for numbered design notes). Everything is plain HTML/CSS/JS and works offline. These are the <b>design</b> pages; the shipped app differs in a few small ways, listed in the notes under "Design vs shipped".</p>
<div style="display:flex;gap:10px;margin-top:20px;flex-wrap:wrap"><a class="btn primary" href="logo.html">Logo and tokens</a><a class="btn" href="system/architecture.html">System design</a><a class="btn" href="screens/04-workspace-chat.html">Main workspace (live)</a><a class="btn" href="/app">Open the app</a><a class="btn" href="NOTES.md">Design notes</a></div>
<section><div class="kicker">Screens</div><h2>${screens.length} screens</h2><p class="sub">Dark first, light theme included. Each card lists the design notes shown by the numbered pins on the live page.</p><div class="grid">${cards}</div></section>
<section><div class="kicker">System design</div><h2>How the pieces fit</h2><p class="sub">Architecture, ingestion, question pipeline, data model, replace/delete lifecycle, security layers, API and repo layout.</p>
<div class="card spot" style="margin-top:20px"><a href="system/architecture.html"><img src="shots/system-architecture.jpg" alt="System design" style="max-height:520px;object-fit:cover;object-position:top"></a><div class="links"><a class="btn sm primary" href="system/architecture.html">Open system design</a></div></div></section>` + foot);

const swatch = (n, v, t) => `<div style="display:flex;gap:10px;align-items:center"><div style="width:38px;height:38px;border-radius:10px;background:${v};border:1px solid var(--line2)"></div><div><b style="font-size:13px">${n}</b><div style="font-size:11.5px;color:var(--muted);font-family:var(--mono)">${v} · ${t}</div></div></div>`;
writeFileSync(join(root, 'logo.html'), head('Lumen logo and tokens') + `
<a href="index.html" style="color:var(--muted);font-size:13px">← Design hub</a><div class="kicker" style="margin-top:16px">Brand</div><h1>Logo and tokens</h1>
<p class="sub">An "L" drawn as a beam of light: indigo at the top, through violet, to a warm amber source at its tip, the moment a passage lights up. The glow behind the tip echoes the cursor spotlight used across the app. Lowercase wordmark, tight tracking, calm and a little magical.</p>
<section style="margin-top:36px"><div class="grid" style="grid-template-columns:1fr 1fr">
<div class="tile" style="background:#07080c"><img src="assets/logo-mark.svg" width="200" alt="mark"></div>
<div class="tile" style="background:#f5f4f1"><img src="assets/logo-mark.svg" width="200" alt="mark on light"></div>
<div class="tile" style="background:#07080c"><img src="assets/logo-full.svg" width="420" alt="wordmark"></div>
<div class="tile" style="background:#07080c;gap:22px;grid-auto-flow:column"><img src="assets/favicon.svg" width="64"><img src="assets/favicon.svg" width="32"><img src="assets/favicon.svg" width="16"><span style="color:var(--muted);font-size:12px">favicon 64 / 32 / 16</span></div></div></section>
<section><div class="kicker">Colour</div><h2>Dark-first palette</h2><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:16px">
${swatch('Background', '#07080c', 'canvas')}${swatch('Surface', '#0f111a', 'cards')}${swatch('Surface 2', '#151826', 'raised')}
${swatch('Indigo', '#7c83ff', 'primary glow')}${swatch('Violet', '#b18cff', 'focus, versions')}${swatch('Amber', '#ffb36b', 'grounded answers, citations')}
${swatch('Cool blue', '#7fb5ff', 'refusals / not found')}${swatch('Good', '#5ee0a0', 'ready, verified')}${swatch('Danger', '#ff7a8a', 'failed, delete')}</div>
<p class="sub" style="margin-top:16px"><b>Semantics:</b> warm amber means "grounded in your documents"; cool blue means "not in your documents". The user learns trust at a glance.</p></section>
<section><div class="kicker">Type and motion</div><h2>Typography, shape, motion</h2><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:16px">
<div class="card spot"><h3>Type</h3><p style="color:var(--muted);font-size:13px">Inter (system fallbacks) for UI, tight tracking on headings (-0.03em to -0.045em). Monospace only for code and table text. Body 14-14.5px, answers 14.5px at 1.65 line height.</p></div>
<div class="card spot"><h3>Shape</h3><p style="color:var(--muted);font-size:13px">Radius 14 for cards, 10 for controls, pills for status. 1px hairline borders; depth comes from glow, not heavy shadows.</p></div>
<div class="card spot"><h3>Motion</h3><p style="color:var(--muted);font-size:13px">Cursor spotlight on cards, citation click lights the passage, document ignites when ready, breathing orb in the empty state. All disabled under prefers-reduced-motion. No WebGL.</p></div></div></section>` + foot);
console.log('wrote hub + logo');
