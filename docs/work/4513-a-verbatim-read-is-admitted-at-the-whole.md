---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: truncation
plan: buddy
---

# A verbatim read is admitted at the whole prompt room, not the room the step has left

## What

`storedToolResult` compares the read against `room` (`packages/server/src/domain/buddy/contract/loop.ts:175-177`), and the caller passes the whole prompt room (`verbs/loop.ts:530`). The step's own prefix — system prompt, preamble and tool definitions (`stepPrefix`, `:388-392`) — also has to fit in that room. So a read that fills the room is stored whole, then the send needs prefix plus read and the gate at `:546` refuses it as `contextOver`: a dead end the model cannot act on, where a range-read refusal at store time would have kept the build going.

## Why

The comment's own rule is that a result larger than the room can never be sent at all. The prefix is part of the room and cannot be trimmed either, so the test is off by exactly the part the model also has to read, and the build dies on a read it was told was fine.

## Done when

The admission test uses the room left after the step prefix; a read that fits only by ignoring the prefix is refused at store time with the range-read wording and the build continues; a case fills a small window into that band and proves the build still completes.

## Evidence

Filled at landing: what ran and where its output is.
