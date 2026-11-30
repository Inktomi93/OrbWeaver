---
kind: adr
status: active
updated: 2026-11-29
---

# An injected op that two server domains read keeps its type and its params in contracts

## Context

A shape crosses a package boundary only when two packages read it; otherwise its home is the owning domain's `contract/`. The unwired shapes scan reported `ListRulesParams`, `DeleteRuleParams`, `AddCharacterToChatParams` and `ChatScopedParams` as contracts shapes that only their owning domain reads. Each one is the parameter type of an injected op that a second server domain also reads: automation implements `DeleteRuleOp` and `ListRulesOp`, which `domain/roster-preset` consumes, and chat implements `AddCharacterToChatOp`, which `domain/roster-preset` and `domain/rpg` consume.

## Decision

An injected op that two or more server domains read keeps its op type and every params type it names in `packages/contracts`, beside the op. The implementing domain types its verb with that params type; it does not restate it in its own `contract/params.ts`. A params type that only its owning domain reads, and that no contracts op names, lives in that domain's `contract/params.ts`.

Two constraints hold the ruling:

- `domain-no-cross-feature` in `.dependency-cruiser.ts` refuses an import from one server domain into another, so the consuming domain cannot read the op from the implementing domain's `contract/`.
- One home per shape: declaring the op in the consumer's `contract/` and the params again in the implementer's `contract/params.ts` makes two copies of one shape.

Homes:

- `packages/contracts/src/automation/index.ts`: `DeleteRuleParams`, `ListRulesParams`, `DeleteRuleOp`, `ListRulesOp`.
- `packages/contracts/src/chat/seat-ops.ts`: `AddCharacterToChatParams`, `AddCharacterToChatOp`, and the other host roster ops.
- `packages/contracts/src/chat/owner-ops.ts`: `ChatScopedParams`, the base of every chat-scoped params type in contracts and in `packages/server/src/domain/chat/contract/params.ts`.

The unwired shapes scan credits an op's params to the op's second reader: a restated pair is deliberate under this decision only when both sides are a type a contracts op's parameter names, or that such a type extends, and two server domains read each op. A domain's own type that restates one of them stays reported, since the Decision forbids that second copy (`tooling/src/unwired/graph/shapes.ts`, proved by `tests/tooling/unwired/shapes-op-params.int.test.ts`).

## Consequences

A params type read through a contracts op is a two-reader shape, not an unread contracts member. A new cross-domain op lands its type and params in contracts together, and a reviewer finds both beside the op.

## Alternatives rejected

- Move the params into the implementing domain's `contract/params.ts` and the op into the consumer's `contract/`: the consumer then restates the params, which is a second copy of one shape.
- Move both into the implementing domain's `contract/`: the consumer's import is a cross-feature import that `domain-no-cross-feature` refuses.
