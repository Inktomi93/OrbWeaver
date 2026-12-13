---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,1,1,1
area: search
plan: search-behavior
---

# The query worker recovers onto the shared worker and the search law matches the code

## What

Bundle of the 0292 review's P3 findings (`reports/code-reviewer/2026-12-11-0292-review.md`). F1: in `packages/server/src/domain/search/verbs/search.ts` the reranker readiness check runs before the owner-scope check, so a chat-scoped `characters` search with rerank during a reranker download answers owner-wide keyword hits instead of `scope_unsupported`. F2: the `queryHolds` set of `createScheduledCache` in `local-light/scheduled-cache.ts` is never cleared when the query worker dies, so the next query reloads the encoder on a fresh worker instead of the warm shared one the header promises. F3: `docs/law/Knowledge-Cluster.md` describes one worker's CPU budget while each worker takes the full `LOCAL_LIGHT_CPU_PERCENT`. F4: the law says every newly bound embed space warms the models, but only the sign-up seed's hook does; the boot sweep and `setBinding` do not. F5: no test reaches the boot warm in `lifecycle.ts`. F7: `semantic-fallback.int.test.ts` copies a production log message.

## Why

The review confirmed each on the code with probes; none leaks another owner's data, but F1 breaks the scope contract and F2 breaks the worker header's promise.

## Done when

F1 answers `scope_unsupported` and F2 falls back to the shared warm worker, each with a red-first test through the composed root; the law states the per-worker CPU budget and which bindings warm; the boot warm has a test; the copied log string is gone.

## Evidence

Filled at landing: what ran and where its output is.
