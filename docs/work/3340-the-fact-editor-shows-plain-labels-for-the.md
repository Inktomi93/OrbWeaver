---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 1,1,1,2,1
area: client
plan: model-facts
---

# The fact editor shows plain labels for the model-info API options

## What

The Advanced fact editor offers the raw `MODEL_INFO_APIS` names (`nanogpt`, `literouter`) as its options (`packages/client/src/lib/endpoint-feature-leaves.ts`), with no label map. The malformed-list sentence is item 3110; the `keyCheckPath` and `forbiddenIsNotCredentialVerdict` rows already carry plain names.

## Why

A user reading the pane sees implementation vocabulary where the rest of the pane speaks plainly.

## Done when

Each `modelInfoApi` option in the fact editor has a plain label from a `Record` over `MODEL_INFO_APIS`, so a new member fails `tsc`; ux-reviewer signs off on the rendered pane.

## Evidence

Filled at landing: what ran and where its output is.
