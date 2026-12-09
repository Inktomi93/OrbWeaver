---
kind: bug
status: open
updated: 2026-12-09
priority: P3
challenge: D
scores: 1,0,0,1,0
area: credentials
---

# The endpoint editor's sleep key and route refusal read cleanly

## What

From `reports/code-reviewer/2026-12-08-inference-cleanup-steps-1-4.md`: the refusal at `packages/contracts/src/inference/provider-schema.ts` renders "a openai-compat route" (F5), and the endpoint editor's new sleep-key leaf shows its unset default as a raw key (F4); fix the article and give the leaf plain copy, then run `ux-reviewer` on the endpoint editor.

## Why

A user-facing refusal has a grammar slip and a new editor field shows an internal key name.

## Done when

A CT shows the refusal with the right article and the sleep-key leaf with plain unset copy, and a ux-reviewer pass on the endpoint editor is clean.

## Evidence

Filled at landing: what ran and where its output is.
