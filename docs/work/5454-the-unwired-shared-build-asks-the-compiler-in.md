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

Batch 5 (DeepSeek, `reports/lanes/2026-12-14-5454-refs-from-graph.md` in main's checkout) swapped five find-references callers to the graph's role sites: shapes `readersOf`, the `Resolver`'s `usedSlots`, params `referencesOf`, the URL reach in `tooling/src/unwired/engine/urls.ts`, and codes `referencesOf`. Each passed a planted parity test, and together they cut find-references from 10,695 asks to 3,849 and the scan stage's compiler time by more than half. But every swap changed real-tree answers beyond timing (member rows in fields and graph, four function rows and two function plans in shapes), so all five were reverted. The branch `wt/ds-5454-refs-from-graph` keeps only four parity test files. For these callers the graph's role sites do not equal find-references: they ask about functions, variables and parameters, whose references the graph does not map in full, while `graph-census` checks only member references. `referencedMembers` was not swapped (the graph cannot answer it).

Next: take one caller (params is the smallest), diff its changed rows against find-references, name each reference shape the graph lacks, and teach the graph those shapes before retrying that swap.

Earlier measurements: a per-method probe of the scan stage (`reports/lanes/2026-12-14-5454-method-cost.md`) put `getReferencedSymbolsForNode` at 44% of its compiler time, `getPropertyOfType` 20% (the scans' free helpers bypass `NativeWorld.propertyNamedOf`'s cache), single `getSymbolAtLocation` and `getTypeAtLocation` asks 11.5% with plural forms unused, and `getAliasedSymbol` 7%. Fetching and decoding are near one percent of the run (`reports/ds-5454-probe/`, `reports/ds-5454-cpu/`).
