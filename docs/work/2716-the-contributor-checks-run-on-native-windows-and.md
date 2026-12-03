---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 3,2,0,3,2
area: tooling
lane: eslint-parts
plan: cross-platform
---

# The contributor checks run on native Windows and macOS: the lint config loads and two tooling tests hold

## What

The contributor workflow fails on Windows and macOS for reasons that are about the operating system, and it has been red for weeks so nobody read them. On Windows every part of `scripts/eslint-parts.ts` dies at config load: ESLint refuses a config entry whose `files` list is empty. The likely source is a file list the config computes at load, such as `listSlotSurfacePaths` in `tooling/src/eslint/ui-classes/list-slots.ts` spread into `eslint.config.ts`, which finds nothing when paths carry the other separator. `tests/tooling/stack/ops/prod-support.test.ts` expects the Linux error code when a pidfile path is a directory; Windows and macOS answer with a different code. `tests/tooling/floor/process/incarnation.int.test.ts` times out on Windows in the case that stops a live child. Evidence: the contributor run on the pushed main, jobs for Windows and macOS.

## Why

The README promises the contributor commands run natively on macOS and Windows, and no ESLint rule runs at all on Windows today.

## Done when

`pnpm lint:eslint:parts` loads its config and lints on Windows, with every computed file list built from separator-neutral paths and a test that fails when one comes back empty. The pidfile test asserts the behaviour on each system without naming one system's error code. The incarnation case passes on Windows or its cause is found and fixed. The contributor workflow is green on both systems.

## Evidence

Read the weekly's failures from the runner logs: the newest red is `orb/no-role-comparison` at `packages/kit/src/regex/index.ts:98` on both macOS and Windows, and that file lints clean on main (fixed by `e7bfddf370`), so it is the release being behind main, not a platform defect.

The two earlier cancellations hit the job's three-hour cap while the Home capture's Vite loads were taking about two minutes per module (the runner was under memory pressure); the job cap is now six hours, and the capture's cost is its own item.

What remains unverifiable from this box: the Windows config-load failure in the eslint parts and the two OS-specific tooling cases. It still needs a run on native Windows and macOS, so it stays blocked on the owner.
