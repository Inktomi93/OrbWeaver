---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: contracts
lane: wt/agent-a63175dc57820d914
plan: unwired-code
---

# Wire the contracts members whose reader is missing that the unwired judge pass found

## What

- `PromptTransformResult.transformId` (packages/contracts/src/chat/bus.ts): the abort variant names its transform (server domain/chat/substrate/prompt-transforms.ts:135) but the turn's abort path reads only reason; the abort notice should name the rule that stopped the turn, as 3762 does for other automation notices
- `generationCapabilitySchema.tools.parallel` (packages/contracts/src/inference/capability/generation.ts): curated rows state parallel tool support (inference capability/sources/curated/anthropic.ts:61,177) and the advertised source fills it (openai-compat.ts:129), but no plan or wire builder reads it; owner ruling: inference request-shaping params stay and get wired
- `prefixCacheSchemas.*` (packages/contracts/src/inference/cache-policy.ts): resolve-cache writes the prefix format (inference funnel/resolve-cache.ts:21,41) and no wire builder or plan reads prefix.format (rg: no reader); owner ruling: inference request-shaping params stay and get wired
- `notificationEventSchema.chatId` (packages/contracts/src/notifications/index.ts): every variant carries its room (server `domain/automation/engine/arm-executors.ts`:289, dispatch.ts:157), and the inbox opens a chat only for accept variants (client notification-bell.tsx:169-205); a notice row should open the room it is about
- `chatInjectionInputSchema.order` (packages/contracts/src/chat/assemble.ts): the server applies order (server domain/chat/verbs/chat-lifecycle.ts:624) and SillyTavern injections carry it, but the injection editor leaves it out on purpose for v1 (client chat/lib/injection-row-model.ts:9); a stored value with no control

## Why

Each member carries data a production path should act on, and the reader that would act on it is missing, so the behaviour the member exists for never happens.

## Done when

Each listed member has its production reader and a test that fails without it; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
