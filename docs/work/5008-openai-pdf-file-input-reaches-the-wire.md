---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-aab4fc8d904a1dbab
plan: model-facts
---

# OpenAI PDF file input reaches the wire

## What

Pin that an OpenAI-compatible chat body carries a PDF `file` part for a model the matrix marks as taking documents, and fix the body if it does not.

## Why

`docs/law/model-matrix-openai.md` states PDF input support with no case behind it.

## Done when

A case through `runChatTurn` reads the PDF part in the sent body, or the gap is fixed red-first.

## Evidence

Filled at landing: what ran and where its output is.
