---
kind: work
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,2
area: inference
plan: model-facts
---

# Untyped inference request bodies get a typed shape so their keys are checked

## What

Follow-up the owner approved with the vocabulary rule (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Give each `Record<string, unknown>` request body listed in `.claude/worktrees/agent-a06e0fc2fcb36dc0f/reports/lanes/2026-12-11-lintB-vocabulary-literal.md` (copy the list into this item's evidence before that worktree goes) a typed shape whose keys come from the registered body-key vocabularies, so `orb/vocabulary-literal` sees every spelled key.

## Why

Body-key drift such as `reasoning_content` was the most common bare-literal finding in the sweeps, and an untyped body hides its keys from the rule.

## Done when

- [ ] Every listed body has a typed shape, and a misspelled key in one of them fails lint or `tsc`.
- [ ] The body suites pass on every wire the bodies serve.

## Evidence

Filled at landing: what ran and where its output is.
