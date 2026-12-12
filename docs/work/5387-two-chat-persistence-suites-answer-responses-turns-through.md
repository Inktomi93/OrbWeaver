---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,0,0,1,1
area: testing
plan: test-foundation
---

# Two chat persistence suites answer Responses turns through the shared responder

## What

The continue-cache-economics and live-stats-rollups suites each hand-roll an OpenAI Responses event stream, while `openAiResponsesServer` in `tests/support/node/openai-server.ts` is the shared responder that now also carries scripted usage and router cost keys. Move both suites onto it and delete the hand-rolled streams.

## Why

One home per shape: a hand-rolled stream drifts from the wire the responder keeps current, and a Responses wire change then breaks the suites one at a time.

## Done when

Both suites script their turns through `openAiResponsesServer`, no hand-written Responses event stream remains under `tests/`, and both suites pass.

## Evidence

Filled at landing: what ran and where its output is.
