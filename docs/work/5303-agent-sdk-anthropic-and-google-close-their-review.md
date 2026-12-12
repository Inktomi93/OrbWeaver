---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Agent-sdk, Anthropic and Google close their review P3s and lockstep hazards

## What

Every P3 finding and lockstep hazard in `reports/code-reviewer/2026-12-11-inference-read-4-agent-sdk-anthropic-google.md`: Google dropping output tokens on grounded replies in `google/usage.ts`, an unmountable agent-sdk terminal tool set reported as an empty set, stale seed-frame law in `Tier-3b-Providers.md`, the unrooted path cite in `contracts/src/preset/index.ts`, the duplicate image mime table, the schema converter's subset untied to the plan's schema rules, the untested runtime-breakpoint assumption (count `cache_control` in the captured bodies), and the hand-copied tool denylist and SDK event lists.

## Why

Grounded Google replies record no output cost, and a runtime change to its own breakpoints would refuse every pinned agent-sdk turn with no test going red.

## Done when

Each finding in that report is fixed or ruled with a reason here, and the captured agent-sdk bodies assert the breakpoint count.

## Evidence

Filled at landing: what ran and where its output is.
