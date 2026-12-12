---
kind: bug
status: done
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
evidence: 23743826bf
---

# forget(undefined) clears the lexicon memory but leaves the snapshot store against its contract

## What

`openai-compat/tokens.ts` forget takes the all-servers branch (undefined base url) by deleting held keys but calls `snapshotStore.deletePrefix` only when a prefix exists, while `contract.ts` promises forgetting happens "in memory and in the store". A probe with the real createTokenLexicon and a counting stub showed the word coming back undialled after forget(undefined) (store keys unchanged, refetch counted), with a control proving the baseUrl branch does reach the store. Refuted at external validation: the one live undefined-passing caller — endpoint refresh — deletes the whole endpoint store prefix immediately before the call, so the effect cannot surface. See Evidence.

## Why

A half-kept promise on a declared door — except the composition that owns the door already pays the store half, so the promise holds in practice and fails only as documentation.

## Done when

Closed at validation: nothing to build. Optional residue if the owner wants it — one TSDoc line on contract.ts stating that the all-servers store half belongs to the caller's endpoint-prefix delete (the draft-13c class: a documentation imprecision, not a work item).

## Evidence

Refuted at pin `1fb8518ad0` by `reports/code-reviewer/2026-12-10-blind-iter1-validate-board.md` §5226: `createCatalogMirrors` in `catalog-mirrors.ts` runs `deletePrefix(ENDPOINT_CATALOG_PREFIX)` before `forget(undefined)`, and every token key sits under that prefix (`catalog-keys.ts`). Composed probe through `catalogs.refresh`: before=1, after=0; hosted-provider control=1. The proposed `deletePrefix("")` throws (`kv.ts`) and `SnapshotStore` has no enumerate verb (`SnapshotStore` in `runtime.ts`). The lane's producer miss: `rg .forget(` judged argument TEXT and missed the `string | undefined` parameter (`createCatalogMirrors` in `catalog-mirrors.ts`).
