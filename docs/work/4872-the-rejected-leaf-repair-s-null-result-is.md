---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,0
area: settings
plan: model-facts
---

# The rejected-leaf repair's null result is reached by a case or closed by a type

## What

From the cast-rule lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): no payload the lane could find reaches the `null` result of `parseDroppingRejected` in `packages/contracts/src/versioned-config/index.ts`.

## Why

An unreached branch is either dead code or an untested path; both hide a wrong later edit.

## Done when

A case pins a payload that produces the null result, or a type closes that result and the branch is deleted.

## Evidence

Filled at landing: what ran and where its output is.
