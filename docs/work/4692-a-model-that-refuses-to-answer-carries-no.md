---
kind: bug
status: doing
updated: 2026-12-04
priority: P2
challenge: B
scores: 1,1,2,2,1
area: inference
lane: wire-silence
plan: model-facts
---

# A model that refuses to answer carries no reason: the vendor's block metadata is never read

## What

Google returns `promptFeedback.blockReason` and per-candidate `safetyRatings` when it refuses a generation, and the finish reason can read `content-filter` while the body carries the reason. A scan of `packages/inference` and `packages/contracts` finds none of `promptFeedback`, `safetyRatings`, `blockReason`, `serviceTier` or `continuationToken` — so a blocked turn arrives as an empty answer with nothing saying why, on the one vendor that documented the field. The SDK already carries all of it on the response metadata.

## Why

A refusal with no reason is the failure mode this plan keeps finding: the value is missing, nothing says why, and the surface reports silence. This is the case where the vendor already told us and we threw it away, which is worse than not knowing.

## Done when

A refusal that carries vendor metadata reaches the **turn record** and names what the vendor said — the block reason, the safety categories, a continuation token where one exists — a case feeds a blocked Google response and asserts the named reason rather than an empty answer, and the **user-facing notice states the closed cause** (`provider_refused`) rather than quoting provider prose, because the bus contract forbids prose in a room notice (`contracts/chat/bus.ts:177`). The prose a person can read lives in the record and the explainer; the notice names the cause and where to look.

## Evidence

Filled at landing: what ran and where its output is.
