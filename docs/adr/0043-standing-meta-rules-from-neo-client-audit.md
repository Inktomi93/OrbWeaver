---
kind: adr
status: active
updated: 2026-09-23
---

# Standing meta-rules from the neo client audit

## Context

Not recorded in the ledger row.

## Decision

The neo-client audit's standing meta-rules (current client law: `client-architecture-lockdown.md` §0 and `client-architecture-state-and-gates.md` §12): (1) **no directory is exempt from a boundary rule** — exemption zones become rot zones; no `_shared` drawer exists; `@orb/ui` sits under the same token gates. (2) **Every footgun is carried by STRUCTURE, never a remembered convention** — `createSavedEntityForm`/`createAutosaveEntityForm` own the form footguns (autosave's type has `reset` removed). (3) **The tRPC router + `@orb/contracts` ARE the cross-feature contract** — legit cross-feature reads call the public front door. Sealed primitives: `virtual-list`/`message-list` (TanStack Virtual with `directDomUpdates`+`containerRef` per D54), `charts` = ECharts (per D52), `sortable` (@dnd-kit), the `ChatHandle` discriminated `committed|draft` type, the central `invalidation.ts` seam (one event→queryFilter map). Streaming: Streamdown owns parse/repair/security (two-policy seam: `trusted` AI output vs `untrusted` cards/other-users); `useSmoothText` stays the pacer (sealed, grapheme-safe); version floor ≥2.5 + error-boundaried lazy chunks + the golden streaming `code-fence` test. Born-compliant sequencing: primitives + codegen + gates ship BEFORE any feature agent runs. queryKeys are 100% tRPC-codegen (`no-array-literal-querykey`); `persist-shape-needs-version`; typed-`testId`. \[D333 rider: the two named custom gates died with the gate retirement — zero hits repo-wide across the lint surfaces; tRPC-codegen queryKeys and versioned persist shapes stand as conventions with no named enforcement. The `invalidation.ts` seam citation STANDS: its header still declares the one chokepoint, with the carrier/reads companions routing beside it.]

## Consequences

Not recorded in the ledger row.

## Alternatives rejected

Not recorded in the ledger row.
