---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Gemini and Anthropic tool-call ids come from the SDK's random generator

## What

`createGoogle` and `createAnthropic` are built without a `generateId`, so a Gemini tool call the vendor sends without an id gets the SDK's random one and skips `mintToolCallId`. Inject the package's id source through each factory's `generateId`, as the seam rule asks, so tool-call ids are seeded and testable on every wire.

## Why

A random id at the wire breaks deterministic tests and the one id source the package injects.

## Done when

Each factory receives the injected id source, a case shows a Gemini tool call without a vendor id gets the seeded id, and no factory is built without `generateId`.

## Evidence

Filled at landing: what ran and where its output is.
