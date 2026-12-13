---
kind: law
status: active
updated: 2026-10-05
---

# Chat macro/persona resolution — the one home

> **Why this doc exists.** Macro resolution (`{{char}}`/`{{user}}`/`{{persona}}` in message content)
> happens in TWO places that MUST agree — server ASSEMBLE (what the model sees) and client DISPLAY
> (what the viewer sees). This doc is the single source of truth: the rule, the producer, the one
> shared atom. A consumer that resolves a chat macro any other way is the review flag.

## 0. The one rule (memorize this)

- **Storage is RAW (D51), with ONE commit-time exception: VOLATILE macros FREEZE at COMMIT.**
  Message content stores literal `{{macros}}`; resolution happens at CONSUMPTION (read/render/assemble) —
  EXCEPT the nondeterministic (clock/PRNG) macros, which resolve ONCE at the moment content COMMITS and bake
  their value into the stored row (owner-ruled; the clock/PRNG at commit is otherwise unrecoverable).
  **Freeze set (nondeterministic ONLY):** `{{roll}}`/dice · `{{random}}` · `{{pick}}` · the clock family
  `{{time}}`/`{{date}}`/`{{weekday}}`/`{{isodate}}`/`{{isotime}}`/`{{datetimeformat}}`. **Everything else
  stays RAW/per-view:** the IDENTITY macros (`{{char}}`/`{{user}}`/`{{persona}}` + name aliases) are NEVER
  baked — they resolve per-view at READ (§2/§4) so multi-human `{{user}}` + the author-side-macro law hold;
  var-mutation (`{{setvar}}`/…) and conversation-context (`{{input}}`/`{{lastMessage}}`/…) macros stay raw +
  inert. **Commit points:** a **user message** freezes at SEND (composer text, macro-before-regex — the
  freeze runs, then the D53 USER_INPUT regex sees the baked value; both the WI haystack and the persisted row
  are the one post-transform text); a **greeting** freezes at the FIRST USER TURN (malleable/swipeable until
  then) — `freezeGreetingVolatiles` (`packages/server/src/domain/chat/verbs/turn.ts`) bakes each pre-first-turn assistant row's SELECTED
  variant, idempotent → concurrent-retry-safe. **Known gap:** a POST-first-turn swipe to a different
  (unfrozen) greeting variant is not re-frozen, and the freeze is not re-emitted on the bus — a client sees
  the baked value on its next refetch. **Mechanism:** the freeze is the exact inverse of the §2 names-only
  pass — `createVolatileOnlyRegistry` (`@orb/kit/macro`) resolves ONLY volatiles + passes identity through;
  `createNamesOnlyRegistry` resolves ONLY identity + passes volatiles through; they share
  `registerVolatileMacros` so the freeze axis can never drift. Editing a message still recovers its real
  IDENTITY tokens (only the nondeterministic value was baked).
- **The per-message STAMPS are the source of truth** — the message row carries `characterId` (the
  speaker) and `personaId` (the author, stamped at send: PD-100 = the sender's active persona at send).
  These same stamps drive BOTH the attribution chrome AND the macro subject — one source, no divergence.
- **Producer, not hard-link.** The row carries only IDS. Names are DERIVED from a per-chat name
  **producer**, never denormalized onto the row (that is the neo hard-link we do not carry).

## 1. The producer (the membership-gated kind-polymorphic identity directory, D137)

> **Vocabulary — read this before you copy a word out of this doc.**
> The room's seated characters are **Characters**; the saved seats+knobs+rules template is a **Roster**.
> Never write "cast" in prose for either concept. `ChatIdentity`
> (`packages/contracts/src/chat/producers.ts`) already carries this rename in code. Other identifiers on
> the tree still spell the old term — `loadChatIdentityProducer`, `ctx.cast`, `castKey`,
> `CHAT_IDENTITY_KIND_POLICY` — and a pending rename moves the drive axis to `characters`. Quote code
> identifiers exactly as they exist on the tree. Use the ruled words — Characters, Roster — in prose,
> never "cast" and never the pending `characters` name as if it exists today.

A chat read yields the identity-directory producer (`ChatIdentity[]`,
`@orb/contracts/chat/producers.ts`) — ONE
kind-discriminated entry per identity the chat references, **member-gated** (any member may read it),
loaded via `loadChatIdentityProducer` (`packages/server/src/domain/chat/substrate/chat-identity.ts`):

- `{ kind: "persona"; id; name; description; avatarHash }` — description backs `{{persona}}`
- `{ kind: "character"; id; name; avatarHash }` — deliberately NO description (a card's description is not
  member-consented; the member card surface is `ParticipantView`, D137(D))

TWO projections derive the consumer maps, and the split IS the names-only law's mechanism: the resolver
(§2) consumes `buildIdentityNameContext(cast)` → `personaNamesById`/`characterNamesById` — the KIT's
avatar-free entry types, so the macro engine is structurally unable to see chrome; the attribution chrome
consumes `buildIdentityAvatarMaps(cast)` (avatar precedence per `CHAT_IDENTITY_KIND_POLICY` — a live participant
outranks a character entry, `participant-first`; personas are `cast-only`). Coverage: every id the chat
references — its participants' personas/characters AND any `personaId`/`characterId` a stored message
carries (incl. since-switched personas and a REMOVED character whose rows remain: the transcript-integrity
portrait floor). **Names/description/hash only, not full entities** — so this is NOT the owner-scoped
persona/character read (`fetchOwned`), NOT a permission-spine change: a member already sees who authored
each line, so a co-participant's persona *name* is not a secret. The loader `LEFT JOIN`s each entity to its
`assets` hash, but its OUTPUT is this producer — rows stay id-only. Loaded once per read (client: the
`ChatDetail.cast` ∪ `MessagesPage.cast` merge, last-write-wins on `castKey`) / once per assemble (server,
engine-side, after canon history is known — the ids aren't knowable in turn PREP).

## 2. The shared resolver (`@orb/kit` — the one atom)

Both consumers call the SAME pure function, so they cannot diverge:

```ts
resolveRowMacros(
  content: string,
  stamps: { characterId: CharacterId | null; personaId: PersonaId | null },
  ctx: { characterNamesById; personaNamesById; speakerCharName?; cast?;
         fallbackPersonaName?; fallbackPersonaDescription?; },
  postProcess?: (value: string) => string,
): string
```

- `{{char}}` → for a VOICED row (`characterId` set): `characterNamesById.get(row.characterId)?.name ??
  ctx.speakerCharName ?? "Character"` (the ROW's own speaker, never the current turn's speaker — a past line
  by Aria stays Aria even when Kai speaks now). For a HUMAN-authored / narrator row (`characterId === null`):
  the room's **CHARACTERS** — the joined `ctx.cast` in a multi-character room (== `{{group}}`; ruling B),
  the one character in solo — so a human's own `{{char}}` addresses every seated character, resolved
  identically on both consumers.
- `{{user}}` / `{{persona}}` → `personaNamesById.get(row.personaId)?.{name,description}` (the ROW's authoring
  persona) — falling back for a null/legacy/greeting/AI stamp to the chat **ANCHOR**
  (`ctx.fallbackPersonaName`/`fallbackPersonaDescription` = `pinnedPersona`), NEVER the reader's own active
  persona, then the `"User"`/`""` kit floor. Since PD-129 mints an editable default persona at
  boot / first authed request, the anchor is normally a real persona name; the kit floor is only the
  genuinely-persona-less edge. Ruling A / the design principle: identity is the row's or the chat anchor's,
  never the viewer's — so a greeting/AI line addresses the SAME persona for the model and every human.
- Wraps `@orb/kit/macro` `processMacros`; a no-`{{` string is byte-identical passthrough. `<speaker>`
  tags are opaque to the macro parser (disjoint token set) — they pass through for the separate
  `speakerTagsToPlain` pass.

## 3. The contexts (who resolves what)

| Context | Home | `{{user}}` subject | `{{char}}` subject |
| - | - | - | - |
| **DISPLAY** (viewer) | client `message-render` → the atom | row `personaId`; null-stamp → the ANCHOR | row `characterId`; null (human/narrator) → the CHARACTERS |
| Summary previews: Home, Chats, forks and lineage | server `packages/server/src/domain/chat/verbs/read.ts` → the atom | row `personaId`; null-stamp → the room ANCHOR (D250) | row `characterId`; null → the room CHARACTERS |
| **ASSEMBLE** (model) | server `toShapeCanon` → the atom | row `personaId`; null-stamp → the ANCHOR | row `characterId`; null (human/narrator) → the CHARACTERS |
| **SEND** | stores RAW; stamps `personaId` (PD-100) | — | — |
| CARD sections | server `assemble.ts` | `ctx.pinnedPersona` (anchor, FROZEN at open) | the section's character |
| prompt-config sections | server `assemble.ts` | `ctx.activePersona` = the anchor human's current seat persona (the presser's on an impersonate draft, D122) | the section's character |
| people block (the `persona` marker's headed entries, one per other present human) | server `assemble.ts` | that entry's own persona (`ctx.people`) | the turn's speaker |
| world-info entries | server `packages/server/src/domain/chat/assembly/context.ts` `macroPersonaOf` | character book: `ctx.pinnedPersona`; chat and global book: `ctx.activePersona`; persona book: that book's own persona | the turn's speaker |

Summary previews apply the viewer's history floor, then resolve identity macros, then strip hidden content and project plain text. Stored content stays raw. A host re-pinning the anchor changes the next preview read.

Authoring fields intentionally stay raw: the character card editor, greeting editor, message editor, composer, persona editor and preset template editor. Their rendered previews resolve macros when a room supplies the binding. Unbound template previews retain tokens whose values are unavailable.

DISPLAY and ASSEMBLE resolve history identically (same atom + same producer semantics) ⇒ **viewer ==
model by construction** — including the null-stamp fallback, which is the chat ANCHOR (a chat invariant,
never the per-viewer active persona; ruling A), so a greeting / AI line addresses one persona for the model
and every human. A human-authored row's `{{char}}` is the room's CHARACTERS (ruling B). Card and prompt-config sections
are NOT history — they keep the two-persona doctrine (`context.ts`: `pinnedPersona = anchor ?? active`;
`activePersona` = the anchor human's seat persona), so who presses send never changes the prompt-config
`{{user}}` (not `personaIds[0]`).

On DISPLAY a substituted name or persona text is data, never markup. The names pass and a display script's template pass resolve it HTML-escaped outside code, and leave the macro literal inside a style or script element and an `on*` attribute value (`mapOutsideCode` in `packages/kit/src/content/index.ts`). In Markdown code outside a card or a held panel, the names pass resolves it as written, unless it could end that code. ASSEMBLE and the prompt passes resolve it unescaped.

## 4. The three persona axes (do not conflate)

- **pinnedPersona** — the chat-open anchor (host-designated in multi-human), FROZEN. CARD-section `{{user}}`
  AND the null-stamp fallback for history rows (a greeting / AI line / legacy row — ruling A: the anchor is a
  chat invariant, so the model and every human agree; never the per-viewer active persona).
- **activePersona** — the anchor human's current seat persona on every turn but impersonate; the presser's
  on an impersonate draft (D122; `voicePersonaFor` in `packages/server/src/domain/chat/assembly/turn-personas.ts` — never `personaIds[0]`).
  Prompt-config-section `{{user}}` only. Every other present human's persona rides the people block
  (`ctx.people`) under its own heading.
- **row `personaId`** — the per-message author stamp. HISTORY/message `{{user}}` when set. Changed ONLY by
  reattribution — a live persona switch never silently relabels old lines.

**`{{char}}` characters axis (ruling B):** a VOICED row's `{{char}}` is its own `characterId`; a HUMAN-authored /
narrator row's `{{char}}` (`characterId === null`) is the room's CHARACTERS — the joined names in a
multi-character room (== `{{group}}`), the one character in solo. Gated on the SIZE of that set
(`length > 1`), never an `isGroup` flag (D16).

## 4a. Who drives a turn

- `TurnTrigger` (`packages/server/src/domain/chat/contract/foreign.ts`) names the human who drives the turn. It is a discriminated union, never a nullable id.
- `{ kind: "human" }` carries the user and the persona on their seat, which may be null. `activePersona` is that persona, or the kit floor when the seat holds none. This case never falls back to the chat anchor.
- `{ kind: "none" }` means no human drives the turn: a deferred drain, an automation turn, a preview or a host read. `activePersona` is the chat anchor.
- Every caller states its case. Do not add an absent case. A fallback such as the first present human changes when someone joins, and a host read could show one member's persona to another.
- `activePersonaIdFor` is the one dispatch, defined at `packages/server/src/domain/chat/assembly/turn-personas.ts` and wired at the composition root through the `createTurnPersonaResolver` factory.

## 4b. The author name on a user history row

- The model sees an author name on each user row. It comes from the row's own `personaId` stamp through the chat identity producer, never from the current active persona.
- A row with no usable stamp takes this turn's `{{user}}` name only when its `authorUserId` equals the trigger's user. Every other unstamped row gets `DEFAULT_PERSONA_NAME`. An unknown author or a `none` trigger also gets it.
- Reason: the turn's `{{user}}` belongs to one human, so borrowing it for another member's row tells the model that human wrote the line.
- The client applies the same rule on screen. `resolveUserAttribution` (`packages/client/src/features/chat/lib/attribution.ts`) borrows the viewer's persona only for the viewer's own row. Name nobody rather than name the wrong person.
- Home: `userRowAuthorName` (`packages/server/src/domain/chat/assembly/shape.ts`).
- The wire `speakers.user` uses the same floor: `userSpeakerName` (`packages/server/src/domain/chat/engine/pipeline.ts`) gives a persona-less voice human `DEFAULT_PERSONA_NAME`.

## 4c. The people block

The `persona` marker renders the people block: every present human's persona in one stable block. [ADR 0278](../adr/0278-people-block-in-the-persona-marker.md) records the decision and the rejected options.

- The voice part comes first and unheaded: the marker template against `ctx.activePersona`, as in a solo room. Position alone marks the human `{{user}}` names.
- Each other present human whose seat holds a persona follows in seat join order. The entry is the `chat.group.personaHeading` prose slot (`{{name}}` pre-substituted), then the description.
- Entries join with a blank line. With no other person (`ctx.people` absent) the marker renders the solo bytes. Nothing keys on a room mode (D16).
- Which humans: the present, enabled membership (`humanSeatPersonasOf` over the consent set), never the online set. A reconnect must not rewrite the static half.
- A seat with no persona gets no entry. Its rows carry the `DEFAULT_PERSONA_NAME` label (§4b).
- A preset with no active `persona` marker renders no block. That is the host's prompt authoring, not a member toggle.
- Each entry resolves `{{user}}`, `{{persona}}` and the name aliases against its own persona (§3).
- The trace and the budget label the section per person, so the host preview names whose bytes it carries.

Each persona's placement governs only the delivery of its own description:

| Placement | Voice persona | Other person |
| - | - | - |
| `in_prompt` | description in the marker | heading, then description |
| `at_depth` | own `in_chat` injection; marker part silent | heading-only entry; own `in_chat` injection labelled with its name |
| `none` | nothing | heading-only entry |

A blank description also gives a heading-only entry. The heading stays so the model can map a row label to a person.

Homes: `createTurnPersonaResolver` (`packages/server/src/entry/compose/chat.ts`) projects `people`; `renderPersonaMarker` (`packages/server/src/domain/chat/assembly/assemble.ts`) renders it; `resolvePersonaDescriptionCandidates` (`packages/server/src/domain/chat/assembly/context.ts`) adds the per-person depth injections.

### When the block changes

The block changes only on a join, a leave (`leftSeq`), a persona swap, a description edit or an anchor re-pick. Each is one prompt-cache miss, then a stable prefix. A send by another human and a presence change leave it unchanged.

- A re-pick moves the new anchor human's persona to the unheaded first part. The old voice persona takes a heading.
- An impersonate draft makes the presser's persona the first part for that call only. The anchor human takes a heading.
- The card-context anchor identity block is skipped when the anchor persona already rides the block as a person.
- Merged, scoped and narrator rounds render the block once from the turn context, never per speaker.

### Persona books

- Axis: the world-info pool joins the books of the consented seats' personas and the room's pin (`lorePersonaIdsOf`, `packages/server/src/domain/chat/substrate/participants-humans.ts`). The seats are the people block's membership. An offline member keeps their lore; a leave drops it.
- Pin: the pin's books join on every turn for any speaker, as long as the pin holds, including after its owner leaves or is disabled (ADR 0315). A pin change is one prompt-cache miss.
- Switch: `memberPersonaLore` off keeps every book owned by another human out of the pool, a pinned persona's included.
- Scope: a persona-book entry renders against its own persona (`macroPersonaOf`, `packages/server/src/domain/chat/assembly/context.ts`). Bob's `{{user}} hates spiders` reads `Bob hates spiders`. A seat outranks the pin: an entry whose book both hold renders against the seat persona.

## 5. Reattribution (the only writer of a stamp)

- `reattributeMessages` (host; `chat.reattributeMessages` route) — re-stamps an ordinary assistant reply's `characterId` (the `{{char}}`/speaker axis). BUILT. The target must hold a present seat of this room, judged in the batch that writes the stamp. A stranger's card, a nonexistent id and a removed seat get one NOT_FOUND. A removed seat stays refused until the host re-adds it; a reply may still leave a removed voice. A narrator row, a comment, a user line and an agent's reply are refused by code. The client is the host's "Reattribute" submenu on a reply.
- **persona reattribution** (author-or-host; re-stamp user messages' `personaId`, per-row) — BUILT
  (`createReattributePersona`, `packages/server/src/domain/chat/verbs/edit.ts`; `chat.reattributePersona` route). Its scope
  is either an explicit `messageIds` selection or the server-resolved `mine` case: every user row the
  caller authored in the chat, optionally floored at an inclusive `fromSeq`. Every targeted row is gated
  (author-or-host + persona-ownership per author). Clients: the persona panel and the game tab restamp
  all of the caller's lines (`mine`); a user line's message menu offers "Reattribute from here" (`mine`
  with that line's `fromSeq`). The deliberate lever to fix history attribution after a switch. Re-stamp →
  the producer re-resolves the name → BOTH consumers update; the content is never touched.

## 6. Parity is enforced, not hoped

Guaranteed by (1) the ONE shared atom (§2) and (2) the SAME producer semantics (§1) on both sides.
Pinned by the regression matrix (`tests/*`): one fixture — chat anchor = Nyx, active =
Zara, a user row stamped `personaId` = Mira, content `"{{user}} waves"` — resolves to **Mira** on BOTH
server-assemble and client-display, and to Zara/"User" only when the stamp is null. A card `{{user}}`
in the same fixture resolves to Nyx (pin). Storage of that row stays the literal `"{{user}} waves"`.
