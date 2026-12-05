---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,2,2,1
area: connections
plan: model-facts
---

# llama-swap detection review follow-ups: opted-out rows, one readiness check per request, the editor's wording and mutant gaps

## What

From the llama-swap stack review: a connection that opted out of detection inherits a sibling's model server address (`behave-as.ts:54-62`); warm and the logit-bias editor check readiness once for several upstream requests; the editor says the model is not loaded when the proxy did not answer; mutants survive on the Inspect forget path and the upstream hydrate.

## Why

Each is a small correctness or proof gap beside the no-load gate; the review report in the cb-train worktree holds each repro.

## Done when

An opted-out row never reads a sibling's address, each upstream request is preceded by a readiness read, the editor names an unanswered proxy as such, and the named mutants die.

## Evidence

Filled at landing: what ran and where its output is.
