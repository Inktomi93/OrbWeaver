---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: live-harness
plan: buddy
---

# Live lanes share one exclusive model group with no slot, so one lane's warm spoils another's run

## What

llama-swap serves one exclusive group: requesting a model evicts whatever is resident. The live rig, unpinned, resolves the root `/v1/models` list's first id — on this box `qwen3.8-27b` — so a sibling lane that warms the 'first' model silently swaps a running lane out.

Measured twice today: the scorecard's local case 3 ran a 300-second build budget against **no model** (`calls: none`) after a sibling requested 27b (llama-swap log: 27b health check 14:48:31, flash-next reloaded 14:49:58-14:54), and the earlier rerun lost its lane between cases the same way.

Every other shared resource here has a host-wide slot (`host-slots.ts`: CT runners, mutation, browsers); the engine does not.

## Why

A live run that measures nothing looks exactly like a model that failed, which is the one thing the host-fact rule exists to prevent. Two lanes running live is normal, so the spoilage is not an edge case.

## Done when

A live lane takes an engine slot (the existing host-slot mechanism, or a model pin plus a lease) before it may warm or request a model, the rig never resolves a model from the root list when the caller names one, and a case that loses its lane mid-run fails as 'spoiled by a swap' rather than as a model verdict.

## Evidence

Exact cause found by the settings lane: `tests/e2e/support/global-setup.ts:128` seeds the e2e local-engine row through `engineConnectionInput()` with no model pin, and `trpc.ts:348` asks `:8703/v1/models` server-side at EVERY live boot, taking the list's first id (`qwen3.8-27b` on this box) and binding Chat+Utility to it.

That means any live stack — hosted or local, any lane — evicts whatever model is resident. Measured today: four boots from one lane (setups 21:59, 22:00:50, 22:02:40, 22:05:40 UTC) each bound 27b, and the scorecard's own hosted boots did the same; the 22:10:51 `GET /v1/models` + `POST /v1/chat/completions` through llama-swap is a stack boot, not a person.

The fix is in the harness: seed that row with the model the stack will use (`E2E_BUDDY_SCORECARD_MODEL` when set, else an explicit local-model env), never the list's first id, and keep the case-level pin as well.
