---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: server
lane: wt/agent-ad75902bc6a995206
plan: unwired-code
---

# Wire the server members whose reader is missing that the unwired judge pass found

## What

- `CreateInstanceOutcome.log` (packages/server/src/domain/plugin/contract/service.ts): a failed instance carries the plugin's log, and the activation caller drops it; the plugin page should show it with the failure
- `CreateInstanceOutcomeOut.log` (packages/server/src/infra/plugin-host/contract/port.ts): with CreateInstanceOutcome.log: the failed instance's plugin log is dropped before the plugin page
- `commitMessageSchema.attachmentAssetIds` (packages/server/src/transport/trpc/routers/chat.ts): Simple send drops the composer's attachments (client chat/hooks/use-composer-utilities.ts:51) though the server stores them (server chat/verbs/turn.ts:2027)
- `refineryRouter.runStage.rewriteRunId` (packages/server/src/transport/trpc/routers/refinery.ts): analyze can run against an older rewrite on the server, and the client variants an older rewrite only for apply (scout aaa225)

## Why

Each member carries data a production path should act on, and the reader that would act on it is missing, so the behaviour the member exists for never happens.

## Done when

Each listed member has its production reader and a test that fails without it; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
