# Demo video script (about 3 minutes)

Use the deployed app (https://lumen-web.up.railway.app) with the demo account (see the owner's notes; do not show the password on screen). Have one PDF with tables and one hostile file (`apps/api/test-fixtures/`) ready. Free Groq limits: ask one question at a time, wait for each answer.

1. **Hook (0:00 to 0:20).** "A wrong answer is worse than no answer. Lumen answers only from your documents, shows the proof, and refuses when it cannot." Show the landing page.
2. **Upload and tables (0:20 to 0:50).** Drop the PDF. Point at "Tables detected" and the page count. Open the Summary tab: labelled AI-generated, never used as a source.
3. **A grounded answer (0:50 to 1:25).** Click a suggested question. Show the answer with its numbered citation and the "Quotes verified" badge. Click the citation: the exact passage lights up in the Sources panel with document, version and page.
4. **A refusal (1:25 to 1:50).** Ask something the document does not contain. Show the cool-blue refusal, then "Show what I searched" (closest passages and their scores).
5. **Documents written by others (1:50 to 2:10).** Upload the hostile file: the "instruction-like text found" warning. Ask a question: it is not obeyed.
6. **Versions and delete (2:10 to 2:35).** Replace a document with a new version (old content stops answering). Delete one: the dialog lists everything removed, and the answer that cited it turns into "source removed".
7. **The decision I defend hardest (2:35 to 3:00): refuse rather than guess.** Every answer is verified before it is shown (quotes must appear verbatim in the cited passage, figures and links must come from it), so nothing streams. The cost is real: a few correct answers are refused (the relevance cutoff of 0.84 and strict quote matching; we found and fixed two such causes on the live demo, and the README lists the rest). I chose that on purpose, because for contracts and reports one confident wrong answer destroys trust, while a refusal costs the user one rephrased question. Point to the README risks section, the design pages at `/design`, and the process folder `docs/process/`.
