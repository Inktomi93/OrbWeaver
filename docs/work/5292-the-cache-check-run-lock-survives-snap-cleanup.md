---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
---

# The cache-check run lock survives snap cleanup and a crashed holder, and a stop mid-raise undoes it

## What

From the if11 security review. Snap's orphan-folder cleanup (`tooling/src/snap/ops/stage-probe.ts`, `tooling/src/snap/lib/stage-plan.ts`) deletes a held `cache-check-band` lock and the older `bands.lock`, letting a second run in; with a zero wait, the first run after a crash breaks the dead lock but still exits 2 (`tooling/src/floor/process/dir-lock.ts`); a Ctrl-C while the cap raise or any create-then-register step in `prepareRoute` is in flight exits with the change applied and nothing to undo it (`tooling/src/cache-check/ops/run.ts`).

## Why

Each one can leave a stage in a raised or shared state the next run inherits (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

Snap cleanup keeps a held lock, a run after a crash proceeds once the dead lock is broken, and a stop during any create-then-register step undoes it, each proven by a tooling test red first.

## Evidence

Filled at landing: what ran and where its output is.
