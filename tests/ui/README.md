# UI check tools

Build first: `cd ui && node build.mjs`. Needs Node 24 and Edge; no Rust. The fake core is `ui/dev/fake-core.ts`, scenarios in `ui/dev/fixtures/`.

- Screenshot: `node tests/ui/shot.mjs <scenario> [--out dir] [--size 1600x1000] [--url file-or-path?query] [--ready "js"] [--name file]`
  Scenarios: rest, needs, askq, askmulti, empty, asleep, ended, error, many, reload, nostatus, fail, slow. Prints `{ scenario, file, errors }`; exit 1 on errors or ready timeout.
- Style compare with the mockup: `node tests/ui/style-diff.mjs --mock "<mockup.html>?<query>" --app <scenario> --sel ".a,.b" [--props "font-size,color"] [--size 1600x1000]`
  Prints a table of differences; exit 1 on a difference (a missing selector counts).
- In the page, `window.fake` has `calls`, `emit(event)`, `state()`. The page should set `window.denReady = true` when drawn.
- The mockup is zoomed 1.15 (`.v17`); measured sizes may need that factor.
