---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
---

# A top-level SDK frame type outside the installed union drops with no trace

## What

`agent-sdk/turn-stream.ts` dispatch handles the known types, gives the named-but-unread types a debug line, and lets anything else vanish with no witness and no log — while unknown SYSTEM subtypes ARE witnessed (`SYSTEM_FRAME_READERS` is total over the subtype union, `wire-read.ts`, and its header states the principle) and law standard 6 requires an unknown frame or item type to raise `unmodelled_wire_field` naming the key and the route. Producer: the next SDK bump, which D206 schedules as a re-verification event. Probed: a planted future frame type left the witness book empty; a planted new system subtype was witnessed.

## Why

Vendor drift is scheduled and the witness book exists precisely for it; a dropped frame is invisible until someone misses its data, and the subtype axis already fails tsc on drift while the top-level axis does not.

## Done when

Dispatch gains a default case feeding the existing `"frame type"` witness kind (keeping the debug line), or the top-level axis becomes a total Record over the message-type union the way SYSTEM_FRAME_READERS does. A planted frame type is red before the fix and witnessed after; the section suites stay green.

## Evidence

Filled at landing: what ran and where its output is.
