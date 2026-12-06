---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# Connection editor fact pane follow-ups from the model-lists lane

## What

Leftovers from the model-lists lane's last review round, bundled under the owner's ruling that P3s are boarded, not fixed in another leg (deja:46c4a72e-b143-4127-90fd-269d7193fc55). (1) The Purpose tier's explain block repeats max output, tools, structured output and thinking that the fact lists already show. (2) The own-server warning's `features` mapping in `packages/server/src/domain/chat/engine/engine.ts` is held only by its type: a `features: []` mutant survives because the corpus chat connection is not metered. (3) The pointer from the antislop row to the banned-phrases row asserts focus only, never that the row scrolls into view. (4) The shared `@orb/ui` Select skin's border measures 1.00:1 against its surface. (5) The Settings list shows two Notifications doors: `packages/client/src/features/notifications/lib/notifications-group.tsx`, registered in `packages/client/src/compose/config-groups.ts`.

## Why

The model-lists lane's reviews met every done line, and these were left as P3s.

## Done when

The explain block shows only facts the lists do not; a metered case kills the empty-features mutant; the pointer case asserts the row is in view; the Select border meets the non-text contrast floor in every theme; Settings lists one Notifications door.

## Evidence

Filled at landing: what ran and where its output is.
