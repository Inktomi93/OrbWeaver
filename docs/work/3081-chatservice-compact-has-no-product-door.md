---
kind: decision
status: open
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,2,1,1,2
area: chat
plan: typed-enforcers
---

# ChatService.compact has no product door

## What

Wire chat's manual compaction. `createCompact` in `packages/server/src/domain/chat/verbs/compaction.ts` is the host-only lever over `makeRunCompaction`, the lock-free core the engine also runs through `EngineDeps.runCompaction`; only tests call `ChatService.compact` today. The preset owns compaction: `params.compaction` carries `mode` (`COMPACTION_MODES`: auto, the Agent SDK's native compaction, or managed, ours), `thresholdPct`, `verbatimTail` and `instructions`, edited in `ContextCluster` in `packages/client/src/features/preset/components/params-limits.tsx`. Automatic managed compaction runs only on a wire whose `managesCompaction` is true in `packages/contracts/src/inference/wires.ts`, which is the Agent SDK wire alone; the manual verb runs through `quietGenerate` on the chat's own connection on any wire, so a manual control is a new capability on every other route. Build the buddy's pair for rooms. Server: add a host-gated `compact` mutation to `packages/server/src/transport/trpc/routers/chat.ts` shaped like `compact` in `packages/server/src/transport/trpc/routers/buddy.ts` (the request principal, the chat id, optional `instructions`, `procedureSignal(signal)`), with a strict output schema for `CompactResult` in `@orb/contracts/chat`. When the request carries no instructions the verb reads the room preset's `compaction.instructions` through the resolution the engine uses in `packages/server/src/domain/chat/engine/engine.ts`, then `DEFAULT_COMPACT_INSTRUCTIONS`. The admission entry for `compact` in `packages/server/src/domain/chat/verbs/admission.ts` stays. Refusals follow the buddy's two: a no-op result (`updated: false`) is a quiet 'nothing to compact' notice, as `nothingToCompact` is in `packages/server/src/domain/buddy/contract/errors.ts`, and an empty generation throws `CHAT_OP_CODES.compactionEmpty`, the room's `compactionRefused`. Client: a `useCompactChat` mutation built like `useCompactBuddySession` in `packages/client/src/features/buddy/hooks/use-buddy-mutations.ts` (it invalidates the chat detail read so `compactSummary` refreshes, and its error toast takes the server's reason). Control: a host-only item in the open room's Chat options menu. Add `compact` to the `open` scope in `packages/client/src/features/chat/lib/chat-actions.ts` and its handler in `OpenActionItems` in `packages/client/src/features/chat/components/chat-options-menu.tsx`, shown only when `viewerIsHost` is true and omitted for a member, as the game section is. The compacted marker already shows in the transcript at the context boundary through `renderContextBoundaryDivider` and `CompactSummaryPeek` in `packages/client/src/features/chat/components/compact-summary-peek.tsx`; no new transcript row is needed.

Open point: Three points. (1) Offer the control on every route, or only where the preset's compaction mode is managed? Default: every route, because the marker is our durable portable summary and the history budget otherwise drops old turns silently. (2) Should the Agent SDK runtime's own compaction be shown to the user the same way? Today it reaches the engine as a `compaction` runner event that `provider-bridge.ts` carries as a diagnostic and the agent-sdk log writes as `provider.compaction`; the SDK owns that summary text, not our `chats.compactSummary`. Default: no new transcript marker. (3) Does manual compact keep the preset's `verbatimTail`, or cover through the newest row as the verb does today (it passes no `coveragePoint`)? Default: honour the preset's `verbatimTail`, so the one preset setting means the same on both paths.

Codemod: none. One procedure, one hook and one menu item, each a different shape; hand-edit.

## Why

The verb carries host authority and consent code that no user can reach, and review reasons about a caller that does not exist. The marker is the room's durable, portable summary: on a route the engine does not compact, the history budget drops old turns with no summary at all, so the host needs a way to write one.

## Done when

A host compacts from the Chat options menu and the compacted marker shows at the context boundary in the transcript, proved by a component test that presses the item and sees the divider and its peek. A member sees no item and the procedure refuses a member, proved by a router test with a member principal. A second press with nothing new shows the 'nothing to compact' notice. Instructions left empty use the preset's `compaction.instructions`, proved by a test that reads the instructions the generation received. `ChatService.compact` has a production caller in the router, so `pnpm unwired` no longer lists it, and the service-level tests that call it stay.

## Evidence

Filled at landing: what ran and where its output is.
