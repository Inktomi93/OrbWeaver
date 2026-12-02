---
kind: adr
status: active
updated: 2026-11-30
---

# The buddy is opt-in, private to its user and independent of core

## Context

The familiar is a companion agent each user keeps. It builds plugins, spends the quota of the user's model, holds a workspace and reads untrusted text. A familiar that appears unasked, serves a second person or travels to another account spends one person's money and exposes one person's work to another. D60 rules the familiar's principal and part of its scope. This entry holds the rest, so each Shape ruling of the buddy plan (`docs/plans/buddy/design.md`) has one home. D363 holds the runtime, D364 the build, D365 the sessions and forks, D366 the loop and its context, D368 the backup and restore, and D369 the workspace database.

## Decision

The familiar is optional, private to its user and absent until hatched.

D60 holds these rulings, and this entry does not restate them: the familiar's user only at every door whatever their role, one familiar per user, the hatch verb, the instance switch `EffectiveAppConfig.buddyEnabled`, no sign-in, and grants the user approves.

- On by default, opt-in by hatch. The instance switch is on by default (`DEFAULT_BUDDY_ENABLED`), and an admin can turn it off. Each user still opts in by hatching, and nothing hatches on its own. After the hatch the familiar is a per-user on and off choice the user can flip either way at any time.
- One prompt, which the user can silence. The only thing of the familiar a user sees unasked is the hatch prompt. It asks a user who can speak and has not hatched, while the switch is on, once per visit and never inside a chat room. It says what the familiar can do and that it is optional, from the catalog's `buddy.meet` row. "Not now" asks again on a later visit until `BUDDY_HATCH_PROMPT_ASKS_MAX` answers, "Don't ask again" never asks again, and "Hatch my buddy" opens the Den's hatch. The answer is the user setting `buddy.hatchPrompt`, the one thing the prompt writes. The Den's rail entry stays whatever the answer.
- No footprint before hatch. Until a user hatches the familiar there is no buddy row, no workspace data, no connection role binding and no background workload. The hatch prompt writes only the user's answer to their own settings, and the rail shows only an opt-in entry. The constraint is structural: every familiar record keys on the buddy row or on the agent principal that hatch mints, so a user who never hatches leaves nothing for a door, a role or a workload to find.
- Born with a model. The hatch form names the connection the familiar runs on. The hatch judges it with the binding write's own check before it provisions anything, then binds it to the buddy role. A refused hatch, or a bind that fails after the familiar exists, leaves no footprint.
- Private. The familiar is never shared, exported or cloned into another account, and nobody else commands it. A session belongs to the familiar's user like everything else the familiar holds. Deleting the familiar leaves no footprint: its companion, drafts, workspace rows, packed-drawing listings, hatch run and build work go, while the user's own image assets stay theirs.
- Backup and restore. D368 holds the same-user restore, whose part a part belongs to, what a restore writes, and the accepted restore edges.
- Plugins only, core independent. The familiar builds and changes ordinary plugins on the existing plugin system and never edits Orbweaver. No core feature depends on it: no other domain imports `domain/buddy`, and a core failure reports its own error and never sends the user to the familiar.
- Growth never gates capability. Personality, memories, forms, celebrations and approved skills are flavor that records real work, never an unlock.

Homes: the instance switch in `packages/server/src/domain/settings/effective-config/layer.ts` and `packages/contracts/src/settings/index.ts`; the hatch verb in `packages/server/src/domain/buddy/verbs/hatch.ts`; the hatch prompt in `packages/client/src/features/buddy/anchors/hatch-prompt-dialog.tsx`, its words in `packages/contracts/src/settings-catalog/buddy.ts` and its answer beside the switch in `packages/contracts/src/settings/index.ts`; the workspace database in D369; backup and restore in D368.

## Consequences

A user who never hatches has no buddy row, no job and no spend. They see the hatch prompt until they answer it. The owner-only rule stays the one rule D60 states, because this entry adds no second door. A restored backup never seeds a familiar in another account, so that account hatches its own. The buddy plan's test plan names the cases for opt-in, decline, the instance switch and restore.

## Alternatives rejected

- The familiar editing Orbweaver's own code: rejected, the project owner ruled it builds ordinary plugins only.
