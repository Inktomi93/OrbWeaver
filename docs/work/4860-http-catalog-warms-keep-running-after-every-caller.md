---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# HTTP catalog warms keep running after every caller aborts

## What

The endpoint, detection and OpenRouter catalog warms run under the shared warm signal, which never aborts (`packages/inference/src/index.ts`), so after every caller aborts each one holds its socket until the server read timeout (deja:46c4a72e-b143-4127-90fd-269d7193fc55). The agent SDK warm moves to a per-key joined warm that the last aborting waiter cancels; the HTTP warms are the same class.

## Why

A request no caller waits for still holds a connection and can still publish a stale list.

## Done when

The HTTP warms join the same per-key joined warm, so the last waiter's abort cancels the request, with a case per warm kind.

## Evidence

Filled at landing: what ran and where its output is.
