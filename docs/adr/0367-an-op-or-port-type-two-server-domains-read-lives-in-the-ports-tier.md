---
kind: adr
status: active
updated: 2026-12-14
---

# An op or port type that two server domains read lives in the server ports tier, with its params

## Context

A shape crosses a package boundary only when two packages read it; otherwise its home is the owning domain's `contract/`. An injected op is the parameter type a second server domain also reads: automation implements `DeleteRuleOp` and `ListRulesOp`, which `domain/roster-preset` consumes, and chat implements `AddCharacterToChatOp`, which `domain/roster-preset` and `domain/rpg` consume. In `@orb/contracts` such a type sits beside the wire, so the unwired scan cannot tell a wire shape from an internal one, a port change re-checks the client, and the domain graph has to be read through file names.

## Decision

An op or port type that two or more server domains read lives in the server ports tier, one `packages/server/src/ports/<domain>.ts` or `packages/server/src/ports/<domain>.needs.ts` file per domain, with every params and result type it names. `@orb/contracts` keeps only the wire. The implementing domain types its verb with the ports-tier params type; it does not restate it in its own `contract/params.ts`. A params type that only its owning domain reads, and that no port names, lives in that domain's `contract/params.ts`.

- `ports/<domain>.ts` holds the ops a domain provides. Only a domain of a higher `DOMAIN_TIERS` rank imports it (a use edge).
- `ports/<domain>.needs.ts` holds the ports a domain declares for others to fill. A domain of any rank implements it (an implement edge).
- A call from a domain into a domain of the same or a higher rank is refused. Its type becomes the caller's need, in `ports/<caller>.needs.ts`, and the higher domain fills it.
- A ports file imports types only from `@orb/contracts`, `@orb/kit`, `packages/server/src/primitives/` and a ports file of a strictly lower `DOMAIN_TIERS` rank, use or needs. It never imports a ports file of its own rank or a higher one, so every edge between ports files points down the tiers.

Constraints that hold the ruling:

- `domain-no-cross-feature` in `.dependency-cruiser.ts` refuses an import from one server domain into another, so the consuming domain cannot read the op from the implementing domain's `contract/`.
- The generated `domain-tier-<tier>-<row>` rules in `.dependency-cruiser.ts` refuse a use-port import at the same or a higher rank (`tooling/src/floor/shared-facts/domain-tiers.ts` holds the table).
- The generated `ports-file-imports-lower-ports-<folder>` rules in `.dependency-cruiser.ts` refuse a ports file that imports a ports file of its own rank or a higher one.
- policy `ports-file-imports-shared-homes` refuses a ports file that imports anything but `@orb/contracts`, `@orb/kit`, server primitives and ports files.
- policy `ports-file-placed-folder` and policy `ports-file-placed-folder-reader` refuse a ports file named for no `DOMAIN_TIERS` folder, and any import of one.
- One home per shape: declaring the op in the consumer and the params again in the implementer makes two copies of one shape.

The unwired ports census (`tooling/src/unwired/scans/shapes/ports.ts`) plans each server-to-server type still in contracts into its ports file.

## Consequences

A new cross-domain op lands its type and params in one ports file together, and a reviewer finds both beside the op. A contracts type that no package but the server reads is a finding of the ports census, not wire.

## Alternatives rejected

- Keep the op and its params in `@orb/contracts`: contracts then mixes wire vocabulary with server-internal ports.
- Move the params into the implementing domain's `contract/params.ts` and the op into the consumer's `contract/`: the consumer then restates the params, which is a second copy of one shape.
- Move both into the implementing domain's `contract/`: the consumer's import is a cross-feature import that `domain-no-cross-feature` refuses.
- Op and port types in each lower domain's contracts module: a port change would still re-check the client.
