---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
plan: inference-flow
---

# Inference review suspicions are proven or closed

## What

Suspicions the inference whole-package reads raised but did not prove: aborted local-light calls stay queued and still run (read 8, beside 4230); a queue-full refusal during a first load recorded as a failed load (read 8); rerank getting no query priority (read 8); `forcesToolRound` choosing its route before word lists expand (read 6); a once-failed upstream list staying failed until the catalog refreshes (read 6); cause-chain walks with no cycle bound (read 7, beside 5306); `readPagedList` with no page ceiling (read 7); a served window beating the user's declared window against ADR 0374 (read 5 S3); the capability pane's declaration-free baseline keeping declared features (read 5 S2); a Gemini list's thinking flag over a curated `mode: none` (read 1). Reports: `reports/code-reviewer/2026-12-11-inference-read-*.md`.

## Why

Each was traced in code but not reproduced; unproven suspicions get proven or closed, not left as folklore.

## Done when

Each suspicion is reproduced and filed as its own item, or closed here with the evidence that it cannot happen.

## Evidence

Filled at landing: what ran and where its output is.
