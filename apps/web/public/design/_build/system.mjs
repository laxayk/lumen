// Generates system/architecture.html with hand-built SVG diagrams. Run: node _build/system.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const C = { indigo: '#7c83ff', violet: '#b18cff', amber: '#ffb36b', good: '#5ee0a0', bad: '#ff7a8a', cool: '#7fb5ff', line: 'rgba(255,255,255,.16)', fill: '#10121c', text: '#eceef6', muted: '#9096ab' };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const defs = `<defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#9aa0c8"/></marker>
<marker id="arA" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="${C.amber}"/></marker>
<marker id="arR" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="${C.cool}"/></marker>
<linearGradient id="gb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.indigo}"/><stop offset="1" stop-color="${C.amber}"/></linearGradient>
<filter id="gl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="6"/></filter></defs>`;
const box = (x, y, w, h, title, lines = [], col = C.indigo, o = {}) => `<g>
<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.r ?? 12}" fill="${o.fill ?? C.fill}" stroke="${col}" stroke-opacity="${o.so ?? .55}" stroke-width="1.3" ${o.dash ? 'stroke-dasharray="5 4"' : ''}/>
<text x="${x + 14}" y="${y + 24}" fill="${o.tc ?? C.text}" font-size="${o.fs ?? 14}" font-weight="600">${esc(title)}</text>
${lines.map((l, i) => `<text x="${x + 14}" y="${y + 44 + i * 17}" fill="${C.muted}" font-size="12">${esc(l)}</text>`).join('')}</g>`;
const arrow = (d, col = '#9aa0c8', m = 'ar', dash = false) => `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.6" ${dash ? 'stroke-dasharray="5 4"' : ''} marker-end="url(#${m})"/>`;
const label = (x, y, t, col = C.muted, anchor = 'middle') => `<text x="${x}" y="${y}" fill="${col}" font-size="11.5" text-anchor="${anchor}">${esc(t)}</text>`;
const svg = (w, h, inner) => `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;display:block;margin:0 auto" font-family="Inter,-apple-system,Segoe UI,Arial,sans-serif">${defs}${inner}</svg>`;

/* 1. Overview */
const overview = svg(1200, 520, `
${box(30, 210, 150, 90, 'Browser', ['Next.js client', 'cookie session'], C.cool)}
${box(240, 170, 220, 170, 'Next.js · Railway', ['App Router + Tailwind', 'rewrites /api/* →', 'Express (private network)', 'session guard via /me', 'no secrets on client'], C.violet)}
<rect x="520" y="40" width="360" height="440" rx="18" fill="#0d0f19" stroke="${C.amber}" stroke-opacity=".5" stroke-width="1.4"/>
<text x="540" y="68" fill="${C.amber}" font-size="14" font-weight="700">Express API · Railway</text>
${box(540, 88, 150, 62, 'Auth', ['argon2 · sessions'], C.indigo, { fs: 13 })}
${box(710, 88, 150, 62, 'Documents', ['upload · list · delete'], C.indigo, { fs: 13 })}
${box(540, 168, 150, 62, 'Ingest worker', ['parse · chunk · embed'], C.good, { fs: 13 })}
${box(710, 168, 150, 62, 'Retrieval', ['hybrid · gate'], C.good, { fs: 13 })}
${box(540, 248, 150, 62, 'Chat service', ['prompt · verify cites'], C.amber, { fs: 13 })}
${box(710, 248, 150, 62, 'Guards', ['rate limit · Helmet'], C.bad, { fs: 13 })}
${box(540, 330, 320, 62, 'Repository layer', ['every query requires user_id (single data-access path)'], C.violet, { fs: 13 })}
${box(540, 408, 320, 56, 'Local embedder (in-process)', ['multilingual-e5-small · 384 dims'], C.cool, { fs: 13 })}
${box(960, 90, 210, 170, 'Postgres · Railway', ['pgvector (vectors)', 'full-text (keywords)', 'files as bytea', 'users · docs · chunks', 'chats · citations'], C.good)}
${box(960, 320, 210, 120, 'Groq API', ['gpt-oss-120b (answers)', 'gpt-oss-20b (rewrite,', 'summary, fallback)'], C.amber)}
${arrow('M180 255H238')}${label(209, 245, 'HTTPS')}
${arrow('M460 255H518')}${label(489, 245, '/api proxy')}
${arrow('M880 180H958', C.good)}${label(919, 168, 'SQL', C.good)}${label(919, 196, 'user_id', C.good)}
${arrow('M880 380H958', C.amber, 'arA')}${label(919, 368, 'top', C.amber)}${label(919, 396, 'passages', C.amber)}
<text x="600" y="506" fill="${C.muted}" font-size="12" text-anchor="middle">Only retrieved passages (not whole files) ever leave our server, and only to Groq.</text>`);

/* 2. Ingestion sequence */
const lanes = ['Browser', 'Express API', 'Ingest worker', 'Embedder', 'Postgres'];
const lx = [90, 330, 570, 810, 1050];
const seq = (rows) => {
  let o = lanes.map((n, i) => `<rect x="${lx[i] - 70}" y="10" width="140" height="34" rx="9" fill="${C.fill}" stroke="${C.indigo}" stroke-opacity=".5"/><text x="${lx[i]}" y="32" fill="${C.text}" font-size="13" font-weight="600" text-anchor="middle">${n}</text><line x1="${lx[i]}" y1="44" x2="${lx[i]}" y2="${60 + rows.length * 44}" stroke="${C.line}" stroke-dasharray="4 5"/>`).join('');
  rows.forEach((r, i) => {
    const y = 76 + i * 44, [a, b, t, col = '#9aa0c8', m = 'ar', dash] = r;
    if (a === b) o += `<path d="M${lx[a]} ${y - 10}h34v22h-34" fill="none" stroke="${col}" stroke-width="1.5" marker-end="url(#${m})"/><text x="${lx[a] + 44}" y="${y + 3}" fill="${C.text}" font-size="12">${esc(t)}</text>`;
    else { o += arrow(`M${lx[a]} ${y}H${lx[b]}`, col, m, dash); o += `<text x="${(lx[a] + lx[b]) / 2}" y="${y - 7}" fill="${C.text}" font-size="12" text-anchor="middle">${esc(t)}</text>`; }
  });
  return svg(1140, 90 + rows.length * 44, o);
};
const ingest = seq([
  [0, 1, 'POST /documents (file)'], [1, 1, 'auth · type · size · sha256 dedupe', C.bad], [1, 4, 'INSERT document (status = processing)', C.good, 'ar'],
  [1, 0, '202 { id, status: processing }', C.cool, 'arR', true], [1, 2, 'enqueue job (in-process)'], [2, 2, 'parse pages + tables → chunks (keep headers)', C.amber, 'arA'],
  [2, 3, 'embed in batches'], [3, 2, 'vectors', C.cool, 'arR', true], [2, 4, 'BEGIN · INSERT chunks · (swap old version) · COMMIT', C.good],
  [2, 2, 'injection scan + summary + questions (20B)', C.amber, 'arA'], [2, 4, 'status = ready  (or failed + reason, no partial chunks)', C.good], [0, 1, 'GET /documents (poll) → ready', C.cool, 'arR']
]);

/* 3. Question pipeline */
const pipe = svg(1200, 560, `
${box(20, 40, 150, 64, 'Question', ['+ chat history'], C.cool)}
${box(220, 40, 170, 64, 'Rewrite follow-up', ['standalone query (20B)'], C.indigo)}
${box(440, 40, 170, 64, 'Embed query', ['local model'], C.indigo)}
${box(660, 20, 230, 104, 'Hybrid search', ['vector top 20 + full-text top 20', 'WHERE user_id = me', 'AND is_current  [AND doc in scope]'], C.good)}
${box(940, 40, 230, 64, 'Rank (RRF) → top 8', ['ranking only, not gating'], C.violet)}
${arrow('M170 72H218')}${arrow('M390 72H438')}${arrow('M610 72H658')}${arrow('M890 72H938')}
<path d="M1055 104V150H600V176" fill="none" stroke="#9aa0c8" stroke-width="1.6" marker-end="url(#ar)"/>
<g transform="translate(600 235)"><path d="M0 -58 L170 0 L0 58 L-170 0Z" fill="${C.fill}" stroke="${C.amber}" stroke-opacity=".7" stroke-width="1.5"/>
<text y="-8" fill="${C.text}" font-size="13.5" font-weight="700" text-anchor="middle">GATE: top cosine ≥ T1</text><text y="12" fill="${C.text}" font-size="13.5" font-weight="700" text-anchor="middle">OR keyword hit?</text><text y="30" fill="${C.muted}" font-size="11" text-anchor="middle">thresholds tuned on eval set</text></g>
${arrow('M430 235H260', C.cool, 'arR')}${label(345, 224, 'no', C.cool)}
${box(60, 205, 200, 64, 'Refusal (no LLM call)', ['"I couldn\'t find this…"'], C.cool, { dash: true })}
${arrow('M600 293V330', C.good)}${label(618, 316, 'yes', C.good, 'start')}
${box(430, 330, 340, 70, 'Prompt', ['rules + passages inside <doc> delimiters', 'document text = untrusted data'], C.amber)}
${arrow('M600 400V428')}
${box(430, 428, 340, 66, 'Groq 120B → JSON', ['{ answerable, answer, citations[{chunkId, quote}] }', '429 → retry, then 20B fallback'], C.amber)}
${arrow('M770 461H860')}
${box(860, 428, 310, 66, 'Verify citations', ['each quote must appear in its chunk', 'drop bad cites · none left → refuse'], C.bad)}
${arrow('M1015 494V525H600', C.good)}
${box(430, 505, 340, 46, 'Save + return answer with sources', [], C.good, { fs: 13.5 })}
<path d="M1015 428V380H1100" fill="none"/>
${label(1100, 330, 'any failure → Refusal', C.cool, 'middle')}
<path d="M1090 428V235H774" fill="none" stroke="${C.cool}" stroke-width="1.4" stroke-dasharray="5 4" marker-end="url(#arR)"/>
`);

/* 4. ERD */
const tbl = (x, y, name, cols, col = C.indigo, w = 250) => {
  const h = 48 + cols.length * 19;
  return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${C.fill}" stroke="${col}" stroke-opacity=".55" stroke-width="1.3"/>
<rect x="${x}" y="${y}" width="${w}" height="30" rx="12" fill="${col}" fill-opacity=".16"/><text x="${x + 14}" y="${y + 20}" fill="${C.text}" font-size="13.5" font-weight="700">${name}</text>
${cols.map((c, i) => `<text x="${x + 14}" y="${y + 50 + i * 19}" fill="${/PK|FK|user_id/.test(c) ? C.amber : C.muted}" font-size="11.8" font-family="ui-monospace,Menlo,monospace">${esc(c)}</text>`).join('')}</g>`;
};
const erd = svg(1200, 690, `
${tbl(20, 20, 'users', ['PK id uuid', 'email unique', 'password_hash (argon2)', 'created_at'])}
${tbl(20, 190, 'sessions', ['PK id (hashed token)', 'FK user_id', 'expires_at'], C.indigo)}
${tbl(330, 20, 'documents', ['PK id uuid (unguessable)', 'FK user_id  (indexed)', 'name, version int', 'is_current bool', 'status: processing|ready|failed', 'error text null', 'sha256, mime, size, pages', 'file bytea  (<=10 MB)', 'summary, suggested_questions', 'injection_flags jsonb', 'created_at'], C.good, 270)}
${tbl(660, 20, 'chunks', ['PK id uuid', 'FK document_id ON DELETE CASCADE', 'FK user_id  (denormalised, filtered)', 'is_current  (mirrors document)', 'page int, section text', 'kind: text | table', 'content text', 'embedding vector(384)  HNSW', 'tsv tsvector  GIN'], C.good, 290)}
${tbl(330, 340, 'conversations', ['PK id', 'FK user_id', 'title', 'scope_document_ids[]', 'created_at'], C.violet, 240)}
${tbl(660, 300, 'messages', ['PK id', 'FK conversation_id CASCADE', 'FK user_id', 'role: user | assistant', 'status: ok | refused | removed', 'content  (cleared if source deleted)', 'model, created_at'], C.violet, 290)}
${tbl(660, 520, 'message_citations', ['PK id', 'FK message_id CASCADE', 'FK document_id  ON DELETE CASCADE', 'doc_name, doc_version, page', 'quote text  (scrubbed on delete)'], C.amber, 290)}
${arrow('M145 144V188')}${label(160, 170, 'has', C.muted, 'start')}
${arrow('M270 70H328')}${label(299, 62, 'owns')}
${arrow('M600 70H658', C.good)}${label(629, 62, 'has', C.good)}
${arrow('M570 410H658', C.violet)}${label(614, 402, 'has', C.violet)}
${arrow('M805 481V518', C.amber, 'arA')}${label(822, 505, 'cites', C.amber, 'start')}
${arrow('M590 277V590H658', C.amber, 'arA')}${label(600, 440, 'cited doc', C.amber, 'start')}
<text x="1000" y="60" fill="${C.muted}" font-size="12">Every table with user data carries user_id.</text>
<text x="1000" y="80" fill="${C.muted}" font-size="12">Repository functions take userId as a</text>
<text x="1000" y="97" fill="${C.muted}" font-size="12">required first argument: no userId, no query.</text>
<text x="1000" y="135" fill="${C.amber}" font-size="12">Optional 2nd layer: Postgres RLS policy</text>
<text x="1000" y="152" fill="${C.amber}" font-size="12">user_id = current_setting(...).</text>`);

const stepCard = (n, t, d, col = C.indigo) => `<div class="stepc spot"><span style="color:${col}">${n}</span><div><b>${t}</b><div>${d}</div></div></div>`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>System design · Lumen</title>
<link rel="icon" href="../assets/favicon.svg"><link rel="stylesheet" href="../assets/lumen.css">
<style>
body{overflow:auto} .wrap{position:relative;z-index:1;max-width:1240px;margin:0 auto;padding:40px 40px 100px}
h1{font-size:40px;letter-spacing:-.04em;font-weight:600;margin:10px 0 6px} h2{font-size:22px;letter-spacing:-.02em;margin:0 0 6px;font-weight:600} .sub{color:var(--muted);max-width:820px;margin-bottom:18px}
section{margin-top:64px} .panel{padding:22px;border-radius:20px;background:linear-gradient(180deg,rgba(255,255,255,.03),rgba(255,255,255,.01));border:1px solid var(--line2);margin-top:14px}
.kicker{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--amber);font-weight:700}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}.cols3{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:14px}
.stepc{padding:13px 15px;display:flex;gap:12px;font-size:13px;color:var(--text2)}.stepc span{font-weight:800;font-size:15px;min-width:18px}.stepc b{color:var(--text);display:block;margin-bottom:2px}
.layer{padding:14px 16px;border-radius:14px;border:1px solid var(--line2);background:var(--surface);display:flex;gap:14px;align-items:center;margin-bottom:10px}.layer b{min-width:170px}.layer span{color:var(--muted);font-size:13px}
table.api{font-size:12.5px}table.api td,table.api th{padding:7px 12px}table.api td:first-child{font-family:var(--mono);color:var(--amber)}
pre{font-family:var(--mono);font-size:12.5px;color:var(--text2);line-height:1.7;background:var(--surface);padding:16px;border-radius:14px;border:1px solid var(--line);overflow:auto}
.toc{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 0}.toc a{padding:6px 12px;border-radius:999px;border:1px solid var(--line2);font-size:12.5px;color:var(--text2)}.toc a:hover{border-color:var(--violet)}
</style></head><body class="scroll"><div class="ambient"></div><div class="grain"></div><div class="wrap">
<a href="../index.html" style="color:var(--muted);font-size:13px">← Design hub</a>
<div class="kicker" style="margin-top:18px">Lumen · system design</div><h1>How the pieces fit</h1>
<p class="sub">Architecture, data flow and data model for the take-home build. Every diagram maps to a decision (D1–D16) in the plan and a user worry in the brief.</p>
<div class="toc"><a href="#overview">1 Overview</a><a href="#ingest">2 Ingestion</a><a href="#query">3 Question pipeline</a><a href="#data">4 Data model</a><a href="#lifecycle">5 Replace & delete</a><a href="#security">6 Security layers</a><a href="#api">7 API & repo</a></div>

<section id="overview"><div class="kicker">1</div><h2>System overview</h2><p class="sub">Three services on Railway (web, API, Postgres with pgvector) in one project. The browser only ever talks to the Next.js origin; <code>/api/*</code> is proxied to Express so session cookies stay first-party. Embeddings are computed inside the API process, so documents never go to a third party for embedding. Only the few passages retrieved for a question are sent to Groq.</p><div class="panel">${overview}</div></section>

<section id="ingest"><div class="kicker">2</div><h2>Upload and ingestion</h2><p class="sub">Upload returns immediately; a background worker does the slow work. A failed ingest leaves no chunks behind. On server restart, anything still marked <i>processing</i> is re-queued.</p><div class="panel">${ingest}</div>
<div class="cols"><div class="stepc spot"><span style="color:var(--amber)">T</span><div><b>Tables</b>PDF text items are grouped by y-position into rows and joined with " | ". Table chunks never split mid-table and repeat the header row.</div></div><div class="stepc spot"><span style="color:var(--bad)">!</span><div><b>Rejections (specific, not generic)</b>No text layer (scan), password-protected, corrupt, empty, unsupported type, over 10 MB, duplicate content (same sha256).</div></div></div></section>

<section id="query"><div class="kicker">3</div><h2>Question pipeline: refuse rather than guess</h2><p class="sub">The two red/blue exits are the product's main promise. A question is answered only if retrieval looks relevant (cosine + keyword check) <i>and</i> the model's quotes verify against the source chunks. No streaming, because verification needs the full answer (D1).</p><div class="panel">${pipe}</div></section>

<section id="data"><div class="kicker">4</div><h2>Data model</h2><p class="sub">One Postgres holds everything, so deleting a document is a single cascade. <code>message_citations</code> keeps quoted snippets so history stays readable, which is why delete must scrub it explicitly.</p><div class="panel">${erd}</div></section>

<section id="lifecycle"><div class="kicker">5</div><h2>Replace a version · Delete a document</h2><p class="sub">Both are transactions, so users never see a half-state where old and new content can both answer.</p>
<div class="cols"><div><div class="kicker" style="color:var(--violet)">Replace (same filename)</div>
<div style="display:grid;gap:10px;margin-top:10px">${stepCard(1, 'Detect', 'Same user + same name → offer Replace. Same sha256 → "already uploaded".', C.violet)}${stepCard(2, 'Ingest v(n+1) as is_current = false', 'Not searchable yet. Old version keeps answering until the new one is ready.', C.violet)}${stepCard(3, 'Atomic swap (one transaction)', 'Delete old chunks + file, flip is_current on the new version.', C.violet)}${stepCard(4, 'Label history', 'Old answers remain, labelled "from v2". Old quotes stay only in already-saved chat text.', C.violet)}</div></div>
<div><div class="kicker" style="color:var(--bad)">Delete (derived-data inventory, plan §6a)</div>
<div style="display:grid;gap:10px;margin-top:10px">${stepCard(1, 'Authorise', 'Row must belong to the session user, else 404 (no existence leak).', C.bad)}${stepCard(2, 'One transaction', 'Delete document (file, summary, questions, hash) → cascades to chunks, vectors, citations.', C.bad)}${stepCard(3, 'Clear dependent answers', 'Messages that cited it → status "removed", content cleared; titles regenerated.', C.bad)}${stepCard(4, 'Evict + verify', 'Drop queue/cache entries. Test asserts: search empty, no rows, no text left in chat. README notes DB backups.', C.bad)}</div></div></div></section>

<section id="security"><div class="kicker">6</div><h2>Security layers</h2><p class="sub">Privacy is enforced in several places so one mistake does not leak data. The two-user isolation test exercises layers 3 and 4 on every route.</p>
<div style="margin-top:14px">
<div class="layer"><b style="color:var(--cool)">1 · Edge</b><span>Helmet, strict CORS, body/file size caps, per-IP and per-user rate limits on login, upload and chat (also protects the free LLM quota).</span></div>
<div class="layer"><b style="color:var(--indigo)">2 · Authentication</b><span>argon2 password hashes, httpOnly + Secure + SameSite session cookie, random session tokens stored hashed, expiry and logout.</span></div>
<div class="layer"><b style="color:var(--violet)">3 · Authorisation</b><span>One repository layer: every function takes userId first. Routes never build raw queries. Unguessable UUIDs, and 404 (not 403) for foreign IDs to prevent IDOR probing.</span></div>
<div class="layer"><b style="color:var(--good)">4 · Data</b><span>user_id on every table, FK cascades, vector search always filtered by user_id and is_current. Optional Postgres RLS as a second net.</span></div>
<div class="layer"><b style="color:var(--amber)">5 · LLM</b><span>Document text is untrusted: delimited, instructed to be ignored as commands, injection scan flags documents, answers must pass quote verification.</span></div>
<div class="layer"><b style="color:var(--bad)">6 · Hygiene</b><span>Never log document content or keys. .env.example only; secrets in host env vars. Disclose the Groq trade-off at signup (D5).</span></div></div></section>

<section id="api"><div class="kicker">7</div><h2>API surface and repo layout</h2>
<div class="cols"><div class="panel" style="margin-top:0"><table class="api"><tr><th>Endpoint</th><th>Purpose</th></tr>
<tr><td>POST /auth/signup · /login · /logout</td><td>Account + session</td></tr><tr><td>GET /me</td><td>Current user</td></tr>
<tr><td>POST /documents</td><td>Upload (multipart), returns 202</td></tr><tr><td>GET /documents</td><td>Library with status</td></tr>
<tr><td>GET /documents/:id</td><td>Status, summary, questions</td></tr><tr><td>POST /documents/:id/replace</td><td>New version (atomic swap)</td></tr>
<tr><td>DELETE /documents/:id</td><td>Hard delete + scrub</td></tr><tr><td>GET /documents/:id/chunks/:cid</td><td>Source passage for a citation</td></tr>
<tr><td>GET/POST /conversations</td><td>List / create</td></tr><tr><td>POST /conversations/:id/messages</td><td>Ask (full verified answer)</td></tr>
<tr><td>DELETE /conversations/:id</td><td>Delete chat</td></tr></table></div>
<pre>lumen/
├─ apps/
│  ├─ web/            Next.js + Tailwind
│  │  ├─ app/         routes: /, /signup, /app
│  │  ├─ components/  library, chat, sources, dialogs
│  │  └─ styles/      tokens (light-in-the-dark)
│  └─ api/            Express (TypeScript)
│     ├─ routes/      auth, documents, chat
│     ├─ ingest/      parse, tables, chunk, embed, worker
│     ├─ rag/         retrieve, gate, prompt, verify
│     ├─ repo/        user-scoped data access
│     └─ db/          drizzle schema + migrations
├─ packages/shared/   zod schemas + types
├─ docs/              AI_SETUP.md, ai-log/
├─ docker-compose.yml one command: db + api + web
├─ CLAUDE.md
└─ README.md</pre></div></section>
</div><script src="../assets/lumen.js"></script></body></html>`;
writeFileSync(join(root, 'system', 'architecture.html'), html);
console.log('wrote system/architecture.html');
