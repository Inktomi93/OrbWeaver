---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: A
scores: 2,2,1,3,1
area: inference
plan: inference-flow
---

# Let local-light query embeds run ahead of indexer embeds

## What

Local-light prioritizes interactive query embeds over queued indexing batches. An active native inference call still finishes before the query runs. Measure signup and first search separately from live indexing contention.

## Why

A new user's first search right after sign-up stalls for seconds.

## Done when

Interactive query embeds take priority over indexer embeds, and a query embed during a sign-up seed returns in under 500 ms on a measured run.

## Evidence

Owner ruling (deja:bf25abe9-2547-406e-bdac-86038ecedfb0): "sure it can use the extra memory". The dedicated query worker is approved; its header in `packages/inference/src/backends/local-light/worker-cache.ts` records the ruling and the cost.

The local-light worker pool keeps a `query` role beside the shared worker. Query embeds run on it once it holds its own copy of the encoder; until then, and with `LOCAL_LIGHT_QUERY_WORKER=off`, they run on the shared worker ahead of queued indexing batches. An active native call always finishes; it is never interrupted. The query copy loads after the shared load, so the weights download once and a cold first query waits for one load. The composed regression is `tests/inference/backends/local-light/model-cache-kernel.int.test.ts`.

A newly bound embed space and, with `LOCAL_LIGHT_PREFETCH=off`, the boot load the search models into every worker when a finished load left the weights on disk. This warm-up downloads nothing.

`pnpm measure:local-light-query` (`scripts/measure-local-light-query.ts`) runs each scenario in a fresh process on cached q8 jina-clip-v2 weights, production seed-card text and logical CPU 2, three repeats. The page cache was not cleared, and the box carried other lanes' load (1-minute load 4.6 to 26 per run, recorded in each run).

| Measured value | Shared worker | Dedicated query worker |
| - | - | - |
| Warm query embed | 90 to 525 ms | 82 to 355 ms |
| Query embed during active indexing | 8104 to 23044 ms | 148 to 319 ms |
| First query, cached weights, nothing warmed | 2741 to 4713 ms | 2425 to 4232 ms |
| Query embeds during a sign-up seed | 208 to 9425 ms | 120 to 414 ms in two runs; 628 to 1193 ms in one |
| First successful character search after the sign-up seed | 5653 to 11875 ms | 221 to 627 ms |
| Steady process RSS | 2.02 to 2.09 GiB | 3.93 to 4.01 GiB |
| Peak process RSS | 2.11 to 2.15 GiB | 3.95 to 4.39 GiB |

The query worker costs about 1.9 GiB steady and 2.2 GiB peak.

Three more sign-up runs started at a 1-minute load under 6 with about 75 GiB available (`reports/alpha-product-completion/signup-quiet-1/` to `signup-quiet-3/`). With the query worker, every query embed during the seed took 243 to 470 ms, except one at 526 ms: the first query of a run, as the seed started. Per-thread CPU time shows the cause. Over a seed of about 3 s, the server thread, the V8 helper threads and both workers together used CPU time close to the seed's wall time (2.6 to 2.8 s of about 3 to 3.3 s), all on the one pinned CPU. A query needs about 100 ms of CPU, so its wall time is two to five times that. On two CPUs (`signup-two-cpus/`) the same run kept every query at or under 284 ms. Pinned to one CPU, the 500 ms bar holds only while the seed leaves the CPU idle part of the time.

A new account's first embed generation reads as moving until its cards, memory and documents sweeps finish. That window ran from 0 to 16.7 s across the sign-up runs.

Owner ruling (deja:bf25abe9-2547-406e-bdac-86038ecedfb0): "show indexing and do dumb search as fallback", widened to every case where semantic search cannot serve. The person's search no longer refuses in those cases. One decision point in `packages/server/src/domain/search/verbs/search.ts` maps each coded refusal to a cause: `indexing` for a first build, `reindexing` for a model change or a lost connection, `downloading` for a built-in model on its way, and `unavailable` for a failed query embed or no bound model. The header of `packages/server/src/domain/search/substrate/semantic-fallback.ts` records the ruling. The card targets answer keyword matches from the existing card index, tagged with the cause, and the Corpus list shows "Indexing — showing keyword matches for now" or the line for its cause. The list asks again on a timer and turns semantic once the cause clears, with no reload. The other targets refuse with the cause's reason until item 5269 gives them a text match. A chat turn's recall keeps its refusal and degrade. The tests are `tests/server/domain/search/verbs/semantic-fallback.int.test.ts`, `tests/server/entry/boot/local-light-first-use.int.test.ts` and `tests/client/features/discovery/surfaces/corpus-search-fallback.ct.tsx`.

Reports: `reports/alpha-product-completion/query-worker-shared.json`, `reports/alpha-product-completion/query-worker-dedicated.json` and `reports/alpha-product-completion/query-priority-remeasurement.json`.
