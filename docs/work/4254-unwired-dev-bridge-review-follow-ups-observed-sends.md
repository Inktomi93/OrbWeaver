---
kind: tooling
status: doing
updated: 2026-11-29
priority: P2
challenge: B
area: tooling
lane: claude-b
plan: unwired-code
---

# Unwired dev bridge review follow-ups: observed sends, dead-proof tests and missed publish shapes

## What

Make the dev-bridge send no longer an observability sink in the code, as the law now says (`tooling/src/unwired/graph/flows.ts` `DEV_BRIDGE_SEND`, `boundaries.ts`, `judge.ts`); give the restored empty expectations in `graph-sends.int.test.ts`, `scan.int.test.ts` and graph-roles a plant that can fail, or rule `#scriptGlobals` and `#doorReads` dead and delete them; fix the `flows.ts` header; credit a handle published through a named const, a wide method on a nested handle and a shorthand that resolves to a destructured or imported binding; stop `return globalThis`, `{ g: globalThis }` and `[globalThis]` sending the whole global.

## Why

Review of the bridge credit restore found the law and code disagree on observed sends, two read recognizers that no test can fail, and publish shapes the credit misses.

## Done when

An unnamed bridge send is classed as the law states, each recognizer has a test that goes red when it is disabled or it is deleted, the three publish shapes and the three globalThis forms each have a red-first case, and the `flows.ts` header states the owner ruling.

## Evidence

Filled at landing: what ran and where its output is.
