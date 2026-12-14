---
kind: law
status: active
updated: 2026-11-30
---

# Orbweaver — Spine: Identity, Auth, and Permission

Canonical doc for spine §7.1; `Constitution.md` §5 points here. Also the one page for the permissions
model (D121 clause B): §1–§2b are the mechanics, §2c–§2e are the model a reviewer reasons from. For
agent-principal detail, ledger D60 is the ruling; §4 states what is on the tree.

## 1. Resolution — one pipeline, one mint

Identity resolves once at the edge into one immutable `Principal` (`@orb/contracts/identity`) that flows
down unchanged. Three tiers, one direction:

| Tier | Home | Does | Never does |
| - | - | - | - |
| VERIFICATION | `infra/auth` (sealed, db-free) | headers → pre-row `ResolvedIdentity` + the `via` signal; the `hasCsrfHeader` predicate each route gate calls | upsert, derive role, mint `Principal` |
| RESOLUTION | `domain/sessions` | users-row upsert, `determineRole`, cookie `validate` | construct `Principal` |
| CONSTRUCTION | `packages/server/src/entry/auth/seam.ts` | the one `Principal` mint | re-verify |

Code comments cite the numbered invariants below as "invariant N":

1. **One mint.** `packages/server/src/entry/auth/seam.ts` is the only module that mints a `Principal` from a request; no
   `domain/` code constructs one. Entry-tier composition and lifecycle code also build Principals, split
   into two classes: **row-derived** (`createHostPrincipalResolver` in `packages/server/src/entry/auth/seam.ts` reads `users.role` for
   `packages/server/src/entry/compose/services.ts`, which also carries the role-clients binder `roleClientsFor` —
   `packages/server/src/entry/compose/world-info.ts`, which builds its own `resolveOwnerPrincipal =
   createHostPrincipalResolver(deps.sessions)` (buildWorldInfo in world-info.ts) — `packages/server/src/entry/lifecycle.ts`'s boot seed)
   and **the fail-closed floor** (a synthetic `role:"user"` for role-irrelevant host-ops in
   `packages/server/src/entry/compose/chat.ts`). No entry
   site stamps a role that grants authority. A new synthetic-Principal site must land in one of these
   two classes and name which; a third class is a defect.
2. **Resolve once.** Everything below the seam reads `Principal.userId`. Nothing re-resolves or
   re-queries identity.
3. **`ResolvedIdentity` carries no `userId` and no `role`.** Infra must not know DB row ids; the seam
   adds them. `eslint.config.ts` owns verification identifier and direct static import restrictions.
   `tests/server/entry/auth/identity-placement.int.test.ts` exercises the real request seam.
4. **`MODE_RESOLVERS` is exhaustive** over `AuthConfig["mode"]` (mapped-type `Record`; a new
   `AUTH_MODES` member fails `tsc`).
5. **A refused presented identity is terminal.** A forwarded header or JWT that fails a source gate, a parse,
   its claims or verification resolves anonymous (401). It never reaches the owner fallback, never a 500,
   and never falls through to a lower header or to the unsigned path. The owner fallback applies only when
   no identity was presented. `IdentityRefused` in `packages/server/src/infra/auth/contract.ts` carries the
   refusal to `resolve`.
6. **`can()` is the only privilege decision, and what a role means is encoded once.** `can()` in
   `packages/server/src/domain/guards/guard.ts` decides every privilege; chat feeds its loaded roster into
   `can(principal, action, {kind:'chat', roster})`. The meaning of a role, the `owner ⊇ admin` ladder and the `host`
   bit, lives in `packages/contracts/src/identity/index.ts` as `userRoleSatisfies` and `isHostRole`: pure predicates over
   the closed role tuples that `can()`, the projection and roster homes below and client display labels all read. A
   client display read is never an authorization (D121). Outside that file and the account role chip
   (`packages/client/src/components/user-role-status.ts`), `orb/no-role-comparison` refuses in every package source
   an equality, a `switch` discriminant or case label, a membership read (`includes`, `indexOf`, `has`, `get`), a
   keyed lookup and an `in` test whose operand the checker types as a `UserRole` or `ParticipantRole`, whatever the
   field, variable or constant is named, including an alias, a branded, optional or nullable form and the union
   inferred from the role schema; `tests/tooling/eslint-role-comparison.test.ts` plants each shape. A drizzle
   comparison on a role column takes its roles from `HOST_ROLES`, `OWNER_ROLES` or a list the kernel hands in, and
   `orb/no-role-comparison` refuses a role literal, a role-typed value, an inline array of roles or a `const` bound to
   one passed beside that column. An element of a walk over a list (`HOST_ROLES.map((role) => eq(column, role))`) is
   judged as its list is. In a raw `sql` template, `orb/no-role-comparison` refuses a role column compared
   against a quoted role word or an interpolation the checker types by role words, a role a loader read included;
   embed the `inArray` predicate over a list the identity contracts derive instead, such as `sameStandingRoles` for a
   guard that holds a seat to the standing it was admitted with. A partial index takes its roles the same way, as an
   `or` of equalities: SQLite uses a partial index for a `role = 'host'` read only when its WHERE spells an equality, never an `in` list. A table
   CHECK written with `sql.raw` sits outside the rule, because no checker reads raw DDL text. `packages/db/src/schema/users.ts` spells `role = 'user'` in the
   `users_agent_shape` CHECK, and a change to that CHECK is reviewed against `userRoleSatisfies`. A role widened to
   `string` is no longer a role to the checker; keep role values typed. `roster` in this doc names the code-level
   `chat_participants` membership (`packages/server/src/domain/chat/verbs/participants.ts`, `packages/server/src/domain/chat/substrate/participants-host.ts`,
   `participants-humans.ts`). It is not the user-facing Roster, which names the saved
   seats-knobs-rules template (`domain/roster-preset`). The room's seated characters are Characters.
   Never carry this doc's `roster` into user-facing copy.
7. **`Principal.via === "fallback"` is the safe discriminator for "this is the owner" admission**,
   gated on peer, never on `externalId === null`. It admits the owner; it does not grant owner (D135
   amends this clause's earlier wording). The seam resolves which row through `ownerHandles()`
   (resolution-tier policy, never verification's `DEFAULT_USER_HANDLE` placeholder) and reads
   `users.role` off that row through the same `createHostPrincipalResolver` the frozen-host bridge uses.
   The security boundary is `ownerFallbackAllowed`, which gates on the raw TCP peer, loopback or inside the
   launch-only `AUTH_FALLBACK_TRUSTED_PEERS` set (ADR 0255; empty by default) — the
   socket, never the client-supplied `Host` header — one rule across all four modes, including
   `single-user`. A `Host`-based gate would hand owner to anyone who can reach the port: forging
   `Host: 10.x.x.x` claims a trusted LAN range outright, and a proxy's `changeOrigin` can separately
   launder a LAN request into a loopback-looking `Host` header. Gating on the peer closes both routes,
   so every proxied or LAN request outside that set must authenticate, and SSO is mandatory everywhere Caddy fronts. A
   same-host proxy or tunnel still arrives on a loopback socket, so the gate also refuses any request
   that carries a relay tell (`packages/server/src/infra/auth/forwarded.ts`), on every peer and in every mode. The local
   first-run owner-password claim and its `localFirstRun` flag use the same predicate with no trusted peers, so they stay loopback-only; so do the `/healthz` build identity (ADR 0076) and the OIDC owner-claim proof (D258). The role is read, not stamped, so a request Principal and the frozen-host Principal for
   the same caller cannot disagree.
8. **Sessions: the raw cookie token is never stored** (a peppered HMAC-SHA-256 `token_hash` is the
   validate lookup key); `sessions.validate` re-checks revoked/expired/`users.enabled` per request, so a
   disable or revoke kills a live cookie on its next request. All three request paths gate on `enabled`,
   not just the cookie one (D135 clause G): the SSO path on `provisioned.enabled`, and the owner fallback
   in its own resolver — its row read (`loadUserById`) deliberately gates nothing, so the frozen-host
   bridge can still resolve a disabled-or-offline host's authority. That bridge keeping no gate is the
   intended divergence, not an oversight.
9. **CSRF gates on `hasCsrfHeader` or on a JSON-only content type, and every credential path is ambient.**
   A cross-origin page can send a CORS-simple request with any of the three credentials attached. The
   browser attaches the `SameSite=Lax` session cookie to a POST from a same-site, cross-origin page (another
   port on the host, a sibling subdomain), never from a cross-site one. The loopback owner fallback rides the
   socket a browser on the box already speaks from, whatever site the page is on. A forward-auth proxy stamps
   its identity header (`via:"header"`) on any request that
   carries the proxy's own login credential, and that credential can be ambient too: a `SameSite=None`
   proxy cookie, a sibling service on the same site, or HTTP Basic. The byte-ingest routes
   (`packages/server/src/entry/http/upload.ts`, which registers `/api/assets/upload`, `/api/databank/upload`,
   `/api/import` and `/api/import/restore-card-lorebook`, plus `import-tree.ts`, `import-chat.ts`, and
   `import.ts`'s `/api/import/bundle`) accept a CORS-simple content type, so each refuses a mutation without
   the `x-orb-csrf` header on every credential path (403).

   `POST /api/auth/oidc/backchannel-logout` carries no CSRF check, because its outcome does not depend on
   an ambient credential: the issuer-signed `logout_token` is its only authentication. A route whose
   outcome depends on an ambient credential is never exempt. Each exempt route registers through its entry
   in `CSRF_EXEMPT_ROUTES` (`packages/server/src/entry/auth/csrf-exemptions.ts`), which cites, word for
   word, the law or ledger sentence that rules it. The first sentence of this paragraph rules the
   back-channel route.

   tRPC (`packages/server/src/transport/trpc/trpc.ts`) needs two guards at its mount
   (`packages/server/src/entry/app.ts`), on every credential path. The content-type guard refuses any POST to
   `/api/trpc/*` whose content type does not select tRPC's JSON handler (415). `application/json` is not
   CORS-simple and the app mounts no CORS middleware, so a cross-origin page cannot send it without a
   preflight the app never answers. A proxy in front of the app must not answer one either
   (`docs/law/container-deployment-security.md`, "A proxy in front of the app"). The guard is required, not defense in depth: `@trpc/server`'s
   `getContentTypeHandler` also matches `multipart/form-data` and `application/octet-stream` as mutations,
   and `multipart/form-data` is CORS-simple, so without the guard a plain cross-origin `<form>` reaches the
   mount on any ambient credential. `application/json` (with or without `; charset=utf-8`) runs on every
   path. tRPC's own gate also refuses a cookie mutation without `x-orb-csrf` (403); the fallback and proxy
   paths with `application/json` and no `x-orb-csrf` still run (200). The un-cookied loopback dev tooling
   relies on the fallback path. tRPC's method map also admits GET for queries and subscriptions, and a GET
   carries no content type, so a cross-site page can send one (an `<img>`, a navigation carrying the Lax
   cookie). The second guard, `refuseHeaderlessOutsidePost`, refuses every tRPC request outside POST that
   lacks `x-orb-csrf`, on every credential path. No procedure runs on any of them, and the app grants no CORS,
   so a cross-site page cannot read the answer. tRPC answers some requests before the guard's refusal applies,
   so the answer depends on what the request names:

   - A query gets the FORBIDDEN a header-less cookie mutation gets (403).
   - A subscription gets a 200 event stream that carries that FORBIDDEN as a serialized error frame.
   - On GET, an unknown procedure gets 404, and a mutation gets 405.
   - HEAD gets 204, which tRPC answers before it reads the request.
   - Any other method, such as OPTIONS, PUT, DELETE or PATCH, gets an answer by its content type:
     - 415 with no content type, or with one tRPC does not parse.
     - 405 with `multipart/form-data` or `application/octet-stream`, on any path.
     - 405 with `application/json` on a procedure, and 404 on an unknown one.

   A query still must not write. The client sends every request as a JSON POST with the header.
10. **One chokepoint for external identity.** Every SSO mode reaches `users` through the
    `provisionIdentity` verb (`domain/sessions`); a new mode adds a caller, never a second upsert. The
    production census is two: the `oidc` callback (`packages/server/src/entry/http/auth-routes.ts`: verified claims through
    `identityFromClaims` to the verb) and the `forward-header` request path (`packages/server/src/entry/auth/seam.ts`:
    `resolve` in `infra/auth` to the verb); `local` and `single-user` carry no external identity
    (password verify, or peer-gated `ensureUser`). The verb owns bind-once: the handle fallback may bind
    an unbound row and may never rebind a bound one (`isSubjectMismatch`,
    `packages/server/src/domain/sessions/substrate/role-policy.ts`, shared with the admin link capability rather than
    re-spelled), together with the access gate, the collision hard-deny, the JIT gate and the owner
    singleton, in one ruled precedence. That precedence is the pure
    `decideProvision(existing, identity, ownerId, options)` (`packages/server/src/domain/sessions/substrate/decide-provision.ts`, D259): the verb interprets its decision and runs the
    two reads the decision names, the owner row for owner adoption and the email for the collision deny. A
    batch-shaped signup statement that decides through the same function is not a second upsert. Such a
    statement carries only the race-relevant checks in SQL: the unique indexes on handle, the handle key
    (`users_handle_key_unique`, D257), `external_id` and the single owner, and a `NOT EXISTS` on the handle key (D257) and on email.
    The one such statement is the `oidc` pending-join confirm (`packages/server/src/domain/sessions/verbs/pending-signup.ts`).
    A mode with its own upsert would carry its own, weaker, takeover
    posture. Enforcers: `infra/auth` is db-free and may not import a domain, so a mode resolver
    structurally cannot write; the `orb/no-direct-users-read` lint rule (`eslint.config.ts`) reds any domain
    or entry module outside sessions/admin that names `users`. Entry is the tier where a second upsert
    could still be hand-written; the two callers above are the census, and a third is a review defect. The rules live at the verb and its header comment,
    never restated here.

## 2. Permission = global-role × resource-role × capability

- **Global:** `USER_ROLES = owner|admin|user` (`@orb/contracts/identity`, D17). `max-pro-sub`
  construction is `requireOwner`-gated. `admin` is granted by the owner either via `admin.setRole` or,
  under OIDC, via owner-configured IdP group membership (`OIDC_ADMIN_GROUPS`, D65) — a second
  owner-controlled mechanism for the same authority, not a delegation. When group governance is active
  (`OIDC_ADMIN_GROUPS` or `OIDC_ALLOWED_GROUPS` set), roles re-derive from groups on each login (a
  `setRole` grant to a non-group-member is wiped on the next login); `OIDC_ALLOWED_GROUPS` is a
  fail-closed login gate. The owner row is never group-derived, gated, or downgraded (D65).
- **Resource:** `chat_participants.role: host|member` is chat authority (D18); there is no
  `chats.ownerId`. Membership derives "my chats"; host-handoff (`nominateHostHandoff`/
  `acceptHostHandoff`, `packages/server/src/domain/chat/verbs/participants.ts`) moves authority. A non-member gets
  `ChatNotFoundError`, not `FORBIDDEN`, so membership leaks nothing.
- **Capability:** the kind-keyed third factor. The agent gate is built: `canAgent` in
  `packages/server/src/domain/guards/guard.ts` decides every agent action over `AGENT_ACTIONS` (§4). The
  capability factor for a seated agent is not yet built (§4): the axis exists in the type system
  (`ToolCapability` is `can()`-shaped: `{scope:"chat", action: ChatAction} | {scope:"global", action: GlobalAction}`).

The two built factors route through the one `can()` seam (invariant 6); `ResourceRef` is a discriminated
union, so a new resource kind breaks the `can()` switch until handled.

### 2b. Ownership is inherited through the FK chain, never re-stamped per table

A table without an `ownerId` column is not unscoped: its scope derives from the Principal through its FK
chain to the owning row, gated at the producer verb. The pattern (D18/D20): chats scope via
`chat_participants` membership; a chat's messages, variants, digests and pending_turns inherit through
`chatId`; vector rows carry only their producer FK, and search derives owner-scope from the producer's
category; character satellites (sprites, embeddings) inherit through `characters.ownerId`; asset
variants inherit through `assets.ownerId`. Authorization lives at the verb (`fetchOwned`,
`requireParticipant`, `requireHost` on the root row); everything below flows down. Adding a redundant
owner stamp to a child table is a defect — two sources of truth that can disagree (D20: derive, never
stamp). Before flagging "missing scope" on a table or query, walk the FK chain to its root and find the
verb gate. The external legacy source contains a cross-tenant transport sweep. It is reference-only and does not run in this repository.

A D23 satellite gives no scope to the owned row it points at; a read that joins that row from it needs an owner predicate.

A derived table can have more than one scope parent. A chain through it scopes the joined parent only when the same statement also pins another of its scope parents to the caller, by that parent's class rule below.

An owner term can take its value from a column or a subselect. That term scopes the row only when the value's own table is pinned by its class rule in the same statement:

- An ownerId-class table is pinned by an owner term with a plain value.
- A membership-class table is pinned by a plain value on its own id or on its chat FK.
- A global, parent or junction table, or a subquery, never pins on its own.

A plain value is an `eq` or `inArray` operand whose type is a string id or an array of string ids. A column, a query builder or an untyped value is not plain.

D333 ends custom owner-scoped static analysis and its gate claims. The ownership rules remain product architecture law. Verify changed authorization behavior through native application tests with distinct principals and ids.

The `/blob/:hash` route is the sharpest instance: it resolves the caller from the session cookie and
runs `fetchOwned` (or the roster-avatar membership exception) — it never serves on bare row existence —
and answers with `Cache-Control: private`. This is a per-request control-flow property. Keep the owner check in the request path.

## 2c. The three layers (read this before filing a permission finding)

Permission in orbweaver is three independent tiers. They compose; none substitutes for another, and a
finding that confuses two tiers is not a finding.

| Tier | Vocabulary | Home | The one thing agents get wrong |
| - | - | - | - |
| APP | `user \| admin \| owner` over `GlobalAction` | `users.role` (D17/D65) → `can(principal, "admin"\|"owner", …)` | A global admin grants zero host power inside a room. The lattice `owner ⊇ admin` governs APP surfaces only; `decideChat` never consults `UserRole`. An admin who is not a member of a chat gets `ChatNotFoundError` like any stranger. |
| ROOM | `host \| member` over `ChatAction` (`read \| host`) | `chat_participants.role` (D18) → `can(principal, "host", {kind:"chat", roster})` | Chats are ownerless. The creator becomes the host, and the room is functionally theirs, but structurally there is no `chats.ownerId`: host is a transferable roster role (`nominateHostHandoff`/`acceptHostHandoff` via `chats.pendingHostUserId`), and membership is the scope. "Who owns this chat" has no answer; "who is its host, and who is in it" have exact ones. |
| VISIBILITY | per-member / per-span policy values | `packages/server/src/domain/chat/substrate/auth/clamp.ts` + `packages/server/src/domain/chat/substrate/member-visibility.ts` | The default is visible. A room is a shared document; members see it; the host may limit. Limits are options the host sets, never defaults, and each is a policy value the projection class resolves, not an authority gate. |

The host's three options to limit (a visibility finding must name which one it bypasses):

1. **The D16 history floor** — per-member `joinHistoryVisibility` (`full` default, or `from-join`),
   resolved to a `messages.seq` floor by `resolveHistoryFloorSeq`. The host is never clamped: authority
   implies visibility.
2. **Hidden spans / the reveal eye** (producer-stamped member text; the stamp and viewer checks in `member-visibility.ts`, the pure
   projection in `packages/server/src/domain/chat/substrate/member-projection.ts`, gate `scrubber-home`) — the
   host reads canon verbatim, every other present role reads the stripped bytes, and on a
   deception-active game the reasoning channel strips too (D110 ruling A).
3. **The D22 member-card level** — per-chat `memberCardVisibility` clamped by `clampMemberCard`; the
   host always resolves `full`.

A role read answers exactly one of three questions, and each has one home:

- **"May this caller act?"** is the enforcement class. The comparison lives in the kernel (`can()`),
  reached through the domain's cited chokepoint (`assertHost` and `permitsHost` in `packages/server/src/domain/chat/substrate/auth/decide.ts`; `assertHostRole` in `packages/server/src/domain/rpg/guard.ts`), which owns the leak-free refusal shape and nothing
  else.
- **"May this viewer read the hidden bytes?"** is the data-projection class. `member-visibility.ts::
  viewerHoldsHost` is the host bit; `viewerReadsHidden` is the named check the payload boundary calls;
  both are deliberately Principal-free — routing a projection through `can()` would thread a Principal
  into pure code for no behavior change. It has its own home so it can legitimately diverge later, such
  as a co-GM who commands the room but must not read deception truth.
- **"Which seat is the host?"** is a roster lookup (role to identity, D19), homed at
  `hostSeatOf` and `hostUserIdOf` in `packages/server/src/domain/chat/substrate/participants-host.ts`, whose consumers want an owner for a
  downstream read (card and preset ownership, the stats delta's owner, the notification
  recipient) and whose `userId` guard is the one answer for that class.

Ask which question a site answers before "fixing" its spelling. The three homes cross-cite each other;
collapsing any two of them is a defect, not a cleanup.

Model work spends an account only through an `AdmittedFunder` (`packages/kit/src/ids/index.ts`): a `UserId` that a read proved enabled at the time of the spend. These doors take the brand and never a plain `UserId`: the spend wrapper `roleClientsFor` in `packages/server/src/entry/compose/services.ts`, the encoder resolve and the embeddings owner ops, the summary and quiet extract ops, the workload funder, a room run's funder, and the plugin document and search doors. The un-gated principal resolver stays for reads only.

A connection resolve on a funder's account takes the brand too: `resolveGenerateImage` in `packages/server/src/domain/imagery/contract/service.ts`, `resolveBuddyConnection` in `packages/server/src/domain/buddy/contract/service.ts`, and each `principalOf` seam that turns a funder into the Principal its resolve reads bindings under. The seam builds that Principal with the row resolver after the brand proved the account enabled.

The brand has three mints:

- `ownFunderOf` in `packages/contracts/src/identity/index.ts` mints it from a `RequestPrincipal`, the Principal of a caller who spends their own account. Only the request seam's paths mint a `RequestPrincipal`, through `mintRequestPrincipal` in `packages/server/src/entry/auth/request-principal-mint.ts`, and each refuses a disabled account first. A Principal the row resolver or the host floor builds is a plain `Principal`, so `ownFunderOf` refuses it. A lane that spends a stored id's account takes an explicit `funder: AdmittedFunder` instead.
- `admitFunder` in the same file mints it from a fresh enabled read. A stored id becomes a funder only through it: a workload's stored funder at claim (`admitRunFunder`), an automation author or room host whose standing `packages/server/src/domain/automation/guard.ts` reads, a plugin installer per spending call, and an owner a sweep or index pass enumerates. A disabled account stands as a departed one.
- `hostConsentOf` in `packages/server/src/domain/chat/substrate/participants-humans.ts` mints the subtype `ConsentingHostId` for work on a room host's account: the host must be seated, present and enabled. An op that spends a room host's account takes `ConsentingHostId`.

A stored row keeps a plain `UserId`; only one of those reads brands it. `UNSAFE_CAST_HOMES` in `tooling/src/eslint/unsafe-cast.ts` lists each mint expression with its reason.

`tsc` refuses a raw `UserId` at the branded doors, as `tests/server/entry/compose/spend-funder.test-d.ts` and `tests/server/domain/chat/substrate/participants-humans.test-d.ts` show, and refuses a resolver Principal at `ownFunderOf`, as `tests/server/entry/auth/request-principal.test-d.ts` shows. Policy `mint-importers-request-principal` admits only the request seam to the `RequestPrincipal` mint, `orb/principal-mint-site` limits its callers there to the request paths, and `orb/principal-assertion` refuses a cast to `RequestPrincipal` outside that mint. `orb/no-unsafe-cast` refuses a second mint: a cast, a type or assertion predicate that adds the brand, an
overload whose brand return its implementation does not declare, a zod `custom` schema named by the brand, and a
predicate or cast that names a type parameter over an untyped value, through `as` or an angle-bracket cast. It also
refuses a cast of a typed value to a type parameter whose constraint admits the value's type, such as `raw as T` with
`raw: string`, because the caller can instantiate the parameter as a brand; `castId` in `packages/kit/src/ids/index.ts`
has that shape and mints there. An intersection holding a parameter (`T & string`) and an indexed access over one
(`T[K]`) are judged the same way, and a cast to `never`, spelled or reached by an empty intersection, is judged as a
cast to the type the value goes to. A parameter inside a container (`readonly T[]`, `Promise<T>`), a key set (`keyof T`)
or a conditional type stays outside the checker.

## 2d. Who owns what — the map is derived, not written here

This page never duplicates the ownership map; it names where the machine-checked truth lives.

| Question | The answer's home |
| - | - |
| Which tables may stamp an `ownerId` at all? | `packages/db/src/tenancy/index.ts` — `TABLE_SCOPING`, one row per schema table export, typed against that table's columns. An `ownerId` row carries its D23 justification in `stamp` (true producer, parentless per-user aggregate, or sanctioned scope-subject). `tsc` reds a table with no row, a row for a deleted table, a wrong SQL name, and a class the columns contradict. `tests/db/tenancy/index.test.ts` repeats those checks on the live schema and adds the foreign-key counts. |
| Which domain owns which table? | Schema ownership follows `packages/db/src/schema/<file>.ts` and the domain law. Cross-domain reads belong in `persistence/` or an injected op. D333 ends custom static ownership checks. |
| Who owns a row with no `ownerId`? | §2b — the FK chain to the owning root, gated at the producer verb. Walk the chain before flagging "missing scope". |
| Who owns a chat? | Nobody (D18). Membership is the scope; host is the transferable role — see §2c. |
| Which principal classes exist? | The request seam and the Principal type define the current classes. D333 ends custom principal-flow census requirements. |

## 2e. By design — the do-not-re-flag register

These are ruled and intentional. Re-raising one without new evidence is noise; add to this list when a
review re-flags something already ruled.

- **A member sees the history they were admitted to — that is the point.** `joinHistoryVisibility`
  defaults to `full`; a member reading pre-join canon in a room they were invited to is the product
  working. A finding must name which option (§2c) was bypassed, or it is not a leak.
- **The `permitsHost`/`viewerReadsHidden` split is two classes, not two spellings** (§2c). Do not
  "unify" them.
- **A confirmed ask runs as its actor, and the room's host authorizes it.** The confirmer must host the ask's
  room. A host handoff voids every open ask, with no re-mint and no transfer. A rule's ask also requires its
  author to still host. A plugin's ask runs on the yes of the host its card was raised to: that host must still
  host, the plugin must still be installed and enabled, and its installer must still hold the membership the ask
  recorded. The installer need not host, and a demoted host counts as a member. An installer who leaves or is
  removed leaves no executable ask, even if invited back. A disabled author or installer stands as one who left.
  The card names the installer in its own field, apart from the plugin's free-text name, and shows a turn's whole steer. `askActorStillStands` in `packages/server/src/domain/automation/guard.ts` holds both
  actor checks.

## 3. Construction

The sanctioned `Principal`/credential construction and cookie sites; everything else consumes.

- `packages/server/src/entry/auth/seam.ts` — the mint, across all three request paths (cookie via `sessions.validate`,
  header SSO upsert, loopback-peer-gated owner fallback), plus the frozen-host bridge. The fallback path
  and the frozen-host bridge share one row-to-`Principal` mapper (D135): both read `users.role`, so no
  path in this file invents a role. They differ only on admission: the fallback path adds the `enabled`
  gate its two sibling request paths apply (clause G); the bridge makes no admission decision and applies
  none. The unknown-id `?? "user"` is a fail-closed degrade on an absent row, not a grant. An
  un-credentialed `via:"fallback"` principal is not a debug-route curiosity: under `single-user` it is
  what reaches every owner- and admin-gated tRPC surface (admin-gated meaning owner ∪ admin,
  `ROLES_FOR_GLOBAL_ACTION.admin`). `ownerFallbackAllowed` is what defends that boundary.
- `packages/server/src/entry/auth/principal-mint.ts` — `mintPrincipal`, the one constructor of the branded `Principal`. A
  literal, a spread or a `satisfies` check fails `tsc`. policy `mint-importers-principal` limits its
  importers to `seam.ts` and `packages/server/src/entry/compose/chat.ts`. The HARD `orb/principal-*` rules in `eslint.config.ts` name the
  functions that may call it or return a bare `Principal`, and refuse the assertion and literal spellings `tsc`
  accepts. Those rules key on the name `Principal`, so `orb/principal-alias` refuses every rename of it:

  - an import or export alias;
  - a type alias, heritage clause or type-parameter bound that names it;
  - `typeof` of a binding annotated `Principal`.

  `orb/principal-type-spelling` reads the checker's type, so it refuses the spellings that do not name it:

  - a type alias or type-parameter bound whose type holds a `Principal` under another name, such as `ReturnType`, `Parameters` or an indexed access;
  - a function outside the listed return sites whose return type is a bare `Principal`, annotated or inferred;
  - a generic call that instantiates a type parameter with a `Principal` when no argument carries that parameter.

  In the chat engine, `orb/turn-identity-principal` also refuses any import from the verb layer. No rule
  refuses these spellings, so review owns them:

  - an `any`-typed value, such as `JSON.parse` output or an untyped row, bound or passed where a `Principal` is expected;
  - `typeof` of a binding whose `Principal` type is inferred or imported;
  - an assertion to a named object, function or interface type that contains a `Principal`;
  - in the engine, a type derived from a `Principal`-taking signature that a module outside the verb layer exports.
- `packages/server/src/entry/http/auth-routes.ts` — the session cookie write side, under the request transport's name
  (`packages/server/src/infra/auth/transport.ts`); mints session tokens via `domain/sessions` and never re-implements resolution.
  Its cookie sites are login, first-run, the local signup-through-invite route, and the `oidc` callback
  and pending-join confirm routes. A signup or confirm mints through `sessions.create` only after its one
  gated batch commits with every `RETURNING` non-empty, and a confirm mints only for an enabled account
  (D259). The pending-join cookie (`packages/server/src/infra/auth/modes/oidc.ts`) is `__Host-orb_join_pending` over https and
  `orb_join_pending_insecure` over http, both `HttpOnly` and `SameSite=Strict`. It carries a fresh secret that
  the server stores only as a peppered hash, and it is never a session.
- `packages/server/src/entry/app.ts` — the `Set-Cookie` writer: the per-request auth middleware re-issues the same token
  `sessions.validate` just accepted, with a fresh max-age. It never mints; re-issuing a second copy read
  independently would silently log the caller out, so the token it writes must be the one the seam
  authenticated.
- `packages/server/src/entry/boot/seed-owner.ts` — the one-time boot-only `role=owner` backfill for `OWNER_HANDLES`: no
  owner `Principal` exists at boot to call the guarded `admin.setRole`.
- `packages/server/src/entry/reset-owner-password.ts` — the operator's reset of a forgotten `local` owner password. It is a
  process entry with no route, so only a shell that already holds the database and the session pepper runs it, and it
  mints no `Principal`. `createResetOwnerPassword` (`domain/sessions`) writes the owner row's `password_hash`, its audit
  row and the revoke of every owner session in one batch. The password goes to `data/secrets/initial_password`, never
  to the output. On bare metal the other recovery is break-glass: `AUTH_FALLBACK=owner` with `AUTH_BREAK_GLASS=true`
  and a browser on the box, then Users → Reset password. A container cannot use break-glass, because its published port
  never delivers a loopback peer.
- The role-clients binder, folded into `packages/server/src/entry/compose/services.ts`, constructs no `Principal` (D135
  clause G). It takes the row-to-`Principal` resolver as a dependency because
  `packages/server/src/entry/compose/automation-plugin.ts`'s `/autobg` path binds a bundle for an automation rule's author
  at request time, and a rule author holds only D18 room-host authority. A stamped role here would grant
  authority downstream at the `mintMaxProSub` owner gate, which keys on `principal.role`.
- `packages/server/src/entry/lifecycle.ts` — the boot-seed `Principal` for the default preset, characters and persona, plus
  the env credential seed. Row-derived, not stamped (clause G): `seedOwner` writes `role=owner` onto that
  row a few lines earlier, and the Principal reads it back, so a box whose owner row is somehow below
  `owner` seeds at its honest role instead of overriding the table from memory.
- `packages/server/src/entry/compose/chat.ts` — the frozen-host bridge (`resolveHostPrincipal`/`hostPrincipal`); mints
  synthetic Principals for role-irrelevant and owner-gated host-ops when no request `Principal` exists. `hostPrincipal`
  reads no row and keys only on the owner of a character, persona or card, which only a `Principal` writes (D60).
- `packages/server/src/entry/compose/services.ts` — wires `createHostPrincipalResolver`, minting synthetic Principals for
  the same offline host-ops seam. The resolver throws for an agent row (D60). It also wires the buddy's agent-principal mint into `domain/buddy`; that mint
  writes a `users` row and constructs no `Principal` (see §4).

## 4. Agents as first-class principals (D60)

D60 is the ruling. This section states what is on the tree.

- **The buddy's principal is built.** `USER_KINDS` carries `agent` as a tuple member (never an `isAgent`
  boolean), and the `users_agent_shape` check makes an agent row loginless, `role='user'` and owned by DDL
  (`packages/db/src/schema/users.ts`). `provisionAgentPrincipal` in `domain/sessions` is the one writer of an
  agent row, and `buddy.hatch` (`packages/server/src/domain/buddy/verbs/hatch.ts`) is its one caller, behind
  the `EffectiveAppConfig.buddyEnabled` switch.
- **No agent becomes a `Principal`.** `sessions.validate` joins only human rows, every handle-keyed
  sign-in, provisioning and invite read in `packages/server/src/domain/sessions/persistence/users.ts` matches
  only humans, and the frozen-host bridge in `packages/server/src/entry/auth/seam.ts` throws for an agent id.
  `admin.listUsers` lists humans only, and every admin verb that loads a target answers not-found for an agent
  row. `tests/server/domain/sessions/persistence/agent-principal.int.test.ts`,
  `tests/server/entry/auth/agent-principal-bridge.int.test.ts` and
  `tests/server/domain/admin/persistence/agent-principal-unreachable.int.test.ts` hold these. Every live
  `Principal` is human.
- **The agent gate is built.** `canAgent` in `packages/server/src/domain/guards/guard.ts` decides every agent action over the closed
  `AGENT_ACTIONS` tuple with one decision row per action. The instance switch, the owner's `users.enabled` and the agent's
  `users.enabled` each refuse first, with their own reason. The grant set is the agent's `agent_grants` rows, which
  `buddy.setGrants` replaces for its caller. The buddy's workbench re-reads that standing for every host command
  (`packages/server/src/domain/buddy/substrate/agent.ts`). `tests/server/domain/guards/guard-agent.test.ts` and
  `tests/server/domain/buddy/verbs/run-workbench.int.test.ts` hold these.
- **Not yet built:** the seat wave.
  `chat_participants_kind_shape` carries the dormant `agent` (userId-backed) and `observer` (both-null)
  branches (`packages/db/src/schema/chat.ts`), and the deny seam is pre-named in
  `packages/server/src/domain/guards/guard.ts` and `packages/server/src/domain/chat/guard.ts`.
- **Committed, not yet built — the capability factor for a seated agent:** `ChatMembership` widening to carry `kind` (the construction sites are the compile-forced update set:
  `decide.ts`, `packages/server/src/domain/chat/guard.ts`, `resolve-stream-authority.ts`, the tool-use ceiling check).
- **The constraint the seat wave inherits** (D121 clause A, the agents rider): chat tools execute under
  the host principal, so an agent initiator would otherwise inherit the host's full tool ceiling. It
  never does — an initiator's ceiling derives from its own capability factor at the point of initiation,
  never by inheritance through a turn's execution context.
- The ruling: ledger D60.

Saved rosters use the live character-seat schema. Future desired-seat contracts belong to the resumed seat design.

## BFF session ≠ SDK chat session

Two unrelated concepts sharing a word: the BFF browser session (`sessions` table — identity) vs. the
agent-sdk prompt-cache lineage (`session_entries` table, backend-internal, D8). `domain/connection` owns that table and writes it through `createSessionEntryWriter` (`packages/server/src/domain/connection/persistence/session-entries.ts`). Separate tables, homes,
tiers; never merge or cross-reference them.

## Persona — three axes, three homes

The human principal's presentation identity (map: `Constitution.md` §6):

| Axis | Home | Meaning |
| - | - | - |
| active | `chat_participants.activePersonaId` | each human's lines render under their own persona (multi-human native) |
| anchor | `chats.anchorPersonaId` | the stable `{{user}}` POV — a mid-chat persona switch never rewrites the card's established `{{user}}`; dual-persona render rule lives in `chat/assembly` |
| attribution | `messages.personaId` + `authorUserId` (server-stamped, slot-level) | who actually said it — a swipe never re-voices |

There is no `chats.personaId` second home.

### Persona pointers: user level and chat level

The chat-level table above has two user-level partners in settings `seeds`:

| Pointer | Home | Meaning |
| - | - | - |
| default | `seeds.defaultPersonaId` | the user's home identity, marked as the pinned persona in the persona list |
| current | `seeds.currentPersonaId` | the user's last-played persona |

Neither user-level pointer is read live inside a chat. `startChat` resolves the founding anchor once, in
this order (`resolveFoundingAnchor` in `packages/server/src/domain/chat/verbs/start-chat.ts`):

1. The explicit `anchorPersonaId`, which the caller must own.
2. The one persona connected to a solo founding character.
3. `default`.
4. `current`.

The result seeds `chats.anchorPersonaId` and the host seat's `chat_participants.activePersonaId`. A
later change to `current` or `default` affects only chats founded after it.

The client resolves "playing as" with `current`, then `default`, then the first owned persona
(`packages/client/src/features/persona/lib/persona-current.ts`).

Keep all five pointers apart. The common persona defect reads one pointer where another is meant.
`Chat-Macro-Resolution.md` §3 and §4 own which pointer each `{{user}}` context reads. D284 owns who
may change this resolution order.

## Client session freshness

→ [`client-architecture-state-and-gates.md`](client-architecture-state-and-gates.md) §10a/§12 row 12/§13 rule 7 —
the three-class data contract, the durable-local per-user-namespacing + referential-integrity contract,
the session channel (`packages/client/src/lib/session-channel.ts`, ESLint `orb/session-channel-boundary`), and the recovery ladder
(`packages/client/src/data/stale-session.ts`). D138. This spine states identity resolution; the lockdown doc owns what the
client does when a resolved session goes stale.

## Esoterica

- `externalId` keys SSO (stable authentik sub/uid, unique-when-set) together with `users.external_issuer`, the
  provider that verified it, recorded at the bind; `handle` keys everything else (rename stability). Every subject
  comparison compares both, so a box that changes identity providers never reads an old subject as the new one's, and
  a proxy-asserted uid never equals a verified subject (D339, D362). A pending join stores the issuer its callback
  verified and binds it at the confirm; a join held under a provider the box no longer verifies is refused, and the
  user signs in again.
- `users.handle_key` is the comparison key every handle writer checks, so a case variant or look-alike
  of a held handle is that handle, and a writer refuses a mixed-script handle or one with an invisible or
  bidi control character; the displayed handle is
  never folded (D257, `@orb/kit/handle-key`).
- Credential AAD binds `${userId}|${provider}` — single production site
  `packages/server/src/domain/credentials/persistence/aad.ts`; `SecretBox` carries the AAD, never derives it.
- A connection's `transport.headers` and its declared-override body pair (`includeBody`, `extras`) are
  the owner's own typed values, stored as plain-text JSON in `user_connections` and returned only to that
  owner. They are not credentials:
  `SecretBox` holds the provider key, and log scrubbing still treats these values as secrets. A new header
  that must stay secret from the browser belongs in `SecretBox`, not in these fields.
