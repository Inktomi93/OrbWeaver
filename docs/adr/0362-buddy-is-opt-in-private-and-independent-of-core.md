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

- No prompt, a plain toggle. Nothing hatches or prompts on its own. The buddy is a per-user on and off choice the user can flip either way at any time; there is no separate declined state.
- No footprint before hatch. Until a user hatches the buddy there is no buddy row, no workspace data, no connection role binding and no background workload. The prompt carries nothing of the buddy, and the rail shows only an opt-in entry. The constraint is structural: every buddy record keys on the buddy row or on the agent principal that hatch mints, so a user who never hatches leaves nothing for a door, a role or a workload to find.
- Private. The buddy is never shared, exported or cloned into another account, and nobody else commands it. A session belongs to the buddy's user like everything else the buddy holds.
- Same-user restore. A user's backup carries the buddy row, its workspace database and its memories. A restore brings them back for the same user only, never into another account. Each workspace row carries the buddy's user id and agent principal id, so a restore into another account has no owner to attach the rows to. The backup carries the buddy as independent parts under `buddy/`: one `agent` part (the context size, the drafts, the chat area's record and the facts the buddy keeps) and one `session` part per session (with its limit and its memory calls), each importable alone and in any order. Every part carries the companion, so whichever part hatches the buddy writes it, and a held buddy keeps its own. A made-your-own pet sheet restores only when the restoring account owns that image, else the companion takes the default pet. A draft restores only when its kind's parse admits it for the restoring account, and the chat record restores only into an empty chat area. A restored fact passes the same secret redaction an extracted fact does, a fact left with nothing else is dropped, and each keeps its consent: a fact waiting for its user still waits, so recall never reads it. A part names the account that made it by its id and by its login identity: the SSO subject of an account bound to one with the identity provider that issued it, else the account's handle, never a secret or a token. Account ids are random per install, so a restore matches the restoring account by id first, then by login identity, and the same person's backup restores on a rebuilt box. `users` stores no issuer, so a subject's issuer is the one provider the box's sign-in verifies: the OIDC issuer, or the signed forward-header JWT issuer. A subject matches only the same subject from the same issuer. A part with no issuer matches the subject alone, and only on a box with exactly one configured issuer; a box with none matches no subject. A handle matches only a handle with the same handle key (D257), so a subject never matches a handle of the same text. A part whose id names another account on this box belongs to that account, whatever identity it records. A part written before parts carried a login identity matches by id only. A restore into any other account is refused by name (`buddy_backup_foreign_owner`) before anything is written, and a part that names a row another account holds is refused whole. A restore follows the instance switch and writes nothing while it is off. Every refusal a part can draw, its structure and the rows it names included, runs before the buddy is hatched, so a refused part leaves no buddy behind. It writes rows under the principal the restoring account holds, minted with its companion as a hatch mints it, never under an id the file names, and it adds rows without updating or deleting one. A backup carries no grants and a restore installs none: a buddy a restore hatches comes back with no grants, and the user approves them on the hatch-time approval screen the first time the buddy needs one, because the file is unsigned and grants are the user's approval on this box. A restore into a buddy the account still holds keeps that buddy's grants.
- Accepted restore edges. The restorer already holds the file and its contents, so a match decides only which account a part lands in. These stand as ruled:
  - A part made by a handle account never restores into an SSO account, nor the reverse, because a handle and a subject cannot be compared; the refusal names which side signs in which way.
  - Forward-header without a uid header stores no subject, so that account matches by handle like any local account, because the proxy's handle is that box's sign-in key.
  - Every single-user box gives its owner the same default handle, so those owners match each other: that is the rebuilt-box case this rule serves.
  - The id check protects only while the maker's row exists, so a new account that takes a deleted account's handle matches its parts: the file holder chose to restore them.
  - A case variant or a look-alike of a handle matches, because D257 makes it that handle.
- Plugins only, core independent. The buddy builds and changes ordinary plugins on the existing plugin system and never edits Orbweaver. No core feature depends on it: no other domain imports `domain/buddy`, and a core failure reports its own error and never sends the user to the buddy.
- Growth never gates capability. Personality, memories, forms, celebrations and approved skills are flavor that records real work, never an unlock.

Homes: the instance switch in `packages/server/src/domain/settings/effective-config/layer.ts` and `packages/contracts/src/settings/index.ts`; the hatch verb in `packages/server/src/domain/buddy/verbs/hatch.ts`; backup and restore beside D136 in `packages/server/src/domain/buddy/verbs/portability.ts` and `packages/server/src/primitives/serde/buddy/index.ts`; the login identity and the match of a recorded account in `packages/server/src/domain/sessions/verbs/login-identity.ts`, and the box's subject issuer in `packages/server/src/infra/auth/config.ts`; the workspace database in D363.

## Consequences

A user who never hatches has no row, no job and no prompt text from the buddy. The owner-only rule stays the one rule D60 states, because this entry adds no second door. A restored backup never seeds a buddy in another account, so that account hatches its own. The buddy plan's test plan names the cases for opt-in, decline, the instance switch and restore. Not yet built.

## Alternatives rejected

- The buddy editing Orbweaver's own code: rejected, the project owner ruled it builds ordinary plugins only.
- Shared buddy sessions: rejected, a session belongs to the buddy's user like everything else the buddy holds.
- Growth that gates capability, such as a level a user must reach before the buddy builds a provider: rejected, growth is flavor and never an unlock.
