---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,0,1,1
area: server
lane: wt/agent-ae325f8b8950396ab
plan: custom-endpoints
---

# Surviving declared-params mutants die

## What

Some mutants in `packages/server/src/domain/connection/substrate/declared-params.ts` survive under the declared-params int and contract suites:

- the `ownerText` owner words per owner kind;
- the `case "wire"` conditional;
- the sampler-key refusal's truncation of a long key.

Assert the owner kind through a code or detail field, not the copy. Assert that a key past `MAX_PARAM_KEY_LENGTH` is quoted truncated and that a key at the bound is quoted whole.

## Why

Found while closing 5094. These branches can change with no test noticing.

## Done when

A full-file `pnpm test:mutation` on `declared-params.ts` shows no survivors outside copy text.

## Evidence

Filled at landing: what ran and where its output is.
