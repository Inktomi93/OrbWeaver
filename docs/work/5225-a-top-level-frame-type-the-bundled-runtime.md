---
kind: bug
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
lane: wt/agent-afb32c4d734c56970
plan: model-facts
---

# A top-level frame type the bundled runtime sends outside its own SDK union drops with no trace

## What

`agent-sdk/turn-stream.ts` `dispatch` handles the declared message types, gives the named-but-unread types a debug line, and has no default. `assertSdkMessageRead` validates only the types it reads, so a frame whose type the installed `SDKMessage` union does not declare passes both and leaves no witness and no log. A system subtype outside `SYSTEM_FRAME_READERS` is witnessed as `"frame type"` (`8153fde494`), and law standard 6 requires an unknown frame type to raise `unmodelled_wire_field` naming the key and the route. A new member of the declared union already fails `@typescript-eslint/switch-exhaustiveness-check` on this switch. The gap is the undeclared runtime value, the class `8153fde494` closed for subtypes. Probed at `1fb8518ad0` through `runTurn`: a planted `a_future_frame` produced no `unmodelled_wire_field`, and a planted `system.a_future_notice` did.

## Why

The witness book exists for vendor drift and the subtype axis already uses it. A dropped top-level frame stays invisible until someone misses its data.

## Done when

Dispatch witnesses an undeclared frame type under `"frame type"`, with the raw type as the name. The raw type is read through a `wire-read.ts` helper in the shape of `unmodelledSystemSubtype`, not a cast. The debug line for the named-unread types stays, and the switch stays lint-exhaustive over the declared union. A turn-guards case with a planted top-level frame type is red before the change and witnessed after, and the section suites stay green.

## Evidence

Filled at landing: what ran and where its output is.
