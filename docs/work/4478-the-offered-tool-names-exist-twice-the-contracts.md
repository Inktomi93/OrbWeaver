---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,1,1,2,2
area: server
lane: hatch-ct-repair
plan: buddy
---

# The offered tool names exist twice: the contracts tuple and the server's list

## What

4452 put `BUDDY_TOOL_NAMES`/`BuddyToolName` in `@orb/contracts/buddy`, keyed by the client's count map so a new tool fails `tsc`. `packages/server/src/domain/buddy/contract/loop.ts:19` still spells the same four names separately, so the loop could offer a tool the client does not count, or the reverse, with nothing failing. The server should import the contracts tuple (or re-export it) and keep only what is genuinely server-side beside it.

## Why

One tuple is the point of 4452; two lists mean the count map's `tsc` guard is only half a guard.

## Done when

The server's loop contract takes its tool names from `@orb/contracts/buddy`, no second list exists, and a planted extra name in the tuple still fails the client's `Record` at compile time.

## Evidence

Filled at landing: what ran and where its output is.
