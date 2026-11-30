---
kind: adr
status: active
updated: 2026-11-30
---

# The buddy is opt-in, private to its user and independent of core

## Context

The familiar is a companion agent each user keeps. It builds plugins, spends the quota of the user's model, holds a workspace and reads untrusted text. A familiar that appears unasked, serves a second person or travels to another account spends one person's money and exposes one person's work to another. D60 rules the familiar's principal and part of its scope. This entry holds the rest, so each Shape ruling of the buddy plan (`docs/plans/buddy/design.md`) has one home. D363 holds the runtime, D364 the build, D365 the sessions and forks, and D366 the loop and its context.

## Decision

The familiar is optional, private to its user and absent until hatched.

D60 holds these rulings, and this entry does not restate them: the familiar's user only at every door whatever their role, one familiar per user, the hatch verb, the instance switch `EffectiveAppConfig.buddyEnabled`, no sign-in, and grants the user approves.

- On by default, opt-in by hatch. The instance switch is on by default (`DEFAULT_BUDDY_ENABLED`), and an admin can turn it off. Each user still opts in by hatching, and nothing hatches on its own. After the hatch the familiar is a per-user on and off choice the user can flip either way at any time.
- One prompt, which the user can silence. The only thing of the familiar a user sees unasked is the hatch prompt. It asks a user who can speak and has not hatched, while the switch is on, once per visit and never inside a chat room. It says what the familiar can do and that it is optional, from the catalog's `buddy.meet` row. "Not now" asks again on a later visit until `BUDDY_HATCH_PROMPT_ASKS_MAX` answers, "Don't ask again" never asks again, and "Hatch my buddy" opens the Den's hatch. The answer is the user setting `buddy.hatchPrompt`, the one thing the prompt writes. The Den's rail entry stays whatever the answer.
- No footprint before hatch. Until a user hatches the familiar there is no buddy row, no workspace data, no connection role binding and no background workload. The hatch prompt writes only the user's answer to their own settings, and the rail shows only an opt-in entry. The constraint is structural: every familiar record keys on the buddy row or on the agent principal that hatch mints, so a user who never hatches leaves nothing for a door, a role or a workload to find.
- Born with a model. The hatch form names the connection the familiar runs on. The hatch judges it with the binding write's own check before it provisions anything, then binds it to the buddy role. A refused hatch, or a bind that fails after the familiar exists, leaves no footprint.
- Private. The familiar is never shared, exported or cloned into another account, and nobody else commands it. A session belongs to the familiar's user like everything else the familiar holds.
- Same-user restore. A user's backup carries the buddy row, its workspace database and its memories, and restores them for the same user only. The backup holds the familiar as independent parts under `buddy/`: one `agent` part (the context size, the drafts, the chat area's record and the kept facts) and one `session` part per session, each importable alone and in any order. Every part carries the companion, so the part that hatches the familiar writes it. A made-your-own pet sheet restores only when the restoring account owns that image, else the companion takes the default pet. A draft restores only when its kind's parse admits it, and the chat record only into an empty chat area. A restored fact passes secret redaction, and a fact left with nothing is dropped. A fact keeps the consent its part records only when the part names the familiar the account holds by its id. Every other restored fact arrives waiting for its user, because a kept fact is read into every build prompt and a crafted backup must not plant a permanent fact.
- Who a part belongs to. A part names its maker by account id and by login identity: the SSO subject of an account bound to one, with the issuer that verified it (`users.external_issuer`), else the account's handle, never a secret or a token. A restore matches by id first, then by login identity, so the same person's backup restores on a rebuilt box. A subject matches only the same subject from the same issuer, and the box's current sign-in configuration never relabels a recorded one. A part with no issuer matches the subject alone, and only an account that recorded its issuer; an account whose subject no provider verified matches no subject. A handle matches only the same handle key (D257). A part whose id names another account on this box belongs to that account. A part from before login identities matches by id only. Any other restore is refused by name (`buddy_backup_foreign_owner`) before anything is written, and so is a part that names a row another account holds.
- Restore writes. A restore writes nothing while the instance switch is off. Every refusal runs before the familiar is hatched, so a refused part leaves no familiar behind. A write that fails after the hatch removes a familiar that restore hatched, so a failed restore leaves no familiar either. A part with a stamp later than the restore time is refused. The facts, the chat and loop records, the snapshots and the blobs a part carries each have a size cap in `packages/server/src/primitives/serde/buddy/index.ts`. Rows go under the principal the restoring account holds, minted with its companion as a hatch mints it, never under an id the file names, and a restore only adds rows. A backup carries no grants and a restore installs none, because the file is unsigned and grants are the user's approval on this box: the user approves them on the hatch-time approval screen the first time the familiar needs one. A restore into a familiar the account still holds keeps that familiar's grants.
- Accepted restore edges. The restorer already holds the file and its contents, so a match decides only which account a part lands in. These stand as ruled:
  - A part made by a handle account never restores into an SSO account, nor the reverse, because a handle and a subject cannot be compared; the refusal names which side signs in which way.
  - Forward-header without a uid header stores no subject, so that account matches by handle like any local account.
  - Every single-user box gives its owner the same default handle, so those owners match each other: the rebuilt-box case.
  - The id check protects only while the maker's row exists, so a new account that takes a deleted account's handle matches its parts.
  - A case variant or a look-alike of a handle matches, because D257 makes it that handle.
- Plugins only, core independent. The familiar builds and changes ordinary plugins on the existing plugin system and never edits Orbweaver. No core feature depends on it: no other domain imports `domain/buddy`, and a core failure reports its own error and never sends the user to the familiar.
- Growth never gates capability. Personality, memories, forms, celebrations and approved skills are flavor that records real work, never an unlock.

Homes: the instance switch in `packages/server/src/domain/settings/effective-config/layer.ts` and `packages/contracts/src/settings/index.ts`; the hatch verb in `packages/server/src/domain/buddy/verbs/hatch.ts`; the hatch prompt in `packages/client/src/features/buddy/anchors/hatch-prompt-dialog.tsx`, its words in `packages/contracts/src/settings-catalog/buddy.ts` and its answer beside the switch in `packages/contracts/src/settings/index.ts`; backup and restore beside D136 in `packages/server/src/domain/buddy/verbs/portability.ts` and `packages/server/src/primitives/serde/buddy/index.ts`; the login identity and the match of a recorded account in `packages/server/src/domain/sessions/verbs/login-identity.ts`, and the box's subject issuer in `packages/server/src/infra/auth/config.ts`; the workspace database in D363.

## Consequences

A user who never hatches has no buddy row, no job and no spend. They see the hatch prompt until they answer it. The owner-only rule stays the one rule D60 states, because this entry adds no second door. A restored backup never seeds a familiar in another account, so that account hatches its own. The buddy plan's test plan names the cases for opt-in, decline, the instance switch and restore.

## Alternatives rejected

- The familiar editing Orbweaver's own code: rejected, the project owner ruled it builds ordinary plugins only.
