---
kind: tooling
status: doing
updated: 2026-11-28
priority: P3
area: tooling
lane: wt/agent-a880ecc8557247461
plan: unwired-code
---

# Unwired engine review residue: conditional-props members and the unreached offset refusal

## What

From the uw-left review: the NamesEvery rule in tooling/src/unwired/graph/sites.ts hides real data members of a conditional-props type (On extends true ? { label; spare } : unknown reports nothing for spare), and no test reaches the hitOffset refusal in tooling/src/unwired/literal-hits.ts after the held-text change.

## Why

A hidden member is a future missed finding, and an untested refusal can rot unseen.

## Done when

A red-first case shows a conditional-props member reported like its plain twin, and a case reaches the hitOffset refusal.

## Evidence

Filled at landing: what ran and where its output is.
