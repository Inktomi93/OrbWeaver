---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,0,0,1,1
area: client
lane: den-client
plan: buddy
---

# Buddy client review P3 bundle from the unpushed range

## What

Fix these in the buddy client: drop board-number cites from client comments and repoint the drifted `loop.ts` line cite; move the greeting doc comment off `useUpdateBuddySettings`; build `DEN_HELP_LINE` from `DEN_COMMANDS`; give a truncated build its own state instead of mapping it to stopped; move the inline copy in `connection-explain-model.ts` to its home; replace the `className` strings on primitives behind the scene host header; make the Den motion census settle past the longest motion token.

## Why

Findings from the client slice review of the unpushed range. None blocks.

## Done when

Each named site is fixed, the census waits on the motion tokens it reads, and the touched suites pass.

## Evidence

Filled at landing: what ran and where its output is.
