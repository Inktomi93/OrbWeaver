---
kind: decision
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The Anthropic family floor can never decide a leaf, because the curated Claude row states the same leaves for the same ids

## What

`FAMILY_FLOORS` in `packages/inference/src/capability/sources/family-floor.ts` has one entry, anthropic, filling tools, structured and image input when missing. The curated Claude row in `capability/sources/curated/anthropic.ts` matches the same case-insensitive id pattern on every provider and states all three, so with deep equality in explain the floor never records a winning attempt. Find why both exist: delete the floor, narrow the curated row so the floor is the only statement for an uncurated Claude id, or close the overlap with a type. Rebuilt package only; decide before the record (4667) maps the ladder. Source: lane report on 4731 to 4733.

## Why

A ladder step that can never win is an unreachable branch, and two homes stating one fact for one id set is a second copy.

## Done when

Either the floor is gone from the rebuilt package with its readers, or a case shows a Claude id that only the floor decides, and the explain view names it there.

## Evidence

Chose delete, in the rebuilt package only. The curated Claude row (^(anthropic/)?claude\[-/], no provider or wire scope, the same anchor detectModelFamily uses) states tools, schema output and image input for every id the floor covered, so the floor could only act by overriding a higher tier: it ORed image onto a declared or listed text-only input, a leaf the explain view does not carry. History: commit 466bc10113 added the floor for an uncurated Claude newer than the old curated shortlist; the rebuilt row subsumed that. Removed with withDeclaredNoTools (the fold already clears tools: null) and the family argument of synthesizeCapability. Pinned by tests/inference-next/resolve/claude-family-leaves.int.test.ts (red with the floor restored) and recorded in the parity register as 4741: a resolved-capability claim on anthropic-messages/chat, old differs, new matches (tests/inference-next/parity/register.ts, matrix.ts).
