---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
lane: wt/agent-a574d81281ba09353
plan: model-facts
---

# Structured vehicle consumers, the permission order and the drop table are total over their unions

## What

`plan/target.ts` `structuredTargetOf` is the only place that decides a structured vehicle. Recon found no disagreement (`reports/inference-crunch/recon-5056.md`). The gaps are in the consumers and the lists around it:

- Replace the `=== "response-format"` splits with one mapped table over `StructuredVehicle`. Give `forced-tool` and `offered-tool` their own rows. The splits are at:
  - `plan/structured.ts`
  - `plan/reply.ts`
  - `backends/language-model/options.ts`
  - `backends/anthropic-messages/chat.ts` (`anthropicStructuredOptions`)
  - `backends/openai-compat/responses.ts`
  - `backends/openai-compat/chat-shapes.ts`
  - the preview in `plan/compose.ts`
- Derive `FALLBACK_PERMISSIONS` from `PERMISSION_TRAITS` (`plan/compose.ts`). Delete the `?? PERMISSIONS["every-carrier"]` fallback, which cannot be reached.
- Make `STATED_DROPS` total over the warning codes, with an explicit non-drop entry for each code outside it. Keep its membership as it is today.
- In `plan/turns.ts`, `stampedTurns` re-dispatches only `continue-final-message` and `prefix-flag`. Move those two into entries of the existing total `TURN_PLANNERS`. Keep the shared guards ahead of the dispatch. `deliver` and `none` share one entry.
- Fix ADR 0301's stale cite: `structured/plan.ts` is now `plan/structured.ts`.

## Why

A new structured vehicle compiles at every consumer except the exhaustive preview switch, and falls silently into the tool branch. The two permission lists agree only because they are kept in step by hand. A new drop-like warning code is not considered a drop.

## Done when

- Each of these plants fails `tsc` at every reader of its table: a new `StructuredVehicle` member, a new warning code, and a reordered or added permission.
- `tests/inference/plan/compose.int.test.ts`, `plan-presence.int.test.ts` and `turns.int.test.ts` pass unchanged.
- `rg` finds no `=== "response-format"` outside the table.

## Evidence

Filled at landing: what ran and where its output is.
