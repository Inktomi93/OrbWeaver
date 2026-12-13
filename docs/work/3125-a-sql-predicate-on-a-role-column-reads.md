---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: S
scores: 3,2,3,1,3
area: tooling
plan: typed-enforcers
---

# A SQL predicate on a role column reads the role's meaning from the identity contracts

## What

`orb/no-role-comparison` sees JavaScript comparisons only. Drizzle predicates such as `eq(chatParticipants.role, "host")` and `eq(users.role, "owner")` spell the room host and the box owner inline in many persistence and verb files, for example `packages/server/src/domain/discovery/persistence/embed-store-reads.ts` and `packages/server/src/domain/sessions/persistence/users.ts`. The derived lists now live in the identity contracts (`HOST_ROLES` and `OWNER_ROLES` in `packages/contracts/src/identity/index.ts`).

Codemod: yes. The sites are one shape: an inline role literal in a drizzle `eq` on a role column. Run `tooling/src/codemods/literal-to-binding`, which rewrites exact string literals to a production binding in the files a plan lists and imports the binding once; the binding is the role constant from the identity contracts. Add that owner first if it does not exist. Close with the rule this item adds, on at zero.

Wording correction: the one owner is the identity contracts' role predicate (`isHostRole` and `userRoleSatisfies`); the codemod rewrites each site to that owner, and the What and Done when name the same owner.

## Why

Each inline SQL spelling is a second place that decides which role holds room authority or owns the box, and the rule stays green on it.

## Done when

Every SQL predicate on `users.role` or `chat_participants.role` takes its values from a list derived from `isHostRole` or `userRoleSatisfies`, and a type-aware rule refuses a role literal or role-typed value passed to a drizzle comparison on a role column.

## Evidence

Filled at landing: what ran and where its output is.
