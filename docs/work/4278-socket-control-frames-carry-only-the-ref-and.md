---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: client
plan: unwired-code
---

# Socket control frames carry only the ref and cursor the client uses

## What

Resolve `StreamControlFrame` `ref` on the attached and detached acks and the roomLagged `cursor` (`packages/contracts/src/stream/index.ts`): pass the cursor to the room registry so it heals from it as its comment says, or drop it, and read or drop the ack refs.

## Why

The owner verdict says the room registry reads control frames by type and ref; `use-orb-socket.ts` reads ref only on roomFailed and roomLagged and drops the cursor.

## Done when

The registry heals from the lagged cursor with a test, or the frame drops it, the ack refs are read or dropped, and the graph reports no row.

## Evidence

Filled at landing: what ran and where its output is.
