---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,2,2
area: inference
plan: model-facts
---

# The tools and sampling axes have no planner, so their spelling still lives in the roles and the backends

## What

The planner inventory in `docs/law/inference-model-facts-detail.md` names `plan/tools.ts` (tool choice is set directly in `roles/chat-request.ts`) and `plan/sampling.ts` (knob order and envelope spelled per wire in `openai-compat/sampling.ts`). Compose wraps the old sites through adapters instead. Build both planners in `packages/inference-next`: pure, candidates or every named reason, wire differences in a `Record<Wire, …>`, and the roles and backends emit only the plan. Source: `reports/code-reviewer/2026-12-04-model-facts-train-4.md` P2-5.

## Why

Two axes still decide their spelling outside a planner, which is the decision 9 defect the rebuild exists to remove.

## Done when

`plan/tools.ts` and `plan/sampling.ts` exist and compose reads them directly; no role or backend chooses a tool choice or a sampler spelling, shown by an `ast-grep` survey with scanned counts; parity holds or each difference is a register entry; each wire spelling is red on revert.

## Evidence

Filled at landing: what ran and where its output is.
