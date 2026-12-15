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

Run from the dump of 2ae09ca04e on 68a996a672, every scan but dom (`main-all9` in the claude-b job folder): the build phases cost nothing (the dump loads in 8 s), yet the scan stage took 945 s with 15,069 checker requests, 425 s of server time and 3.8 GB received.

A per-file probe on the same `--from` run (DeepSeek, `reports/ds-5454-probe/` in main's checkout) counts what crossed the wire: 489 source-file answers, no file more than twice. The 77.2M nodes the compiler's timing reports are decodes, one per pending step that waits on a source-file answer in its round. A CPU profile of the Node process on ce4b2bfc96 (`reports/ds-5454-cpu/`, through `pnpm --config.node-options="--cpu-prof"`, since the CLI refuses `--profile=cpu` with `--from`) puts those decodes at about one percent of the run: `sourceFileResponseToUint8Array` and the `RemoteSourceFile` constructor chain together near 9 s of 882 s. So fetching or decoding less is not the lever for the scan stage.

Where the scan stage's time goes (self time, same profile): `read`, the synchronous wait on the compiler, 47%; the garbage collector 21%; `run`, the batch runner's stepping, 5%; `requestKey` 2%; `spawnSync` 1.6%; then `originsOf`, `#levelHomes`, `relatedTypes` and `ridersByType` near 1% each. Next: which request methods carry the server time. Group the server time by request method across the scan stage, from the compiler's recent-request history or a count in `#send`, then cut the costliest by asking less or in cheaper forms (5512). The garbage share points at the answer memo and the received bytes (5514).
