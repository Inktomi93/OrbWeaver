---
kind: tooling
status: open
updated: 2026-12-15
priority: P2
challenge: A
scores: 2,2,2,1,2
area: tooling
plan: unwired-tool
---

# The ports census runs on the shared TypeScript 7 build, and the unwired tool loads no TypeScript 6

## What

Owner: the unwired tool must not load TypeScript 6 (deja:97933d8c-900f-4f62-977c-25fff656bf66). Move the ports census (`pnpm unwired ports`, `tooling/src/unwired/ports/`) off its own TypeScript 6 program onto the shared TypeScript 7 build as a `port-members` scan under `all`, and retire the `ports` verb with no alias. The port-ownership lint rules in `tooling/src/eslint/` keep TypeScript 6, because typescript-eslint speaks its API; the decisions both sides share are compiler-free in `tooling/src/floor/shared-facts/port-restatement.ts` (step one, on main).

The native checker has every call the census makes. Code to port: `ports/census.ts`, `plan.ts`, `forgotten-exports.ts`, `doors.ts`, and the producers in `eslint/port-ownership/restated-port.ts` and `foreign-types.ts`, which get native twins. The census's type-flow walk (`joinTypes` and its helpers) and `sameShape` recurse with one checker ask per level, so the port is a breadth-first frontier, one batch per depth level across every flow, never one walk per flow. Passes:

1. Walk every file: port members, aliases, interfaces, property signatures, calls, JSX openings, member reads, flow sites, module statements.
2. Contextual types, symbols and signatures at every site, in one batch.
3. The `joinTypes` frontier, one level per round to `TYPE_FLOW_DEPTH`.
4. Restatement: the `sameShape` frontier to `SHAPE_DEPTH` and the assignability pairs in one batch, judged by `restatementVerdict`.
5. Imports, forgotten exports and the door fact from the build's world.
6. The plan on node facts.
   Each pass reports its rounds and asks on the heartbeat. Then repoint `derive-port-members` and `apply-export-dispositions` to the scan's report (same path and row shape), delete `ports/load.ts` once 5469 is on main, diff the new scan against the TypeScript 6 oracle snapshots under `reports/lanes/cbp23-scratch/oracle/` in the lane worktree, and amend ADR 0357. Map: section "5485 P2 map" of lane A's report `reports/lanes/2026-12-13-cb-p23-tools.md`.

## Why

The census builds a second whole program on the old compiler, against the owner's one-build ruling, and computes port facts the graph's shapes scan also computes. Only the lint rules need TypeScript 6, because typescript-eslint speaks its API.

## Done when

No module under `tooling/src/unwired` imports `typescript`, the census output on the real tree matches its TypeScript 6 output row by row with every difference explained, the `ports` verb is gone, and the port-ownership lint suites pass.

## Evidence

Not done on main at fcec948012: `doors.ts`, `plan.ts`, `forgotten-exports.ts`, `targets.ts` and `census.ts` under `tooling/src/unwired/ports/` still import `typescript`. The merged lane moved the port restatement decisions to compiler-free shared facts (be718af046) and nothing more of this item.
