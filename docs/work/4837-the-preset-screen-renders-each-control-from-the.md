---
kind: work
status: blocked
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,1,2,2
area: preset
blocked: on 4830
plan: model-facts
---

# The preset screen renders each control from the composed plan and the control registry

## What

Owner asked "what lends itself to dynamically feeding the preset screen and its various tabs with supported stuff" (deja:46c4a72e-b143-4127-90fd-269d7193fc55). The params deck decides which controls to show from the capability's ranges (`packages/client/src/features/preset/lib/capability-panel-model.ts`, `packages/client/src/features/preset/lib/chat-capability.ts`), so a knob the capability states but the route drops still renders. Extend `preset.resolveEffective` (`packages/server/src/domain/preset/verbs/resolve-effective.ts`) to run compose against the resolved route and return each axis's result keyed by the closed axis tuple: carried with its spelling, or refused with a typed reason code. Each tab renders from the `PRESET_CONTROLS` registry of 3741 and that result; a refused control shows its reason through a total record from reason code to copy, and a fact's source and cite come from the leaf's facts keyed by its tuple.

## Why

The screen should show what the next turn can carry on this route, from the same planners the turn runs, so a new axis, control or reason fails `tsc` until the screen handles it.

## Done when

A control the connection cannot carry on any offered route is omitted from every tab, never disabled or marked (D68, `.claude/rules/ui-and-client.md` "Empty, disabled and degraded states"); on an `auto` connection a control shows when any offered route carries it, because the selector sends the turn to that route (owner ruling, deja:46c4a72e-b143-4127-90fd-269d7193fc55), with a case for DeepSeek's reasoning seed carried only by its `/beta` chat route; the omission follows the composed plan (`presetAxesOf`) and the control registry, with a CT case for a vLLM row that carries its own-server samplers on chat-completions and a hosted route that refuses them; a new axis, registry entry or reason code without a client case fails `tsc`; no client file re-derives carriage from capability ranges.

## Evidence

Filled at landing: what ran and where its output is.
