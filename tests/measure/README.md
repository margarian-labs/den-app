# Measure scripts

`node tools/gate.mjs memory` builds den in release, runs both scripts below, and fails on a breach.
It is not part of `quick`/`full`; it runs before a release. Both open real windows for about two
minutes, so run on a quiet PC.

- `mem.ps1`: opens the baseline page of 6 filled terminals and measures the private working set of
  den.exe and its web view processes. The gate: idle Den with 6 terminals stays under 250 MB.
- `net.ps1`: samples for a minute; den.exe must own no non-loopback connection. Web view traffic does not fail.
