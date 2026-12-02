---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: A
scores: 2,2,2,2,1
area: server
lane: tail-polish
plan: buddy
---

# The Den's desktop band greets on mount, so the sleeping pose can never settle

## What

Opening the Den on desktop counts as a visit: the band greets on mount, which stamps `lastSeenAt` and invalidates `buddy.companion`, so the familiar is never asleep by the time the pose settles (`packages/server/src/domain/buddy/substrate/companion.ts:90,119,126`; `den-perch.tsx:266` greets while `:281` reads the pose). Feeding and playing stamp the clock too.

Measured on the live hatch: the phone strip captured `sleeping` with its `Zzz…` line, the desktop band could not — the greeting displaces the state it is greeting about.

## Why

Sleep is a pet state the familiar shows; a surface that wakes it to say hello has no way to ever show it asleep, and the same stamp on feed/play means an open Den tab is not a quiescent read.

## Done when

Reading the Den does not change the familiar's state: opening it, or leaving it open, never stamps `lastSeenAt`, so a familiar that has been idle reads asleep on desktop as it does on the phone; a case opens the Den on an idle familiar and asserts the pose without a companion write.

## Evidence

Filled at landing: what ran and where its output is.
