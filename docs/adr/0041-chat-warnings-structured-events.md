---
kind: adr
status: active
updated: 2026-12-06
---

# Chat warnings are structured events

## Context

Not recorded in the ledger row.

## Decision

Resolve-chat warnings are a STRUCTURED `warning` ChatEvent (`{kind:"warning", at, code, message}`) emitted into `ChatResult.events` + `onEvent` by all chat runners — never log-only. `WARNING_CODE` (`packages/contracts/src/inference/warnings.ts`) holds EXACTLY the real emit sites (currently `sampling_knob_dropped`, `effort_dropped`, `adaptive_budget_dropped`, `display_dropped`, `verbosity_dropped`, `dynamic_context_demoted` — the object is the truth, not this list) — no speculative codes. A clamp warns too, and names the value that rode (`appliedEffort`, `appliedBudget`, `value`). `resolve-chat.ts` is the ONE home for the `(UserIntent × ModelCapability) → ResolvedChatKnobs` policy — runners consume it, never inline their own. `scripted-override.ts` is the RUNNER_OVERRIDE dev seam (spec injected by entry, never reads env).

A warning never names a control the editor hides: a value whose control no offered route's model takes never reaches the funnel (D68, `statedOnRoutes`). An effort is clamped or dropped by name only where the turn states it, as the user's own. A default effort the model or the house supplies is held to the model's levels unannounced: past either end it moves to the edge level, and in a gap it drops. The route selector does not count it as given up (`statesEffort` in `packages/inference/src/plan/reasoning.ts`).

## Consequences

Not recorded in the ledger row.

## Alternatives rejected

Not recorded in the ledger row.
