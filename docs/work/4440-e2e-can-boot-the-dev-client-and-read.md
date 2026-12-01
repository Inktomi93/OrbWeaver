---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,1,2,1,2
area: tooling
plan: buddy
---

# E2E can boot the dev client and read the \_\_orb bridge

## What

The e2e harness boots the built prod client through CLIENT_DIST_DIR, and that bundle has no dev bridge by design: packages/client/src/lib/surface-flow\.ts asserts `"__orb" in globalThis === false`. A spec therefore cannot read live console errors, failed queries, renders or the progress bus while it drives the Den; today the only way to interrogate a build is to drive the app by hand. Add an opt-in `E2E_DEV_CLIENT=1` that starts the client's Vite dev server, points the app at it, and leaves the prod bundle as the default so every existing suite keeps proving what ships.

## Why

The buddy UAT has to see what the Den actually rendered and what the console threw mid-build, and most e2e runs must still beat on the prod bundle.

## Done when

With the switch off the harness boots the prod bundle and `__orb` is absent; with `E2E_DEV_CLIENT=1` the dev server serves the client, `__orb` is present, and a spec reads `consoleErrors` and runs a `queries` read through it; a Node test covers the mode decision and the config keeps prod as the default; typecheck and lint pass.

## Evidence

Filled at landing: what ran and where its output is.
