---
kind: adr
status: active
updated: 2026-11-29
---

# Agents are first-class principals

## Context

Not recorded in the ledger row.

## Decision

Agents are first-class principals. `Spine-Identity-and-Auth.md` §4 states what is on the tree; this entry is the ruling, and a part marked "not yet built" is design of record.

**The principal.** An agent is its own `users` row: `kind` `agent` (a member of the `USER_KINDS` tuple in `@orb/contracts/identity`, never an `isAgent` boolean) and `ownerUserId` set to the human who owns it. The `ownerUserId` self-FK cascades, so deleting the owner deletes the agent, with no reaper. The `users_agent_shape` CHECK (`packages/db/src/schema/users.ts`) makes an agent row loginless, `role='user'` and owned: no password hash, no external id, an owner. `users_human_shape` keeps a human row unowned.

**Two walls hold the capability ceiling.**

1. An agent is sessionless and never a `Principal`. `Principal` has no kind field, and every construction site that reads a `users` row refuses an agent row: `sessions.validate` joins only `kind='human'` rows, every handle-keyed sign-in, provisioning and invite read in `packages/server/src/domain/sessions/persistence/users.ts` matches only humans, and the frozen-host bridge (`createHostPrincipalResolver`, `packages/server/src/entry/auth/seam.ts`) throws for an agent id. A login, proxy header or IdP claim that presents an agent's handle is refused and creates no account. Chat's synthetic host `Principal` (`packages/server/src/entry/compose/chat.ts`) reads no row: it keys on the owner of a character, persona or card, which only a `Principal` writes, so an agent id never reaches it. A change that lets an agent own such a row gives that mint a kind refusal first.
2. The one runtime gate is `canAgent(actor, action, resource)` over the closed `AGENT_ACTIONS` tuple, decided at the kernel in `packages/server/src/domain/guards/guard.ts`. An action outside the tuple cannot be spelled. `canAgent` is a mapped `Record` over the tuple, so a new action fails `tsc` until it has a decision row. The tuple is `workspace-write`, `build`, `test-run`, `propose` and `settings`: a member exists only while a server read of `canAgent` gates something on it. Talking with the buddy is not a grant. `settings` is the settings grant: the buddy may propose a change to an allowlisted user setting, or, when its user is an admin or the owner, to an instance setting that user's role allows (the `instanceSettings` kind in `packages/contracts/src/buddy/index.ts`), and only its user's approval applies it. Three switches fail every `canAgent`: `users.enabled` off on the agent row, `users.enabled` off on its owner's row, and the instance switch off. `canAgent` decides over a standing its caller reads fresh for each decision, never over a session, and each refusal names its switch or the missing grant. Its first consumer is the buddy's custom-command grant re-check.

**The buddy is the agent built today.** Its rules:

- The buddy's user only. The buddy's user is the human its agent row's `ownerUserId` names. Nobody else reaches the buddy at any door, whatever their role: a user with the owner role, an admin, a room host and a room co-member are refused like anyone else. No buddy verb takes a target user id; each acts for its caller.
- Opt-in. The user hatches the buddy (`buddy.hatch`, `packages/server/src/domain/buddy/verbs/hatch.ts`). Nothing hatches on its own. One buddy per user: the mint (`provisionAgentPrincipal` in `domain/sessions`, the one `users` writer) is idempotent per owner and writes only where the owner is an enabled human who owns no agent yet, inside the insert statement. It finds an existing agent only while its owner is an enabled human.
- The instance switch. `EffectiveAppConfig.buddyEnabled` is a runtime toggle an admin sets (`Spine-Config-and-Serialization.md`, nature (b)). It is on by default, and each user still opts in by hatching (D362). Off turns the buddy off for the whole instance: it refuses a hatch with nothing written, and every buddy action fails through `canAgent` (wall two). A hatched buddy's row stays while the switch is off.
- No sign-in. The buddy never signs in and never holds a session or a `Principal` (wall one).
- User-approved grants. The buddy's grant set hangs off its agent principal. The user approves it at hatch and may change it. The plugin host's existing capability and authority checks apply, and a plugin the buddy builds requests at most what the user approves on that plugin's own screen. The grant set is the `agent_grants` rows of the agent principal (`packages/db/src/schema/buddy.ts`), and `buddy.setGrants` replaces it for its caller only. The buddy proposes and never approves: it cannot install, enable, widen grants, create automation rules or change settings.
- The buddy's scope beyond these rules (a per-user on and off toggle, no footprint before hatch, same-user restore, core independence) is D362. Its runtime is D363, its builds and approvals are D364, its sessions and forks are D365, and its loop, context and skills are D366.
- Admin surfaces exclude agents. `admin.listUsers` lists humans only, and every admin verb that loads a target account answers not-found for an agent row (`packages/server/src/domain/admin/persistence/queries.ts`). An admin contains a buddy by disabling its user or by turning the instance switch off, never by acting on the agent row.
- No chat surface seats the buddy, so the `agent` branch of `chat_participants_kind_shape` stays unused for it.

**The seat design, not yet built.** A seated agent (the rpg GM seat) joins the roster as `kind:'agent'` (userId-backed and AI-driven; `AI_DRIVEN_KINDS`/`USER_BACKED_KINDS` keep dispatch exhaustive) through one chokepoint, `chat.seatAgent`: host-gated, with the agent's owner a present member. Agents are never invitable and always kickable. Agent room speech is canon, self-attributed (`authorUserId` is the agent, `characterId` null); funding stays the host's `runAsUserId` and responsibility stays a human `triggeredBy`, so only authorship moves, and stats attribute agent rows to the host. Propose and confirm need a human `Principal`. Chat's engine authors agent speech through the `AGENT_SPEAKER_SOURCES` registry and stays source-blind. An initiator's ceiling derives from its own capability factor at initiation, never from the host's tool ceiling through a turn's execution context (D121 clause A). Crew is never a principal: a capability that authors canon comes through an agent seat, never runAs-host authorship. Notifications refuse agent recipients. Export emits provenance, never the agent; import degrades agent authors to null-author rows. Credential inheritance is owner-delegated through `ownerUserId`, on out-of-room paths only.

## Consequences

Not recorded in the ledger row.

## Alternatives rejected

Not recorded in the ledger row.
