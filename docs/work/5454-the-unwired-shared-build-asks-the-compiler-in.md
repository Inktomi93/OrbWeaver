---
kind: tooling
status: open
updated: 2026-12-15
priority: P1
challenge: A
scores: 3,2,2,2,2
area: tooling
plan: unwired-tool
---

# The unwired shared build asks the compiler in bulk, pass by pass across the tree

## What

The shared build behind every `pnpm unwired` scan spends its walk phase in about two million small compiler rounds of about five requests each, because dependent chains take one round per hop and the walk batches per file or small chunk. It also fetches whole source-file trees over the IPC and uses about one node in a hundred. Each pass asks one hop for every node in the tree at once through the TypeScript 7.1 plural methods (`getSymbolsAtLocations`, `getTypeAtLocations`, `getTypesOfSymbols` and the position forms), and fetches only what it reads.

## Why

A whole-tree run takes close to an hour, most of it in this walk, and the owner calls the tool the lifeblood of codemods.

## Done when

The real-tree walk phase drops from about seventeen minutes to about two, with rounds in the thousands, graph output byte-identical or every difference explained, and a request bound in `tests/tooling/unwired/lens-cost.int.test.ts` red before the change.

## Evidence

Run from the dump of 2ae09ca04e on 68a996a672, every scan but dom (`main-all9` in the claude-b job folder): the build phases cost nothing (the dump loads in 8 s), yet the scan stage took 945 s with 15,069 checker requests, 425 s of server time, 3.8 GB received and 77.2M nodes counted fetched of which 0.94M were materialized.

A per-file probe on the same `--from` run (DeepSeek, `reports/ds-5454-probe/` in main's checkout, patch in `probe.patch` there) counts what crossed the wire: 489 source-file answers, no file more than twice, 1.76M nodes. The 8,964 source files and 77.2M nodes the compiler's timing reports are decodes, not fetches. Source-file answers are in `BINARY_ANSWERS` in `tooling/src/unwired/engine/native.ts`, so `#send` keeps them out of the memo and no memo clear touches them. `#roundsOf` hands one raw answer to every pending request of its key in the round, and each pending declaration resolve decodes it into its own `RemoteSourceFile`, which the timing counts again: 8,475 duplicate decodes. Keeping answers across memo clears would save at most 46 wire fetches. The lever is one decode per source-file answer per round, shared by every pending step that asked for it, or fewer duplicate declaration resolves. Measure the scan stage's Node time and heap before and after on the same `--from` run.
