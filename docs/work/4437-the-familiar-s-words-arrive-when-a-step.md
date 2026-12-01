---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: S
scores: 3,2,2,3,2
area: server
plan: buddy
---

# The familiar's words arrive when a step lands, not as they are generated

## What

The console now fills as each step and tool call lands, but a step's reply and reasoning are stored when the model call returns, so a long step still shows nothing until it ends. The inference plan can stream deltas through `onDelta` on `ChatTurnInput`, but the contract requires a `chatId` beside it (`packages/inference/src/contract/chat.ts:177-179`), `ChatDeltaEvent` carries that id (`packages/contracts/src/chat/bus.ts:32`), and every backend that builds the pair assumes a chat room. Decide the smallest honest stream key, a non-chat key or a shared sink, and stream the familiar's text and reasoning into the Den as they arrive on a plain chat-completions connection.

## Why

The owner asked for the Claude and opencode feel: words and thinking as they come, not a step at a time.

## Done when

On a plain chat-completions connection a build's reply text and reasoning appear in the Den while the model is still generating, proved by a CT or live drive; the contract carries the stream key without a fabricated chat room.

## Evidence

Filled at landing: what ran and where its output is.
