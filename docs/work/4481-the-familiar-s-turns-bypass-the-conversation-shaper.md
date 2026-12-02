---
kind: work
status: open
updated: 2026-12-02
priority: P2
challenge: S
scores: 3,3,2,2,3
area: server
plan: buddy
---

# The familiar's turns bypass the conversation shaper every chat turn goes through

## What

The buddy loop assembles its own prompt: `turnInput` (`packages/server/src/domain/buddy/verbs/loop.ts:193-227`) builds `ChatTurnInput.history` from `compactionCopy`, and `context.ts:60-66` maps each stored entry to one text blob — a tool entry becomes its result string, an assistant entry becomes text plus arguments joined — then `runChatTurn` is called directly (`loop.ts:469`). The chat path meanwhile shapes through the capability's own turn facts (`turns.roleHandlingFloor`, `midConversationSystem`, `historySystemRows`, `assistantPrefill` — `packages/contracts/src/inference/capability/generation.ts:291-300`, read in `funnel/resolve-cache.ts:20` and in the anthropic fold cites), so the same connection gets two different conversation shapes depending on who is talking. Put the familiar's turns through that same shaper: initial instructions (the step intent, the companion block, the tool definitions) go into the system message as one block, history rows keep their roles in the wire's own order under the row's `roleHandlingFloor`, a mid-conversation system note is emitted only where `midConversationSystem` allows it and folded where it does not, and a tool call and its result are the wire's `assistant(tool_calls)` + `tool` rows with their ids — not flattened text. This is the OpenCode and Claude Code shape, and it is the shape a chat turn on the same connection already gets.

## Why

Two shapers for one connection means the familiar's prompt is not the prompt we tested the provider against: it re-flows roles into text, hides tool ids, and never applies the strict-ordering rules, which is a live suspect for the Sonnet step counts in 4465 and for why a local model behaves differently under a build than in chat.

## Done when

The loop produces its turn through the same shaper as a chat turn (one home, no second role mapper), with the system block carrying the initial instructions, tool results as the wire's tool rows, and the row's `roleHandlingFloor`/`midConversationSystem`/`historySystemRows` honoured; a test compares the shaped request a build sends with the shaped request a chat turn sends on the same connection and finds the same roles, ordering and tool-row shape; the flattened-text mapping is deleted, not left beside the new path.

## Evidence

Filled at landing: what ran and where its output is.
