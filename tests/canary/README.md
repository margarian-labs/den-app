# The Claude Code canary
Installs the named Claude Code version into a scratch folder and runs Den's
window checks (`tests/spikes/claude.mjs`) against it, then compares with
`tests/canary/baseline.json` (written by `installed --baseline`). It fails when
a check that passed in the baseline fails.
    node tests/canary/canary.mjs <version|installed> [--baseline]
Needs `DEN_OUT` (output folder) and `DEN_WORK` (the sessions' folder); `DEN_EXE`
defaults to the debug build, `DEN_PORT` to 9343. The checks run real Haiku turns.
Exit 0: nothing regressed or a baseline was written. Exit 1: a baseline pass
fails. Exit 2: usage or setup error.
