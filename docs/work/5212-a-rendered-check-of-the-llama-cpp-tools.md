---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# A rendered check of the llama.cpp tools refusal needs a corpus room that offers tools

## What

The 5106 refusal ('This server refused tool calls.' and 'Stop sending tools to this connection') answers only a turn that carries tools (turnCarriesTools in packages/server/src/domain/chat/engine/pipeline.ts). No corpus room attaches a tool, so reply-failure-notice.ct.tsx cannot drive it; an attempt on a llama-cpp connection showed no fact line. The words and the fix are covered at the server and word-table layers only.

## Why

The rendered line and its fix button have no check. Found while staging 5203.

## Done when

A corpus room offers a tool to a llama-cpp connection, and a reply-failure CT shows the refusal line, clicks the fix and asserts the connection.applyServerFix call.

## Evidence

Filled at landing: what ran and where its output is.
