---
kind: bug
status: blocked
updated: 2026-12-14
priority: P3
challenge: SSS
scores: 1,2,1,1,2
override: SSS
area: chat
blocked: owner
---

# A host generate consumes the queued send it answers

## What

While a member's send waits for the host, a host generate answers that send, and the later drain answers the same send again (`packages/server/src/domain/chat/verbs/turn.ts`). Both replies carry the send's own dice note, so no note is misattributed. Owner ruling: a host generate consumes the queued send. It answers that send, and the drain skips it, so one send gets one reply.

## Why

One send gets two replies. The owner ruled that the host generate takes the queued turn.

## Done when

The owner rules whether a host generate consumes the waiting send, and the queue follows the ruling with a case through `chat.send`, `chat.generate` and the drain.

## Evidence

Filled at landing: what ran and where its output is.
