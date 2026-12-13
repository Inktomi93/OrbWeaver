---
kind: adr
status: active
updated: 2026-12-13
---

# Subsystem calls and another domain's rows arrive through injected ops

## Context

Verbs reached named subsystems through substrate mediators, and chat read the characters, personas and assets tables directly. Substrate is ruled pure, and a domain owns its tables, so both hid edges the tier rules could not judge.

## Decision

Subsystem calls are composition-injected. A verb reaches a named subsystem, and one subsystem reaches another, only through ops the domain's composition root (`service.ts` or `context.ts`) builds and injects. `substrate/` never mediates a subsystem; it stays pure. Policy `domain-substrate-no-io`, policy `domain-substrate-mediates-subsystems` and policy `domain-no-cross-subsystem` refuse the old paths.

Another domain's rows arrive through owner-built ops. A domain reads another domain's table only through an op the owner builds and the composition root injects. A plain read is a value op: it takes ids and returns rows, and the consumer applies its own scope rule to them. A read that must stay inside one of the consumer's statements, because splitting it would open a time-of-check gap or make a search unbounded, is a fragment op. The owner returns a drizzle `SQL` predicate built only from the column reference and values the consumer hands in. It has no raw string interpolation, and it names no table the consumer could join. The owner keeps its schema and the predicate's shape. Which owner a fragment tests is the consumer's argument, so a guard that tests an owner takes a witness minted by the read that resolved the row as that owner's (`OwnedCharacter`, `OwnedAsset`), and a loose owner id fails to compile. Chat's four fragments live in `packages/server/src/domain/character/persistence/chat-reads.ts` and `packages/server/src/domain/assets/persistence/chat-reads.ts`: `characterNameLikeSql` (the chat library's name search inside the keyset query), `characterOwnedSql` (the import dedup preview), and `assetExistsSql` with and without an owner (the owned and carried background guards).

Each owner builder is one factory per op, assembled in `packages/server/src/entry/compose/chat-owner-reads.ts`. ESLint's `no-restricted-imports` refuses the three tables anywhere under chat.

## Consequences

Subsystem edges and cross-domain reads are visible to the tier rules and to tsc. A read that needs one statement keeps it, under an owner-built predicate the consumer cannot widen.

## Alternatives rejected

Carry the op bundles on ChatContext: typed in contract/ and read off the implementation, they closed type-only cycles that no-circular refuses. Let chat join the owner tables directly: the owner loses its schema and the scope rule lives in two places.
