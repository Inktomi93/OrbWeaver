---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: C
scores: 1,0,1,1,1
area: client
lane: den-client
plan: buddy
---

# The Den fires tab shows fires that land after it opens

## What

Nothing invalidates `automation.listBuddyFires`: the automation room map and gap-heal in `packages/client/src/data/invalidation-automation.ts` name `listFires`, `listRules` and `listChatActivity` only. Invalidate the buddy fires read on the fire, error and rules-changed events and on gap-heal.

## Why

Queries never go stale on their own, so `den-fires.tsx` keeps its first answer: an empty tab after a hatch stays empty, and deleted rules' fires stay listed. Confirmed by reading the map.

## Done when

A CT in `tests/client/features/buddy/` mounts the fires tab, emits a rule fire on the automation room, and sees the new fire row, red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
