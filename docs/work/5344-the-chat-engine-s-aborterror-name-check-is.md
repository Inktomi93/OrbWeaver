---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: chat
plan: inference-flow
---

# The chat engine's AbortError name check is wired or removed

## What

The chat engine classifies a failure named `AbortError` as a user cancel, but the inference layer now rebuilds the error's cause, so the name is gone before the engine sees it: planting the old name-only check back changes no test outcome (`reports/lanes/2026-12-11-ip12-5313-stream-readers.md`, red-on-main section). Find the engine's cancel classification path, prove whether any production failure still reaches the name check, and delete it or wire it by class. `orb/no-error-name-comparison` must stay at zero.

## Why

An unreachable branch reads as handling that does not happen, and hides where cancel classification really lives.

## Done when

The check is deleted with evidence that no production path reaches it, or it matches by class with a red-first case that reaches it.

## Evidence

Filled at landing: what ran and where its output is.
