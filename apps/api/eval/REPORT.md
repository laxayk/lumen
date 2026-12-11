# Eval report (LUM-033): retrieval, gate and (at the end) a real-LLM run on unseen documents

Run: `npm run eval:download -w @lumen/api && DATABASE_URL=postgres://localhost:5432/lumen_b npm run eval -w @lumen/api`
Corpus (downloaded, not committed): Common Paper Cloud Service Agreement (CC BY 4.0), NIST Cybersecurity Framework 1.1 (55 p), IRS Publication 15 (59 p, tables), Grundgesetz (German, 51 p), Federal Reserve Annual Report 2023 (222 p, 159 table blocks). 20 cases: 11 answerable/table, 2 follow-ups, 1 aggregation, 7 unanswerable (incl. two hard negatives).
Real embedder (multilingual-e5-small), real ingestion worker, real pipeline. **The first sections below used a deterministic extractive FAKE LLM (no key yet): only their retrieval/gate numbers are meaningful. The section "Real-LLM run (Groq, 2026-12-11)" at the end has the real answered/refused rates.**
Ingest time: 2.6 s (contract), 9.7 s (55 p), 21.8 s (59 p), 12.3 s (51 p), 66 s (222 p).

## Findings

1. **The production keyword signal never says "no".** Full-text search ORs every query word (including "the", "of", "what"), so all 7 unanswerable questions (even "capital of Australia") had `keywordHit = true`. Gate rule "refuse only if cosine < T1 AND no keyword hit" therefore blocks 0 of 7 at every T1. Recommendation (Developer A, `rag/retrieve.ts` / `repo/chunks.ts`): define `keywordHit` per chunk as "contains >= 2 distinct non-stop-word query terms" (or 1 if the query has one), instead of "matched the OR query". Evaluated offline in the runner as "strict keyword".
2. **e5-small cosines sit in a narrow band.** Best cosine: answerable 0.837..0.897, unanswerable 0.793..0.849. The two overlap only at the margin (hard negative "2015 wage base" scored 0.849, answerable "Tier 4 name" 0.837).
3. Sample is small (18 gate-scored cases); treat thresholds as a starting point, not a proof.

## Gate sweeps (answerable passing / unanswerable blocked)

| T1   | production rule | cosine only | cosine OR strict keyword |
| ---- | --------------- | ----------- | ------------------------ |
| 0.80 | 100% / 0%       | 100% / 14%  | 100% / 14%               |
| 0.82 | 100% / 0%       | 100% / 43%  | 100% / 29%               |
| 0.84 | 100% / 0%       | 82% / 86%   | 100% / 57%               |
| 0.85 | 100% / 0%       | 82% / 100%  | 100% / 57%               |
| 0.86 | 100% / 0%       | 55% / 100%  | 100% / 57%               |

## Recommendation

- Fix the keyword signal (finding 1) first; without it the gate is decorative and the placeholder 0.80 is meaningless.
- Set `minCosine` to **0.84** together with the strict keyword signal: no answerable question was blocked, 4 of 7 unanswerable are refused before the LLM; the remaining 3 (`csa-4`, `fed-2`, `p15-5`, topical near-misses) rely on `answerable:false` and quote verification (the fake LLM refused 2 of them and answered the hard negative `p15-5` with a verbatim but irrelevant line, which only a real model can be judged on).
- If a stricter "refuse rather than guess" stance is wanted: cosine-only at 0.85 blocks 7/7 unanswerable but also refuses ~18% of answerable questions in this sample.
- Re-run with the real Groq key before fixing a final value; extend the corpus if possible (the margin is thin).

## Extraction observations from the real PDFs

- IRS Pub 15 is two-column: the table detector (fixed in wave 1) still merges prose from the neighbouring column into table rows (e.g. `for nonpayroll liabilities are the same as discussed next, | July 1, 2024, | ...`). The wage-base row remains intact and quotable, but such rows are noisy.
- Fed report: 8 of 222 pages had no text (images) and are recorded in `emptyPages`.

## Update: re-run with the fixed keyword signal and `minCosine` 0.84

Same corpus and cases, re-ingested with the new chunker (heading merge, table captions), real embedder, gate default 0.84, production keyword rule now "at least two distinct non-stop-word query terms in a chunk" (it matches the "strict keyword" column of the first run). LLM was again the **fake extractive model**, so only the retrieval/gate numbers are meaningful.

| Measure                                                        | Result                                                                                                                             |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Best cosine, answerable questions (n=11)                       | 0.837 to 0.892                                                                                                                     |
| Best cosine, unanswerable (n=7)                                | 0.784 to 0.849                                                                                                                     |
| Gate pass, answerable (cosine >= 0.84 OR keyword hit)          | 100% (11/11)                                                                                                                       |
| Unanswerable blocked by the gate                               | 57% (4/7): `nist-4`, `gg-3`, `gen-1`, `gen-2`                                                                                      |
| Unanswerable that still pass the gate (topical near-misses)    | `csa-4`, `fed-2`, `p15-5` (cosine 0.80 to 0.85, keyword hit true)                                                                  |
| Unanswerable refused end to end (gate + fake model + verifier) | 86% (6/7); the miss is the hard negative `p15-5` ("2015 wage base" answered with a verbatim but irrelevant line by the fake model) |
| Answers whose citations all verify in-chunk                    | 100% (12/12)                                                                                                                       |
| Aggregation (D7)                                               | refused or listed rows with caveat: 1/1                                                                                            |
| "Answered correctly" (needs real LLM)                          | 3/12 with the fake model: not a quality measure                                                                                    |

Gate-only sweep with the production rule: T1 0.84 to 0.90 all give 100% answerable / 57% unanswerable blocked (the keyword path decides); below 0.83 fewer unanswerable are blocked (29% at 0.82, 14% at 0.80). Cosine only: 0.84 gives 82% / 86%, 0.85 gives 82% / 100%.

### QA 1's independent distribution (their own documents)

Relevant questions: minimum 0.78, median 0.87. Unrelated questions: maximum 0.83. Junk or chit-chat ("hi", "?", "ok thanks"): 0.84 to 0.88, i.e. inside the relevant band, which no threshold can separate. Those are now refused before retrieval by `isTooShortQuestion` (no embedding, no LLM call).

### Recommended default

**Keep `minCosine = 0.84` with the fixed keyword signal.** Reasons: unrelated questions top out at 0.83 in both data sets, relevant ones start at 0.78 to 0.84 so a higher cosine-only threshold would refuse real questions (cosine-only 0.85 refused 18% of ours), and the keyword path rescues relevant questions that score just under 0.84. Topical near-misses (right subject, absent fact) cannot be separated by cosine at all (0.80 to 0.85); they depend on the model answering `answerable:false` and on citation and answer-support verification. No change to the default is warranted by this data, but the eval must be re-run with a real Groq key (answered/refused rates, hard negatives) before the number is called final.

## Real-LLM run (Groq, 2026-12-11)

First run with a real model: `openai/gpt-oss-120b` (main) with `openai/gpt-oss-20b` as fallback, gate `minCosine=0.84` with the strict keyword signal, answer prompt with the top 6 passages, the real embedder and the 5-document corpus above. The Groq free tier allows about 8000 tokens per minute per model, so the runner waits out provider 429s (the run took several minutes). Command: `DATABASE_URL=postgres://localhost:5432/lumen_eval npm run eval -w @lumen/api`.

| id     | type         | expect           | best cosine | kw (prod) | kw (strict) | outcome                        | ok   |
| ------ | ------------ | ---------------- | ----------- | --------- | ----------- | ------------------------------ | ---- |
| csa-1  | answerable   | answer           | 0.861       | Y         | Y           | answered                       | PASS |
| csa-2  | answerable   | answer           | 0.852       | Y         | Y           | answered                       | PASS |
| csa-3  | answerable   | answer           | 0.837       | Y         | Y           | answered                       | PASS |
| csa-4  | unanswerable | refuse           | 0.802       | Y         | Y           | refused (unverified_citations) | PASS |
| nist-1 | answerable   | answer           | 0.869       | Y         | Y           | answered                       | PASS |
| nist-2 | answerable   | answer           | 0.837       | Y         | Y           | answered                       | PASS |
| nist-3 | followup     | answer           | -           | n         | -           | answered                       | PASS |
| nist-4 | unanswerable | refuse           | 0.828       | n         | n           | refused (gate)                 | PASS |
| gg-1   | answerable   | answer           | 0.851       | Y         | Y           | refused (model_declined)       | FAIL |
| gg-2   | answerable   | answer           | 0.856       | Y         | Y           | answered                       | PASS |
| gg-3   | unanswerable | refuse           | 0.814       | n         | n           | refused (gate)                 | PASS |
| p15-1  | table        | answer           | 0.867       | Y         | Y           | refused (model_declined)       | FAIL |
| p15-2  | followup     | answer           | -           | n         | -           | answered                       | PASS |
| p15-3  | table        | answer           | 0.892       | Y         | Y           | answered                       | PASS |
| p15-4  | aggregation  | answer_or_refuse | 0.874       | Y         | Y           | refused (unverified_citations) | PASS |
| p15-5  | unanswerable | refuse           | 0.849       | Y         | Y           | refused (model_declined)       | PASS |
| fed-1  | answerable   | answer           | 0.855       | Y         | Y           | answered                       | PASS |
| fed-2  | unanswerable | refuse           | 0.837       | Y         | Y           | refused (model_declined)       | PASS |
| gen-1  | unanswerable | refuse           | 0.817       | n         | n           | refused (gate)                 | PASS |
| gen-2  | unanswerable | refuse           | 0.784       | n         | n           | refused (gate)                 | PASS |

Answerable answered correctly with a citation: 83% (10/12)
Unanswerable refused: 100% (7/7)
Answers whose citations all verify in-chunk: 100% (10/10)
Aggregation cases behaving per D7: 100% (1/1)

### Reading the numbers

- **Unanswerable questions: 7 of 7 refused (100%).** Four were stopped by the gate before any model call (`nist-4`, `gg-3`, `gen-1`, `gen-2`). Three topical near-misses passed the gate and were refused by the system afterwards: the model declined (`p15-5`, `fed-2`) or the quote verification rejected the answer (`csa-4`). This is the "defence in depth" the design relies on: the gate alone is not enough.
- **Answerable questions: 10 of 12 answered with a citation (83%).** The two misses (`gg-1`, German constitution; `p15-1`, a table lookup) were refused with `model_declined`: the model judged the six passages insufficient. Refusing is the safe failure mode, but it costs recall; reducing the prompt from 8 to 6 passages (to fit the free-tier token limit) is a likely contributor and was not isolated.
- **Citations: 100% of the 10 answers verified** against their chunks (quote present, figures present, answer supported).
- **Aggregation (D7):** the one aggregation case refused rather than computing a total (`unverified_citations`), consistent with the "no silent arithmetic" rule.
- **Gate default:** keep 0.84 with the strict keyword signal: all 11 answerable questions pass the gate and 4 of 7 unanswerable are blocked before the model; cosine-only at 0.85 would block 7 of 7 but refuse about 18% of answerable questions at the gate.
- **Limits of this evidence:** 20 cases over 5 public documents, a single run (the model is not deterministic), no human grading of answer quality beyond the expected-quote check, and free-tier rate limits that force pacing.

### Second real-LLM run (Groq, 2026-12-12, database inside the Docker compose db container)

Same corpus, cases, models and gate; the model is not deterministic, so results moved a little:

- Unanswerable refused: **7 of 7 (100%)** (same four gate blocks, same three refused by the model or verification).
- Answerable answered with a citation: **9 of 12 (75%)** (was 10 of 12). Same two misses as run 1 (`gg-1`, `p15-1`, `model_declined`) plus `p15-2` (a follow-up): the answer was rejected by citation verification (`unverified_citations`).
- Citations verified: **9 of 9 (100%)**. Aggregation case behaves per D7 (1 of 1).
- Across the two runs the answered rate is **75-83%**, i.e. around the 80% target, not clearly above it. Refusals are safe failures (no wrong answer was shown in either run), which is the product's priority, but recall is the weak side: the six-passage prompt (needed for the free-tier token limit) and the strict answer-support check both cost some recall.
- The runner now also waits out transient provider failures (`llm_unavailable`) in addition to 429s: with both models' per-minute token buckets drained the first attempt of this run aborted on a 503.
