---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,1,2
area: server
lane: mutation-gaps
plan: buddy
---

# Chat's provider wire shapes have no seam, so their mutants are uncovered

## What

`verbs/chat.ts`'s uncovered mutants are the Google and OpenRouter request fields, the `result ?? ""` dead source, and the definitions-versus-wire delta (the definitions list is larger than twice the voice surface). The wire-gap ones cannot be covered because the test seam never builds those providers' requests.

## Why

Those are the shapes a non-Anthropic connection actually sends. A chat turn whose request body differs by provider is the path a Gemini or OpenRouter user takes, and nothing exercises it.

## Done when

A seam builds a Google-shaped and an OpenRouter-shaped request through the same runner, the formerly uncovered mutants are killed by those cases or recorded equivalent with a per-mutant reason, and the definitions-versus-wire delta is either exercised or closed by a type.

## Evidence

Filled at landing: what ran and where its output is.
