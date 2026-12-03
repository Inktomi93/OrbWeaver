---
kind: bug
status: open
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,1
area: tests
plan: buddy
---

# The install proof rewinds a shallow clone into a graph no install has

## What

`.github/workflows/install.yml` clones the newest release at depth 1, then fetches the previous release tag at depth 1 and `git reset --hard`s to it. Both commits are shallow roots, so the update's `git pull --ff-only` cannot prove the connection and fails with `fatal: Not possible to fast-forward, aborting.` — the nightly has been red since the tag before the newest stopped being the tag that was released.

Reproduced exactly: a depth-1 clone of `release`, a depth-1 tag fetch, a reset, then fetch + pull reproduces the failure; a depth-1 clone made *at* the previous release, on the `release` branch with the release branch as its upstream, updates cleanly to the newest release with that release's own `update.sh`.

## Why

A real install is a clone made when the older release was the tip, so its shallow boundary is the older commit. The proof built a graph that cannot exist, then reported the product broken for it. That red has been on the weekly for three nights and would have hidden a genuine update regression.

## Done when

The rewind step builds the older install as a depth-1 clone at the previous release on the `release` branch with `origin/release` as its upstream, and the nightly's update runs the release's own `update.sh` to the newest tag; the shallow-clone assertion and the fast-forward assertion still pass.

## Evidence

Filled at landing: what ran and where its output is.
