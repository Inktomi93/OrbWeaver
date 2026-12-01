---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,1,2,2
area: client
lane: den-fixes
plan: buddy
---

# The transcript counts tool names the familiar never offers

## What

`packages/client/src/features/buddy/lib/den-transcript.ts`'s `callUnit` and `runningLabel` (`:129-143`, `:157-174`) key on `shell`, `read`, `patch`, `execute` and `code`, but the offered set is `bash`, `write`, `edit` and `ask_user` (`packages/server/src/domain/buddy/contract/loop.ts:19`). The unreachable cases are dead and the reads count is always 0, against the header's own example. Put the names in a `contracts/buddy` tuple beside `BUDDY_ASK_TOOL`, map them through one `Record`, drop the dead cases and `DEN_RUNNING_CODE`.

## Why

The label is the only thing a person reads on a collapsed run, and it counts categories that cannot occur while never counting the ones that do.

## Done when

One tuple in `@orb/contracts/buddy` is the offered set; the unit map is a `Record` keyed by it so a new tool fails `tsc`; a unit test drives each of the four real names and asserts its count word, and no case names an unoffered tool.

## Evidence

Filled at landing: what ran and where its output is.
