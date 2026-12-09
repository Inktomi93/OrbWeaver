---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,1,1,1,1
area: server
plan: package-and-domain-layering
---

# Embeddings and persona stop reaching up into chat

## What

Move the memory-enabled read embeddings takes from chat (`IsMemoryEnabledOp`, `emptyMemoryScope`; late-bound at `packages/server/src/entry/compose/services.ts`) below chat or into a port embeddings declares and chat fills; redeclare persona's `requireChatMember` and `setChatActivePersona` (`packages/server/src/domain/persona/contract/service.ts`) as persona-owned ports chat fills. Evidence: `reports/scout/2026-12-09-domain-placement.md`, `reports/scout/2026-12-09-domain-wiring-census.md`.

## Why

Two entities call up into rooms, which the tier table refuses and which forces a late-bind at construction.

## Done when

Neither embeddings nor persona types an op from chat, the memory-enabled late-bind is gone, and the embeddings and persona suites pass.

## Evidence

Filled at landing: what ran and where its output is.
