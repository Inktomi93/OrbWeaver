---
kind: bug
status: doing
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: security
lane: wt/agent-a6164f7b4aaab9418
plan: inference-flow
---

# The unmodelled-frame witness scrubs the names it reports

## What

`foldWitnesses` and `unmodelledWarnings` in `packages/inference/src/backends/wire/unmodelled-witness.ts` put a server-chosen frame type or field name into the `unmodelled_wire_field` warning key and the `provider.unmodelled_wire_field` log line with no scrub; the task-seam scrub covers the turn error only. `servedTierWarning` in `wire/served-tier.ts` carries server text into a warning the same way. Fold these sites into the scrubbed-text brand of 5312 if that lands first. Sources: `reports/lanes/2026-12-11-sl13-secret-leaks.md` draft 1, `reports/security/2026-12-11-sl13-review.md`.

## Why

An echoing server can name a frame after the user's key, and the warning reaches the client and the log ring.

## Done when

A `/responses` tape with a keyed frame type that carries content, and a served-tier reply that echoes the key, show no key in the turn's warning events or in the root log ring, red first.

## Evidence

Filled at landing: what ran and where its output is.
