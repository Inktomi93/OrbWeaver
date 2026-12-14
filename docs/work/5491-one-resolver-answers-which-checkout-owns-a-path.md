---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,2,1,1
area: tooling
plan: unwired-code
---

# One resolver answers which checkout owns a path, and the hook and plugin code is judged

## What

Replace the separate answers to which checkout owns a path with one shared resolver, modelled on `.claude/hooks/biome-check.mjs`: registered worktree list, deepest root, realpath and a nested-repo check. Copies: `codegraph-project.mjs`, `scripts/worktree-bootstrap.sh`, `scripts/worktree-codegraph-index.sh`, `scripts/worktree-cleanup.sh`, `.claude/hooks/worktree-setup.sh`, `scripts/prepare.ts`, `scripts/lint-changed.ts`, `tooling/src/floor/process/operator-keys.ts`, `tooling/src/floor/testing/working-tree-guard.ts`, `tooling/src/snap/lib/stage-plan.ts` and `tooling/src/snap/ops/stage-git.ts`. `stage-git.ts` `addWorktree` removes a directory with no ownership check; guard it. Bring `.claude/marketplace/plugins/orb-guard/hooks/` into a judged population, since no tool checks it for dead exports today, and derive the Biome hook's extension list from the Biome config. Evidence: `reports/scout/2026-12-14-sf5-entry-points.md`.

## Why

The resolvers disagree on symlinks, unregistered checkouts and separate git dirs, and one deletes a directory it has not proven it owns.

## Done when

Every listed caller uses the shared resolver or states why it cannot, `addWorktree` refuses a directory that is not its stage worktree with a test, and the orb-guard hook modules are inside a knip workspace.

## Evidence

Filled at landing: what ran and where its output is.
