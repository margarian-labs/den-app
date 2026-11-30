# Den

The repository of Den, a Windows desktop app that wraps Claude Code sessions in one calm window. What it is and how to build it: see `README.md`.

Rules for anyone (and any coding agent) working here:

- Never commit on `main`. Make a branch, do the work there, and open a PR.
- `node tools/gate.mjs full` must print `gate ok` before a merge.
- A new library needs a row in `LIBRARIES.md` and must be at least 14 days old (`tools/lib-age.mjs`).
- No em or en dash characters in any file. Use a plain hyphen.
- Keep test data invented: the user `alex`, path `C:\Users\alex`.
