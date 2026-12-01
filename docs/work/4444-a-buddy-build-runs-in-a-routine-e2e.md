---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: buddy-journey
plan: buddy
---

# A buddy build runs in a routine e2e through the tape provider

## What

Every buddy e2e is `@live`: `buddyRig` authors its connection with `engineConnectionInput`, so the suite dials the box's real engine and `pnpm e2e` drops it with the other `@live` cases (`live-buddy.spec.ts:11-13`). Nothing catches a buddy regression routinely. The tape provider already replays a recorded chat-completions exchange on loopback, and the buddy's model calls ride that same wire, so a build's turns can be recorded once and replayed: add a peer to `buddyRig` (a tape endpoint instead of the live engine), record one build tape, and let the replay refuse a request whose tool set drifted.

## Why

Without a non-live rig, every buddy question costs the real engine and the suite only runs when someone remembers E2E_LIVE=1, which is why the crunch is found by hand instead of by a red.

## Done when

A buddy spec runs with no engine up: `buddyRig({ peer })` hatches on the tape connection, the replayed build writes a plugin and ends, and the case asserts the host's build row and transcript; a drifted request fails the run with the tape's own refusal rather than passing silently; the @live suite still proves the same journey against the real model.

## Evidence

Filled at landing: what ran and where its output is.
