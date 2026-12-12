# Final-hours checklist (state on 2026-12-12)

| Item | State |
|---|---|
| Repo with readable commit history | Done: 180 commits, all authored by the owner, Conventional Commits, `main` = `develop` |
| Secret scan of the full history | Done: no key patterns in any added line of any ref; the Groq key is in no commit or tracked file; only `.env.example` is tracked |
| Authorship check | Done: one author, one committer, no `Co-Authored-By` or "Generated with" lines |
| A way to run it | Done: deployed at https://lumen-web.up.railway.app and `docker compose up` (fresh clone verified) |
| README with run / how it works / decisions / not built / risks | Done |
| AI setup file and the "AI was wrong" story | Done: `docs/AI_SETUP.md`, `docs/ai-log/` |
| Demo video recorded and linked, ending with the one decision defended | Open: script in `demo-script.md`; the owner records it and adds the link to the README |
| Reply on the hiring contact's email thread with repo, URL and video link | Open: sent by the owner |
| Repo visible to the reviewers | Open: the GitHub repo is private; make it public or invite the reviewers before sending |
| Test accounts in the production database | Open: the demo account stays until after the review; throwaway accounts (`iso-*`, `qa-*`, `deploy-check-*`, `fresh-*`) can be deleted |
