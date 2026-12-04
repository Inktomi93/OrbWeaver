---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,2,3,2
area: inference
plan: model-facts
---

# Reasoning and turns get planners of their own, and the backends stop spelling them

## What

Structured output, cache, sampling and imaging already follow one plan/send split: a pure planner returns the one request this route can carry or every reason it cannot, provider differences are wire-level tables and features data, and the backend sends the plan. Reasoning and request shape have no planner. The policy is not in the backend either: `applied-effort` is an eighteen-line read-back, and the reasoning decisions live in `funnel/resolve-chat.ts` (`effectiveEffort`, `resolveEffort`, `clampMandatoryEffort`, and the wire-keyed `WIRES_ADDING_THINKING_BUDGET`), with the turn spellings in the history builders.

## Why

Every axis without a planner becomes a place a new provider adds a branch. Reasoning and turns are the two the shape catalogues found leaking, and the funnel half is the half that decides, so a planner that only clears the backends moves nothing.

## Done when

A reasoning planner and a request-shape planner each return **their candidate spellings, each tagged as what the ask demanded or a fallback, or every named reason the route can carry none**; the candidates are typed per axis against a closed `as const` tuple so a new axis or wire fails `tsc`; `plan/compose.ts` enumerates the combinations, filters them through the conflict table as data, picks the best survivor by a fixed priority list with a deterministic tie-break, and refuses naming the colliding axes when none survives — never a fixed order, because order would decide the outcome. The reasoning planner owns the funnel policy as well as the backend spelling and `applied-effort` keeps only a read-back; **the turns planner owns provider-owned replay** — reasoning items re-sent with their stored item id, provider-executed tool items re-sent verbatim — and the prefill-versus-thinking conflict is a conflict-table row rather than an unguarded trailing assistant message; every fallback the chosen combination implies lands as a warning with a payload; the backends contain no per-provider reasoning or turn spelling; cases pin each wire's mapping, a refusal, and the enumeration property.

## Evidence

Filled at landing: what ran and where its output is.
