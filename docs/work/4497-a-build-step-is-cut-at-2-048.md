---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: A
scores: 2,2,2,2,2
area: server
lane: truncation
plan: buddy
---

# A build step is cut at 2,048 output tokens, and a cut with no text reads as a reply

## What

The familiar's step sends 2048 as its output cap (`verbs/loop.ts:183`, from the preset default `packages/contracts/src/preset/index.ts:419`). A step that thinks and then calls a tool spends that budget on reasoning plus the call, so it can end `finishReason: "length"` with an EMPTY reply — and the build records `{ end: "replied" }` anyway (`loop.ts:640`, `:1007`, `:667`). Measured live on Sonnet 5: step 12, 2048/2048, empty reply, build `replied` (run `workload_01m8tbajg3…`, trace `sonnet-remeasure-680064`). Two faults: a budget too small for a thinking tool-caller, and a length cut presented as a reply.

## Why

The familiar says nothing, the build calls that a reply, and the person is told their familiar answered — the exact 'it blooped and stopped' feeling, now with a name.

## Done when

A length-truncated step is its own ending (never `replied`) and says so in the console and the ledger; the familiar's output cap comes from its preset and leaves room for reasoning plus the reply (4483 sets where that number lives); a scripted provider that returns `finishReason: length` with no text ends the build with a named truncation, and the same request with enough room completes.

## Evidence

Filled at landing: what ran and where its output is.
