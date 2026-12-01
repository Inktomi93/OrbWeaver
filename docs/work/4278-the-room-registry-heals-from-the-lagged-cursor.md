---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 2,1,1,1,0
area: client
plan: unwired-code
---

# The room registry heals from the lagged cursor and settles acks by ref

## What

Wire the socket control frames (`packages/contracts/src/stream/index.ts`): the room registry heals a lagged room from the roomLagged `cursor`, as the frame's comment says, and reads the attached and detached ack `ref` to settle the matching attach or detach. Owner ruling: wire, not delete.

## Why

The owner verdict says the room registry reads control frames by type and ref; `use-orb-socket.ts` reads ref only on roomFailed and roomLagged and drops the cursor.

## Done when

A lagged room resumes from the sent cursor and an ack settles its own attach or detach, each with a red-first test through the socket door; the graph reports no `StreamControlFrame` row.

## Evidence

Filled at landing: what ran and where its output is.
