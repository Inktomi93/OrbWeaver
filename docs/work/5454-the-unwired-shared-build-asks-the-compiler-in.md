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

Run from the dump of 2ae09ca04e on 68a996a672, every scan but dom (`main-all9` in the claude-b job folder): the build phases cost nothing (the dump loads in 8 s), yet the scan stage took 945 s with 15,069 checker requests and 425 s of server time.

Fetching and decoding are not the lever: a per-file probe (`reports/ds-5454-probe/` in main's checkout) found 489 source-file answers on the wire, and a CPU profile (`reports/ds-5454-cpu/`) puts the duplicate decodes near one percent. The profile's split: the synchronous compiler wait 47%, the garbage collector 21%, the batch runner's stepping 5%.

A per-method probe of the scan stage on 96dd36f489 (DeepSeek, `reports/lanes/2026-12-14-5454-method-cost.md` and `reports/ds-5454-methods/` in main's checkout, patch in `probe.patch`) times each page sent to the compiler by request method; its total is within a few percent of the run's compiler wait:

- `getReferencedSymbolsForNode`: 10,695 asks at 18 ms each, 44% of the stage's compiler time. No plural or cheaper form exists in TypeScript 7.1. One page of 3,176 of them with 1,287 `getPropertyOfType` asks took 130 s. Asked from the shared `Resolver` (`usedSlots`, `referencedMembers` in `tooling/src/unwired/engine/resolve.ts`), `referencesOf` in `tooling/src/unwired/engine/urls.ts`, the params scan's `referencesOf`, the shapes scan's `readersOf` and the codes scan's `referencesOf`. The build already records every member's read and write sites in the graph, so each of these asks that the graph can answer is redundant: check each caller against the graph's role sites first.
- `getPropertyOfType`: 20%, 320,800 asks. The scans' free helpers `propertyNamed`, `propertiesNamed` and `slotProperties` in `tooling/src/unwired/engine/native.ts` bypass `NativeWorld.propertyNamedOf`'s per-type cache.
- `getSymbolAtLocation` 8% and `getTypeAtLocation` 4%: about 620k and 111k single asks, while the plural `getSymbolsAtLocations` and `getTypeAtLocations` carry under one percent of them (5512).
- `getAliasedSymbol`: 7%, no cheaper form; memoize symbol to target per world.
  Order of work: the find-references callers against the graph, then the property cache, then the plural forms.
