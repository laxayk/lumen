# Lumen design notes

Open `index.html` in a browser for the visual hub. Everything here is static HTML/CSS/JS (no build step, works offline).

- **Regenerate:** `node _build/screens.mjs && node _build/system.mjs && node _build/hub.mjs && _build/shots.sh`
- **Live pages:** move the cursor (spotlight), click citations (passage lights up), press **N** for numbered notes, use the sun icon to toggle theme.
- **Concept:** "light in the dark". Warm amber = grounded in your documents. Cool blue = not in your documents.

## Traceability: user worry -> where the design answers it
| User worry (brief) | Design response |
|---|---|
| Wrong answer worse than none | Refusal is a designed state (05); "Quotes verified" badge; aggregation caveat (04) |
| See where it came from | Citation chips + sources panel lights the passage, doc, version, page (04) |
| Private | Lock badge in the topbar, privacy note at signup (02), "Only you can see this" |
| Newer version | Replace dialog with v2 -> v3 and clear consequences (07) |
| Long PDFs with tables | "Tables detected" pill, table rendering in answers (04), processing progress (06) |
| Written by others | "Instruction-like text found" warning (06), summary tab |
| Delete means gone | Delete dialog lists everything removed (08), toast confirmation |

## Screens
### 01-landing: Landing
![Landing](shots/01-landing.jpg)

1. Plain promise first: answers from your own files, with proof. "Light" is the metaphor and the product (cited passages light up).
2. The hero is the product: a real grounded answer with a citation chip and a "quotes verified" badge, not a stock illustration.
3. Trust signals map to the six user worries: private, cited, deletable, version-safe.
4. Three cards with cursor spotlight borders. Copy speaks to the user quotes in the brief.

### 02-signup: Sign up
![Sign up](shots/02-signup.jpg)

1. Left side repeats the core promise in the user's own words ("wrong answer is worse than no answer").
2. Honest privacy note (decision D5): passages are sent to the LLM provider to write answers. Embeddings stay on our server. Stated at signup, not buried.
3. Single primary action. Email + password only; no OAuth in v1 (documented non-goal).

### 03-workspace-empty: Empty workspace
![Empty workspace](shots/03-workspace-empty.jpg)

1. The orb is the "Lumos" moment: it sits dim and breathing until the first file lands, then ignites.
2. Upload is always one drag away. Accepted types and the size cap are shown up front.
3. Before any document: suggested first steps. After upload these become document-specific questions generated from the summary.
4. Right panel stays calm and explains itself instead of showing a blank void.

### 04-workspace-chat: Workspace: grounded answer
![Workspace: grounded answer](shots/04-workspace-chat.jpg)

1. Library with status pills and version badges. "Tables detected" tells the user their table-heavy PDF was handled as tables. Hover shows Replace / Delete.
2. Scope selector: ask across all documents or pick one. Prevents cross-document confusion and makes versions explicit.
3. A grounded answer glows warm. Citation chips are inline. Footer shows "Quotes verified": the server really checked each quote against the chunk.
4. Clicking a citation lights its passage (highlighted quote, page, section) and dims the other sources. "View in context" expands the text before and after it (replaces a full document viewer, decision D13). This is where the Lumos metaphor meets the core feature.
5. Composer glows on focus. Scope chip repeats what will be searched. No streaming: the answer appears once verified (decision D1).
6. A constant, quiet privacy reminder. The panel icon beside it collapses or reopens the right panel.

### 05-not-found: Not found state
![Not found state](shots/05-not-found.jpg)

1. A refusal is a designed state, not an error: cool, dashed, calm. Users learn at a glance that cool = "not in your documents", warm = grounded.
2. Gives a next step: closest topics found, or a rephrase. Never invents an answer.
3. While a question is processed we show a pulsing orb and plain-language stages. The answer arrives complete (no streaming).
4. Even a refusal is transparent: it shows the closest passages searched and why they were not enough.

### 06-upload-states: Upload and processing states
![Upload and processing states](shots/06-upload-states.jpg)

1. Dragging a file anywhere shows a full-page drop target with the orb glow.
2. Live progress with plain-language steps (reading page N of M, then indexing). The doc cannot be asked about until it is Ready.
3. Failures are specific and honest: a scanned PDF explains why and what is supported, instead of a generic error. No partial data is kept.
4. Injection scan: if a document contains instruction-like text, we flag it so the user knows what is inside files written by others.

### 07-replace-version: Replace version dialog
![Replace version dialog](shots/07-replace-version.jpg)

1. Same filename detected, so we offer a replace instead of silently creating a duplicate. The user sees exactly what changes.
2. The old version is permanently removed once the new one is ready (atomic swap). No window where both answer.
3. States the consequence in plain language, including that earlier answers stay but are labelled with their version.

### 08-delete-confirm: Delete confirmation
![Delete confirmation](shots/08-delete-confirm.jpg)

1. Delete is explicit about everything derived from the document (matches the derived-data inventory in the plan, section 6a).
2. Lists what will be removed, including summary, suggested questions and answers that relied on the document.
3. After deletion the user gets a confirmation. Backups note lives in the README and privacy page.

### 09-mobile: Mobile
![Mobile](shots/09-mobile.jpg)

1. On phones the three panes become three tabs: Chat, Library, Sources. Tapping a citation jumps to Sources with the passage lit.
2. Same warm "grounded" treatment, compact padding.

### 10-light-theme: Light theme
![Light theme](shots/10-light-theme.jpg)

1. Light theme ships too. Same structure; glows soften to tints so contrast stays AA. Toggle in the profile card.
2. Grounded vs refusal colours keep their meaning in both themes (warm amber vs cool blue).

### 11-summary-tab: Summary tab
![Summary tab](shots/11-summary-tab.jpg)

1. The summary is labelled AI-generated and is never used as a source for answers. It is built from a spread of chunks, not just the first page.
2. Directly answers "half my documents were written by other people": shows what the scan found and where, and states that Lumen treats it as plain text and will not follow it.
3. Suggested questions are generated per document. Clicking one asks it, scoped to this document.
4. Only two tabs in v1: Sources and Summary. A full document viewer was cut (D13); "View in context" on source cards covers most of its value.

### 12-panel-collapsed: Sources panel collapsed
![Sources panel collapsed](shots/12-panel-collapsed.jpg)

1. The right panel collapses to a slim rail. Click the rail icon, the topbar panel icon, or press ] to reopen. Below 1280px wide it starts collapsed.
2. Chat gets the extra width. Citations still work: clicking one reopens the panel with that passage lit.
3. Toggle lives in the topbar so it is reachable whether the panel is open or closed.

## Other design files
- `logo.html`: logo (mark, wordmark, favicon), colour tokens, type and motion rules. Source SVGs in `assets/`.
- `system/architecture.html`: overview, ingestion sequence, question pipeline, data model, replace/delete lifecycle, security layers, API and repo layout.
- `assets/lumen.css`: the design tokens and components. Port these tokens into Tailwind config when building the real UI.

## Design decisions (settled)
- **Logo:** keep the "L with a light tip" mark as designed.
- **Right panel:** two tabs only, **Sources** and **Summary** (decision D13). No full document viewer in v1.
- **View in context:** each source card can expand to show the text before and after the cited passage. This replaces the document viewer.
- **Summary tab:** AI-generated overview (labelled, never used as an answer source), main topics, suggested questions, injection-scan result, and document facts.

- **Right panel is collapsible (D16):** topbar icon, rail icon or `]` toggles it. Starts collapsed under 1280px; clicking a citation reopens it. See screen 12.

## Still open
Nothing blocking. Next step: break the build into subtasks.

## Design vs shipped (what changed while building)
The screens above are the design, drawn before the build. The shipped app follows them closely; these are the deliberate differences.
- **Sources panel control.** One control per state: the topbar icon collapses the panel, and once collapsed the rail icon on the right opens it (plus the `]` key). The design showed both icons at once; a tester found two ways to open it confusing.
- **No topbar "more" menu.** An early build had a disabled "..." button; it did nothing, so it was removed.
- **Library cards.** The whole card selects the document (the design only implied the name); Replace and Delete stay as separate icon buttons.
- **Refusal panel.** The shipped panel lists the closest passages with their relevance scores and the cutoff, so a refusal can be inspected ("Show what I searched").
- **Hosting and models.** The system-design page was updated: one Railway project (web, API, Postgres + pgvector) instead of Vercel + Neon, and `gpt-oss-120b` / `gpt-oss-20b` on Groq instead of the llama models.
- **Screenshots** in `shots/` are downscaled JPEGs of the original renders to keep the repository small.
