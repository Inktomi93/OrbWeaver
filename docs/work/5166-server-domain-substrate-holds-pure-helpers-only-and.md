---
kind: work
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,2
area: server
plan: package-and-domain-layering
---

# Server domain substrate holds pure helpers only, and subsystem mediation lives at the feature root

## What

Move `chat/substrate/assembly-access.ts`, `chat/substrate/turn-access.ts`, `automation/substrate/run-now.ts` and the `credentials/substrate/health-throttle.ts` subsystem reach to the feature's construction slot (`context.ts`, as chat does for `memory/`). Amend Core-0 §4 and the `domain-substrate-mediates-subsystems` and `domain-no-cross-subsystem` rules so the mediator slot is not `substrate/`, and add a reachable rule that substrate reaches no I/O. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B2.

## Why

Core-0 §4 says substrate is pure, yet chat substrate reaches `@orb/db` and automation substrate reaches its persistence, which makes runtime folder cycles.

## Done when

No substrate file reaches `@orb/db`, `persistence/` or `infra/` at run time, chat and automation have no folder cycle, and the reachable rule refuses a planted path.

## Evidence

Filled at landing: what ran and where its output is.
