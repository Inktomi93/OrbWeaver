---
kind: work
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 1,2,1,1,1
area: server
plan: package-and-domain-layering
---

# A domain composes only in service.ts, and its contract states types without reading its implementation

## What

Owner asked to "check the consistency of this rule and find what we actually use for comp root and what would be the cleanest most proper way forward that is consistent" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Survey: every server domain has `service.ts`; out-of-service ops build their own context in `verbs/` (`createReactAsCharacter` in `chat/verbs/reactions.ts`, `chat/verbs/post-narrator-message.ts`, `chat/verbs/set-rpg-pointer.ts`, the other chat verbs importing `createChatContext`, `rpgToolDefinitions` in `rpg/tools/index.ts`, `rpg/chat-ops/index.ts`, the `rpg/tools/rounds` files importing `createRpgRoundsContext`), and `import/verbs/installer-character.ts`, `import/verbs/portable-imports.ts` and `import/loader/profile-directory.ts` call `createImportService`. Of the domain contract files, only `chat/contract/bound-backfill.ts` and `chat/contract/publication.ts` derive types from their own implementation (`typeof backfillMemory`, `typeof createChatBus`); `chat/contract/import.ts` and `persona/contract/import.ts` already state the house form, an explicit interface. Fix: `service.ts` builds each context once and exports the out-of-service ops (tool definitions, reaction ops) built from it; verbs, tools and loaders receive the context or an injected service factory; the two chat contracts state their interfaces and the implementation satisfies them. Record in Core-0 §4 that `service.ts` is the only caller of a `context.ts` builder and of `createXService`, and that `contract/` imports types only from lower layers and other domains' front doors, never from its own domain's implementation. Add dependency-cruiser rules for both.

Design correction: law 2 forbids restating a shape by hand, so this item needs a carve-out in the same commit: a port interface in a domain `contract/` is type-first, and the implementation is checked against it by a declared parameter or return type, never by an unexplained `satisfies`.

Cake measurement (deja:97933d8c-900f-4f62-977c-25fff656bf66, the cake lane's `cbcake-dependency-cake.md`): generate `domain-slot-contract-states-types`, `domain-slot-below-composition`, `domain-slot-substrate-below-persistence`, `domain-slot-persistence-below-subsystems` and `domain-slot-subsystems-below-verbs` with `$1` own-domain groups from a `DOMAIN_TEMPLATE` table. The required rules `domain-door-forwards-service` and `domain-service-reads-contract` are at zero now. The substrate and persistence sites read a domain root `constants.ts`; move each into `contract/` (orchestrator ruling under the owner's delegation).

## Why

Core-0 §4 names `service.ts` the composition root and `contract/` the typed surface, but nothing says who may build a context or what a contract may type from, so a few domains grew second roots in `verbs/` and contracts that depend on their implementation, which closes folder cycles.

## Done when

Core-0 §4 states both rules, no file but a domain's `service.ts` imports its `context.ts` builders or calls its `createXService`, no `contract/` file imports its own domain outside `contract/`, every `domain-slot-*` rule and both required rules are in `.dependency-cruiser.ts` on at zero, and each refuses a planted edge.

## Evidence

Filled at landing: what ran and where its output is.
