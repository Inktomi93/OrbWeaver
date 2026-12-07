---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: B
scores: 2,2,1,1,1
area: inference
plan: model-facts
---

# DeepSeek documents attach through file_id

## What

Build an upload path so a document attachment reaches DeepSeek as a `file_id`, with the curated row stating the input.

## Why

DeepSeek takes documents only by uploaded id, and we upload no files, so documents have no home on that route.

## Done when

A document attaches through `file_id` on a scripted DeepSeek edge, pinned through `runChatTurn`.

## Evidence

Filled at landing: what ran and where its output is.
