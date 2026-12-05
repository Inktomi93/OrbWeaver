---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# The rebuilt inference package still carries the old package's type casts

## What

The plan's shortcut table makes `as` where a cast would be part of every stage's done search, and requires it empty. The adopted package still holds the casts ast-grep `$A as $T` finds over `packages/inference/src`, almost all ported unchanged: the three advertised-tier casts in `capability/synthesize.ts` (the evidence union is not narrowed by kind), `resolved as Resolved<T>` in `roles/role-clients.ts`, `[] as never[]` and `[] as string[]` in the agent-sdk translator, `width as number` in `catalog/endpoint.ts`, the `ModelMemo` cast in `backends/local-light/model-cache.ts`, the session store cast, JSON reads cast to `Record<string, unknown>` instead of parsed (type law 1), the Anthropic extras key casts and the rest. Replace each with a narrowing type, a discriminated union, a `satisfies`, a zod parse at the boundary or a typed constructor; keep one only where it is the boundary itself, recorded in `UNSAFE_CAST_HOMES` with its reason.

## Why

Each cast is a place the compiler stops checking, and the rebuild was meant to remove them rather than port them.

## Done when

ast-grep `$A as $T` over `packages/inference/src` returns only `as const` and casts recorded in `UNSAFE_CAST_HOMES` with a reason, typecheck and the inference suites pass, and the report lists each removed cast with what replaced it.

## Evidence

Filled at landing: what ran and where its output is.
