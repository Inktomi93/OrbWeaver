---
kind: bug
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: import
lane: wt/agent-a99deab098b100b12
plan: unwired-code
---

# The import tree upload shows the server's refusal instead of raw JSON

## What

Make the client's import tree upload parse the refusal body the server sends (`TreeContext.json.error`, `packages/server/src/entry/http/import-tree.ts`) and show its message, instead of reading the body as text.

## Why

A refused upload reaches the user as raw JSON, and the error member is never read.

## Done when

A refused import tree upload shows the server's message in the dialog, with a CT that plants a refusal, and the graph reports no `TreeContext.json.error` row.

## Evidence

Filled at landing: what ran and where its output is.
