---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: D
scores: 0,1,0,1,0
area: tests
---

# The failed-copy case of the response-id CT settles every run

## What

`tests/client/features/chat/components/message-response-id.ct.tsx` case "a failed copy gives the id a field of its own, named for what it holds, on a line of its own" fails two runs in three when run alone: the `Provider response id` textbox never appears after the copy press. It passed in a full CT run on main.

## Why

A flaky case hides a real regression in the copy fallback. The metadata row now carries a copy control per id, which may change which control falls back or when.

## Done when

The case passes on `--repeat-each=10`, with the cause named: a product fix if the fallback field fails to open, or a test fix with the reason if the case races the clipboard grant.

## Evidence

Filled at landing: what ran and where its output is.
