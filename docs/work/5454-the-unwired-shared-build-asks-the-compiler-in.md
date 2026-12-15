---
kind: tooling
status: doing
updated: 2026-12-15
priority: P1
challenge: A
scores: 3,2,2,2,2
area: tooling
lane: wt/agent-a3320e80833efcaef
blocked: on 5513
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

Run from the dump of 2ae09ca04e on 68a996a672, every scan but dom (`main-all9` in the claude-b job folder): the build phases cost nothing (the dump loads in 8 s), yet the scan stage took 945 s with 15,069 checker requests, 425 s of server time, 3.8 GB received and 77.2M nodes fetched of which 0.94M were materialized, about one in eighty. The program holds 12.2M nodes, so the scans fetch the tree about six times over. The planted scan tree in `tests/tooling/unwired/_lens-cost.ts` does not reproduce it: a fresh build and a `--from` run each fetch eleven nodes in the scan stage, at one copy and at eight. So the refetch comes from something only the real tree has. The apart programs the scans open (the showcase-plugins author configs, on the profile's compiler-peak line) are the first suspect. Name the scan with 5505's per-scan counters before writing its growth test.
