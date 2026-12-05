---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: A
scores: 3,2,2,1,1
area: ui
plan: model-facts
---

# A stopped reply's spend has no cost, only estimated tokens

## What

When Stop keeps a streamed reply, the row records estimated tokens (provenance estimated) but cost stays unrecorded (`packages/server/src/domain/chat/engine/engine.ts`), because no backend reports usage on an aborted stream. The rates are public (`ratesFor` in `@orb/contracts/inference`), but the formula that prices a usage, `costOf`, is a local in `packages/inference/src/backends/v4/result.ts`, and the package door exports no pricing read.

## Why

The reader sees tokens with no price for a leg the provider billed; owner ruled spend is recorded.

## Done when

A stopped leg carries an estimated cost priced from the catalog through an exported inference pricing door, marked estimated, and the usage surfaces show it as estimated.

## Evidence

Filled at landing: what ran and where its output is.
