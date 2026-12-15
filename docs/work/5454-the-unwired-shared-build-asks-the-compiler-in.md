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

Run from the dump of 2ae09ca04e on 68a996a672, every scan but dom (`main-all9` in the claude-b job folder): the build phases cost nothing (the dump loads in 8 s), yet the scan stage took 945 s with 15,069 checker requests, 425 s of server time, 3.8 GB received and 77.2M nodes fetched of which 0.94M were materialized, about one in eighty. The program holds 12.2M nodes, so the scans fetch the tree about six times over.

Per-scan counts on a007d34fd2 (`main-all11`), each stepped scan carrying every compiler's fetches over the rounds it asked in, from send through the steps they resumed: about 9,000 source files and the whole 77.2M nodes, near 8,600 nodes a file against the program's average near 1,000. So large files, most likely the lib declaration files, are fetched again and again. It is not a program opened beside the merged one: the scans open only the showcase-plugins author programs, a few files each. It is not a scan's own file read either: `NativeWorld.source` is a map lookup. It does not show inside a round's send (zero there on 081fc25399), which fits a source-file answer decoded lazily when a step first touches it, after the round. The stepped batch also clears the answer memo each time a scan finishes past `LENS_ANSWERS` (`#releaseFinished` in `tooling/src/unwired/engine/native.ts`), which drops the memoized source-file answers with it. Every scan shows near the same count because the scans share most rounds, so the per-scan line cannot name one scan.

Next probe: count each source-file answer by file name across the scan stage (the `getSourceFile` requests and the declaration resolves that bring a file). If the lib files lead and repeat after each memo clear, keep source-file answers out of the cleared memo for the run, or key them by file in a table `releaseAnswers` leaves alone, and measure fetched nodes before and after on the same `--from` run.
