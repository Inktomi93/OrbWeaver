---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tooling
plan: model-facts
---

# Cast rule passes local aliases that wrap a contract, and an unreadable settings payload reads as imported

## What

From the settings-import review (deja:46c4a72e-b143-4127-90fd-269d7193fc55). (1) In `tooling/src/eslint/unsafe-cast.ts` a file-local alias or interface that wraps or extends a contract or row, or a local shape with a brand member, still passes a stand-in cast. (2) In `packages/server/src/primitives/serde/user-settings/index.ts` an unreadable settings payload returns ok with a none-imported note, and the bundle counts it as in the library rather than failed; no real file reached it.

## Why

A wrapper alias reopens the loophole the stand-in fix closed, and a failed read must not report success.

## Done when

The rule refuses a stand-in cast to a local alias, interface or shape that names a contract, row or brand, with cases; an unreadable payload is a failed import in the bundle result, with a case.

## Evidence

Filled at landing: what ran and where its output is.
