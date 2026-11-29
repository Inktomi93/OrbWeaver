---
kind: adr
status: active
updated: 2026-11-29
---

# The buddy is opt-in, private to its user and independent of core

## Context

The buddy is a companion agent each user keeps. It builds plugins, spends the quota of the user's model, holds a workspace and reads untrusted text. A buddy that appears unasked, serves a second person or travels to another account spends one person's money and exposes one person's work to another. D60 rules the buddy's principal and states part of its scope. This entry holds the rest of the scope, so each Shape ruling of the buddy plan (`docs/plans/buddy/design.md`) has one home in the ledger. D363 holds the runtime, D364 the build, D365 the sessions and forks, and D366 the loop and its context.

## Decision

The buddy is optional, private to its user and absent until hatched. Not yet built: the buddy feature as a whole.

D60 holds these rulings, and this entry does not restate them: the buddy's user only at every door whatever their role, one buddy per user, the hatch verb, the instance switch `EffectiveAppConfig.buddyEnabled`, no sign-in, and grants the user approves.

- No prompt, lasting decline. Nothing hatches or prompts on its own. Declining is a lasting choice, and the user can reverse it later. The decline is a per-user setting in the user settings tier (`docs/law/Spine-Config-and-Serialization.md`), because no buddy row exists before a hatch.
- No footprint before hatch. Until a user hatches the buddy there is no buddy row, no workspace data, no connection role binding and no background workload. The prompt carries nothing of the buddy, and the rail shows only an opt-in entry. The constraint is structural: every buddy record keys on the buddy row or on the agent principal that hatch mints, so a user who never hatches leaves nothing for a door, a role or a workload to find.
- Private. The buddy is never shared, exported or cloned into another account, and nobody else commands it. A session belongs to the buddy's user like everything else the buddy holds.
- Same-user restore. A user's backup carries the buddy row, its workspace database and its memories. A restore brings them back for the same user only, never into another account. Each workspace row carries the buddy's user id and agent principal id, so a restore into another account has no owner to attach the rows to.
- Plugins only, core independent. The buddy builds and changes ordinary plugins on the existing plugin system and never edits Orbweaver. No core feature depends on it: no other domain imports `domain/buddy`, and a core failure reports its own error and never sends the user to the buddy.
- Growth never gates capability. Personality, memories, forms, celebrations and approved skills are flavor that records real work, never an unlock.

Homes: the instance switch in `packages/server/src/domain/settings/effective-config/layer.ts` and `packages/contracts/src/settings/index.ts`; the hatch verb in `packages/server/src/domain/buddy/verbs/hatch.ts`; backup and restore in the stored-data and portability homes beside D136; the workspace database in D363.

## Consequences

A user who never hatches has no row, no job and no prompt text from the buddy. The owner-only rule stays the one rule D60 states, because this entry adds no second door. A restored backup never seeds a buddy in another account, so that account hatches its own. The buddy plan's test plan names the cases for opt-in, decline, the instance switch and restore. Not yet built.

## Alternatives rejected

- The buddy editing Orbweaver's own code: rejected, the project owner ruled it builds ordinary plugins only.
- Shared buddy sessions: rejected, a session belongs to the buddy's user like everything else the buddy holds.
- Growth that gates capability, such as a level a user must reach before the buddy builds a provider: rejected, growth is flavor and never an unlock.
