---
kind: bug
status: open
updated: 2026-12-05
priority: P2
challenge: C
scores: 1,1,0,1,1
area: inference
plan: test-foundation
---

# Rebuilt-package suites time out under parallel load at the five-second budget

## What

Under parallel load, cases time out at the five-second budget and pass alone: `tests/inference-next/backends/wire/chat-request-witness.int.test.ts` (several per run), `parity/register-cases.int.test.ts` (the 4688 cases) and the agent-sdk case in `roles/chat-request-posture.int.test.ts`, with an agent-sdk child-cleanup error after each timeout. Measure each case's cost and either cut its boot cost or give it the `slow` tag where its runtime is proven, per the test-authoring checklist. Source: the 4766 lane report.

## Why

Every lane this session rereads these reds and reruns them alone, which trains everyone to ignore a red in the inference suites.

## Done when

Repeated concurrent runs of `pnpm test tests/inference-next` show no timeout in these files, and each slow case is tagged with its measured runtime or made cheaper.

## Evidence

Filled at landing: what ran and where its output is.
