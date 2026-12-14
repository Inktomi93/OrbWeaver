// @orb/contracts/user-bus — the per-USER "an entity you own changed" live stream. The QueryClient runs
// `staleTime: Infinity` — "the bus drives freshness" — but the per-CHAT stream (`ChatBusEvent`) reaches only
// subscribers of the OPEN chat. Every non-chat domain read (characters, personas, presets, world-info, user
// settings, themes, tags, credentials, the chat LIST) needs its own freshness driver, or device B's edit never
// reaches device A. This union is that driver — one COARSE member per domain-noun (the client
// map path-invalidates the whole domain). It is LIVE-ONLY (no
// durable table, no replay) — a subscriber attaches and goes live, and the client gap-heals on every
// (re)connect with a blanket invalidate.
//
// MEMBERSHIP is derived from an AUDIT of the user-level mutating verbs that exist. A declared-never-emitted
// member is dead wire, so every member below has a real server emit site.
//   • `connection` emits from every per-user connection CRUD verb and every binding change
//     (domain/connection/verbs/connections.ts, bindings.ts), AFTER the write commits.
//   • `connectionFacts` emits from the inference runtime when a warm changes the server facts it holds for one of the
//     owner's rows (packages/inference/src/resolve/resolve-task.ts, wired in entry/compose/services.ts): a turn, a
//     capability read or an inspection, none of which writes a row.
//   • `themes` ride their own member though they live inside the `settings` domain (a distinct client read
//     surface — the theme list — with its own emit sites in `settings/verbs/*-theme.ts`).
//   • `settings` / `connection` are one blob and one store: the client path-invalidates
//     the whole connection domain regardless of which row or binding changed.
//   • `refinery` covers the refinery workspace's mutating verbs: at `staleTime: Infinity` a second tab/device
//     would sit on the pre-write roster forever. Sessions and schemas are single-owned per-user rows — the
//     exact "an entity you own changed" posture — so they ride HERE rather than paying the 5-site cost of a
//     feature bus for scoping refinery does not have.
//   • `databank` covers the bank's mutating verbs under the same no-bus posture. The bank is per-user owned
//     rows exactly like refinery's, so it rides here. The per-chat RACK's freshness is a different question
//     and stays where it was — that surface is member-visible and rides `chatUpdated` on the chat bus
//     (`membership-fan-guard`: member-visible state fans to the roster, never to one user), so this member
//     covers the OWNER's library, not the room's view.
//   • `identityChanged` is the viewer's OWN identity: `sessions.me`'s userId/handle/globalRole plus the two
//     reads a composed viewer read derives it from (`settings.getUserSettings` + `persona.list`) — it has no
//     other invalidation row, so an `admin.setRole` grant (or an SSO login-time handle rename / role
//     re-derive on another device) reaches a live client only on a full page reload. It is the one member
//     whose subject is the SUBSCRIBER rather than a thing they own, which is why it carries NO id: the
//     channel key IS the affected user, so a `userId` hint would restate the address. Emitted by the
//     identity-mutating verbs with the AFFECTED user's id, never the acting admin's.
//   • `corpusRecomputed` is the ONE member for every background library-semantics pass — themes,
//     distillation, co-occurrence, near-duplicates, hub scores, the embeddings index sweep. It is the only
//     member NOT named after a noun the user edits: nothing here has a user-facing WRITE at all, the writer
//     is a workload, and so no mutation exists anywhere for a client to hang an `invalidates` on. One coarse
//     member rather than one per pass: every discovery read maps to the domain root regardless.
//   • `firesChanged` is the automation FIRE LEDGER an owner's rules write. The per-chat automation bus
//     already announces a fire, but the Den's reader is not inside a chat and a chat-less rule has no room to
//     announce into, so the ledger had no live driver at all for a cold Den. The write is owner-scoped, like
//     every other member here; the rule id is the event's subject, and the fire row itself is the durable record.
//
// LAWS honored (mirrors the `ChatBusEvent` allowlist): every member is a closed object literal with at most one
// optional branded id (`chatsChanged.chatId`, `firesChanged.ruleId`) — no `unknown`/`Record`/index field a secret could ride in; no caller id (a subscriber only ever
// receives its OWN userId channel, derived server-side from the principal, never from client input).

import type { ChatId, UserId } from "@orb/kit/ids";
import type { AutomationFiresChanged } from "#automation";

/** One coarse "a thing you own in domain X changed" event. The client invalidation map path-invalidates the whole
 *  domain regardless of which entity moved; only `chatsChanged` names its chat, because the chat-detail read keys on it. */
export type UserBusEvent =
  | { type: "charactersChanged" }
  | { type: "personasChanged" }
  | { type: "presetsChanged" }
  | { type: "worldInfoChanged" }
  | { type: "regexChanged" }
  // The Word lists library (D358): every list write. The client path-invalidates `trpc.wordLists`.
  | { type: "wordListsChanged" }
  | { type: "tagsChanged" }
  | { type: "themesChanged" }
  | { type: "settingsChanged" }
  | { type: "credentialsChanged" }
  | { type: "chatsChanged"; chatId?: ChatId }
  // The saved-party library (D61 — roster presets): single-owned per-user rows in the exact "an entity
  // you own changed" posture (the refinery/databank reasoning verbatim). Every roster-preset CRUD verb
  // emits it; `applyToChat` does NOT (an apply mutates the CHAT's roster, which fans `chatUpdated` on the
  // chat bus through the injected chat verbs — the library rows are untouched).
  | { type: "rosterPresetsChanged" }
  // The refinery workspace: sessions · runs · accepts · the custom-schema library. ONE coarse member for the
  // whole domain (the client path-invalidates `trpc.refinery`).
  | { type: "refineryChanged" }
  // The document bank: the library list · one document's detail · the global id set · the attachment chips.
  // ONE coarse member (the client path-invalidates `trpc.databank`).
  | { type: "databankChanged" }
  // The background library-semantics passes: "your corpus analytics were recomputed". The client maps it to
  // the discovery root + `search.similarArt`.
  | { type: "corpusRecomputed" }
  // The VIEWER'S OWN identity changed: a role grant/revoke, an enable/disable, or an
  // SSO login that renamed the handle / re-derived the role. The channel key IS the affected user
  // (see the MEMBERSHIP note), so there is no sub-entity to name.
  | { type: "identityChanged" }
  // A plugin UI surface's published STATE changed — `host.ui.setState` writes the
  // in-memory state plane and fires this so the installer's own client refetches `plugin.getSurfaceState`. The
  // per-person bus is exactly right: a v1 surface renders ONLY for its installer, so the state's one viewer IS
  // this channel's user.
  | { type: "pluginSurfaceStateChanged" }
  // The per-user connection store: `user_connections` CRUD and `connection_bindings` changes (see the
  // MEMBERSHIP note) — the client path-invalidates the whole connection domain.
  | { type: "connectionsChanged" }
  // A warm changed the server facts the runtime holds for one of your rows (its model list, its detected server). No
  // row changed, so the client re-reads only what judges those facts: the roles readout and the capability reads.
  | { type: "connectionFactsChanged" }
  // A job you own was queued by the SYSTEM (an embed re-point's rebuild, a seed's sweep) rather than by a request
  // of yours: no client mutation exists to refresh the job list, so the start verb announces it. The
  // client path-invalidates `workloads.list`, and a run's own lifecycle rides its `workloads` room.
  | { type: "workloadsChanged" }
  // The automation fire ledger (see the MEMBERSHIP note): the Den's Rule fires tab re-reads it. The shape is homed
  // beside the per-chat `AutomationBusEvent` it twins, so both halves of one terminal are declared once.
  | AutomationFiresChanged;

/** Valid discriminators, derived from the union. The `satisfies Record<UserBusEvent["type"], true>` makes
 *  `tsc` error if a member is added without a matching entry. */
export const USER_BUS_EVENT_TYPES = {
  charactersChanged: true,
  personasChanged: true,
  presetsChanged: true,
  worldInfoChanged: true,
  regexChanged: true,
  wordListsChanged: true,
  tagsChanged: true,
  themesChanged: true,
  settingsChanged: true,
  credentialsChanged: true,
  chatsChanged: true,
  rosterPresetsChanged: true,
  refineryChanged: true,
  databankChanged: true,
  corpusRecomputed: true,
  identityChanged: true,
  pluginSurfaceStateChanged: true,
  connectionsChanged: true,
  connectionFactsChanged: true,
  workloadsChanged: true,
  firesChanged: true,
} satisfies Record<UserBusEvent["type"], true>;

/** The INJECTED emit op every mutating domain verb closes over (the house cross-feature-op pattern — the verb
 *  declares this TYPE in its `contract/`, the entry root wires the runtime to transport's `publishUserEvent`).
 *  Fire-and-forget (`void`) — LIVE-ONLY, so a dead live path costs at most a stale read the next reconnect
 *  heals; called by the verb AFTER its durable write commits, with the acting principal's `userId`. */
export type EmitUserEvent = (userId: UserId, event: UserBusEvent) => void;
