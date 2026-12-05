---
kind: bug
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 1,2,1,1,1
area: inference
plan: model-facts
---

# The parity differential's seeded ids drift under load

## What

Under box load, cases in `tests/inference-next/parity/differential.int.test.ts` fail because the new side's seeded ids run ahead of the old side's, which changes `session_id` on openai-compat chat and `metadata.user_id` on anthropic-messages chat while every other field matches. The file passes alone. Find what draws an id outside the per-case seed, whether a shared generator, a module-level counter or an id drawn by a concurrent case, and give each side its own injected sequence. Seen by three lanes this session.

## Why

A parity net that goes red under load teaches every lane to rerun it until green, and a real divergence then hides among the reruns.

## Done when

The differential runs red-free under parallel load across repeated runs, the id source is injected per side, and a case shows a shared generator would fail.

## Evidence

Filled at landing: what ran and where its output is.
