---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: C
area: connection
lane: wt/agent-a63cbd61eabffde49
plan: unwired-code
---

# An admin provider label refuses every lookalike of the host separator

## What

packages/server/src/domain/connection/verbs/admin-providers.ts refuses only U+00B7 in an admin provider label; six lookalike dots are stored, and U+0387 normalizes to the real separator, so an admin can still place a fake host before the real one in the picker.

## Why

A label that reads as a host in another user's picker points that user's key at the wrong server.

## Done when

The label is refused when its normalized form holds the separator or any confusable of it, on create and update, with a test over each lookalike and a clean label as the control.

## Evidence

Filled at landing: what ran and where its output is.
