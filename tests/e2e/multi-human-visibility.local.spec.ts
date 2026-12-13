// E2E (LOCAL mode) — the MULTI-HUMAN visibility plane driven LIVE with TWO REAL PRINCIPALS at the wire.
// D22 (`memberCardVisibility`) + D16 (`joinHistoryVisibility: from-join`) + the host-gated chat EXPORT +
// D122 (multi-human persona resolution) all had unit/int coverage and NO live two-account drive. This spec
// is that drive: every assertion reads the SERIALIZED wire payload a member's devtools would show, taken as
// the seeded `member` account (a real cookie session), against the same room the HOST reads unclamped.
//
// Model-free: canon reads use committed synthetic rows; the trigger proof streams only the scripted endpoint.
// Hidden reasoning and mid-span replay have their own routine scripted-provider siblings.
//
// THE NOISE FILTER (D121-B / Spine-Identity §2e): a member seeing history they were ADMITTED to is the
// DESIGN, not a leak. So each arm here names the host option it is testing — the D22 level, the D16
// per-participant floor, the export host gate — and the permissive/default arm is asserted FIRST, so a green
// clamp arm cannot be a false positive from an empty room or a broken read.
//

import { characterHandleSchema } from "@orb/contracts/character";
import { handleSchema } from "@orb/contracts/identity";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { CharacterHandle, CharacterId, ChatId, UserId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { makePromptConfig, nonEmpty } from "@orb/testkit/iso";
import type { ActorClient } from "./support/actors.ts";
import { addMemberToChat, configureCustomProvider, loginLocal, ownerActor } from "./support/actors.ts";
import { expect, test } from "./support/corpus-test.ts";
import { FIXTURE_COVER_MARKER, startFixtureProvider } from "./support/fixture-provider.ts";
import { E2E_RUN_PORTS, LOCAL_MEMBER } from "./support/modes.ts";
import { runSocketId } from "./support/run-names.ts";
import { collectChatRoomFrames, openChatRoomCollection, requireSatisfied } from "./support/sse.ts";
import { CASE_LIVE_FOLLOW_UP_MS, CASE_LIVE_TURN_MS } from "./support/timeouts.ts";
import type { TrpcClientOutput, TrpcInput } from "./support/trpc.ts";

const STREAM_TIMEOUT_MS = 20_000;
const REPLY_POLL_TIMEOUT_MS = 60_000;
const REPLY_POLL_INTERVAL_MS = 500;

// ── Wire shapes: derived from the router, never declared. ─────────────────────────────────────────────
type MessagesPage = TrpcClientOutput<"chat.listMessages">;
type MemberCard = TrpcClientOutput<"chat.getMemberCard">;
type CharacterInput = TrpcInput<"character.create">["input"];
type CardVisibility = NonNullable<TrpcInput<"chat.setGroupConfig">["config"]["memberCardVisibility"]>;
type PersonaRow = TrpcClientOutput<"persona.create">;

/** The seeded member's `users.id` — read through the owner-only admin surface (the host IS the box owner in
 *  this mode), because `/api/auth/me` deliberately returns handle+role, not the id the D16 write needs. */
async function memberUserId(host: ActorClient): Promise<UserId> {
  const users = await host.trpc.admin.listUsers.query();
  const row = users.find((u) => u.handle.toLowerCase() === LOCAL_MEMBER.handle);
  if (row === undefined) {
    throw new Error(`the seeded "${LOCAL_MEMBER.handle}" account must exist (global-setup ran the multi-user seed)`);
  }
  return row.id;
}

/** Mint a spec-owned character, removing any residue from a crashed prior run (idempotent). */
async function freshCharacter(host: ActorClient, handle: CharacterHandle, input: Omit<CharacterInput, "handle">): Promise<CharacterId> {
  const prior = await host.trpc.character.list.query({});
  const stale = prior.items.find((c) => c.handle === handle);
  if (stale !== undefined) {
    await host.trpc.character.remove.mutate({ characterId: stale.id });
  }
  const created = await host.trpc.character.create.mutate({ input: { handle, ...input } });
  return created.id;
}

/** Re-pin the room's D22 level. The group config is a whole-object write, so the two other required knobs
 *  ride along at their defaults — this helper keeps the four tier arms below to one readable line each. */
async function setCardVisibility(host: ActorClient, chatId: ChatId, level: CardVisibility): Promise<void> {
  await host.trpc.chat.setGroupConfig.mutate({ chatId, config: { output: "per-speaker", policy: "natural", memberCardVisibility: level } });
}

// ══ 1. D22 — memberCardVisibility clamps, driven at every tier as the MEMBER ════════════════════════════

/** The card's single greeting text — named so the `sheet`-tier assertion can compare against it without
 *  indexing back into the literal (`CARD_FIELDS.greetings[0]?.name` is a provably-unnecessary optional
 *  chain on a literal array, which `@typescript-eslint/no-unnecessary-condition` rejects). */
const GREETING_TEXT = "She looks up from the chart.";

const CARD_FIELDS = {
  name: "Marisol",
  description: "A cartographer with ink-stained cuffs.",
  personality: "Wry, exacting, secretly sentimental.",
  scenario: "The survey tent at the edge of the salt flats.",
  greetings: [{ text: GREETING_TEXT }],
  exampleMessages: "<START>\nMarisol: Mind the compass.",
  creatorNotes: "Authored for the D22 live clamp drive.",
  systemPrompt: "STEERING-INTERNAL: always answer in clipped surveyor's shorthand.",
  postHistoryInstructions: "POST-HISTORY-INTERNAL: never break the survey framing.",
};

/** The card fields the D22 clamp gates, grouped by the LOWEST level at which each survives — so a new field
 *  or a re-ordered level surfaces as a failing arm rather than as silence. */
const SHEET_TIER = ["description", "personality", "scenario", "greetings", "exampleMessages", "creatorNotes"] as const;
const FULL_TIER = ["systemPrompt", "postHistoryInstructions"] as const;

/** The named fields this card view did NOT null — the assertion reports WHICH field leaked, not just "some". */
function unclampedFields(card: MemberCard, keys: readonly (keyof MemberCard)[]): readonly string[] {
  return keys.filter((k) => card[k] !== null).map(String);
}

test("D22: a MEMBER's card read is field-clamped at EVERY memberCardVisibility tier; the HOST always reads full", async ({ baseURL }) => {
  test.setTimeout(CASE_LIVE_TURN_MS);
  const origin = baseURL ?? "";
  const host = ownerActor(origin);
  const characterId = await freshCharacter(host, characterHandleSchema.parse("e2e-d22-card"), CARD_FIELDS);

  try {
    const started = await host.trpc.chat.startChat.mutate({ characterIds: [characterId] });
    const chatId = started.chat.id;
    const member = await loginLocal(origin, handleSchema.parse(LOCAL_MEMBER.handle), LOCAL_MEMBER.password);
    await addMemberToChat(host, member, chatId, LOCAL_MEMBER.handle);

    // `name-avatar` — the always-present floor and NOTHING else. Every sheet+ and full-only field is null ON
    // THE WIRE (server-clamped), so the serialized payload cannot carry a byte of the steering internals.
    await setCardVisibility(host, chatId, "name-avatar");
    const nameAvatar = await member.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(nameAvatar.visibility).toBe("name-avatar");
    expect(nameAvatar.name).toBe(CARD_FIELDS.name);
    expect(unclampedFields(nameAvatar, [...SHEET_TIER, ...FULL_TIER])).toEqual([]);
    expect(JSON.stringify(nameAvatar)).not.toContain(CARD_FIELDS.systemPrompt);
    expect(JSON.stringify(nameAvatar)).not.toContain(CARD_FIELDS.description);

    // `sheet` (the DB/product default) — the presentable identity arrives; the steering internals stay null.
    await setCardVisibility(host, chatId, "sheet");
    const sheet = await member.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(sheet.visibility).toBe("sheet");
    expect(sheet.description).toBe(CARD_FIELDS.description);
    expect(sheet.personality).toBe(CARD_FIELDS.personality);
    expect(sheet.scenario).toBe(CARD_FIELDS.scenario);
    expect(sheet.greetings).toEqual([GREETING_TEXT]);
    expect(sheet.creatorNotes).toBe(CARD_FIELDS.creatorNotes);
    expect(unclampedFields(sheet, FULL_TIER)).toEqual([]);
    expect(JSON.stringify(sheet)).not.toContain("STEERING-INTERNAL");
    expect(JSON.stringify(sheet)).not.toContain("POST-HISTORY-INTERNAL");

    // `sheet+lore` — the sheet surface plus the rendered world-info; the internals STILL null. (`lore` is
    // null/empty here: the card carries no attached book, and the clamp fabricates nothing it wasn't given.)
    await setCardVisibility(host, chatId, "sheet+lore");
    const withLore = await member.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(withLore.visibility).toBe("sheet+lore");
    expect(withLore.description).toBe(CARD_FIELDS.description);
    expect(unclampedFields(withLore, FULL_TIER)).toEqual([]);
    expect(JSON.stringify(withLore)).not.toContain("STEERING-INTERNAL");

    // `full` — the host deliberately opened the internals; now, and ONLY now, they cross the wire.
    await setCardVisibility(host, chatId, "full");
    const full = await member.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(full.visibility).toBe("full");
    expect(full.systemPrompt).toBe(CARD_FIELDS.systemPrompt);
    expect(full.postHistoryInstructions).toBe(CARD_FIELDS.postHistoryInstructions);

    // THE HOST IS NEVER CLAMPED — re-pin the room at the tightest level and the host still resolves `full`
    // (`resolveCardVisibility`), so the clamping above is per-VIEWER, not a room-wide blackout.
    await setCardVisibility(host, chatId, "name-avatar");
    const hostCard = await host.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(hostCard.visibility).toBe("full");
    expect(hostCard.systemPrompt).toBe(CARD_FIELDS.systemPrompt);
    // …and the member, reading the SAME room state, is back at the floor.
    const clampedAgain = await member.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(unclampedFields(clampedAgain, [...SHEET_TIER, ...FULL_TIER])).toEqual([]);
  } finally {
    await host.trpc.character.remove.mutate({ characterId });
  }
});

// ══ 2. D16 — the `from-join` history floor, on every read path a member has ═════════════════════════════

const GREETING = "SEQ1-GREETING-the lantern is lit";
const PRE_JOIN = "SEQ2-PREJOIN-the vault key is under the third flagstone";
const AT_JOIN = "SEQ3-ATJOIN-we should move at dusk";
const POST_JOIN = "SEQ4-POSTJOIN-the road is clear";
const JOIN_SEQ = 3;

test("D16 from-join: a member's list + durable replay carry NO row below their own joinSeq; the host reads all four", async ({ baseURL }) => {
  test.setTimeout(CASE_LIVE_TURN_MS);
  const origin = baseURL ?? "";
  const host = ownerActor(origin);
  const characterId = await freshCharacter(host, characterHandleSchema.parse("e2e-d16-floor"), {
    name: "Warden",
    description: "e2e history-floor probe",
    greetings: [{ text: GREETING }],
  });

  try {
    const started = await host.trpc.chat.startChat.mutate({ characterIds: [characterId] });
    const chatId = started.chat.id;
    // seq 1 = the greeting; seq 2/3 are planted BEFORE the member is seated (model-free commits).
    await host.trpc.chat.commitMessage.mutate({ chatId, timeZone: UTC_TIME_ZONE, content: PRE_JOIN });
    await host.trpc.chat.commitMessage.mutate({ chatId, timeZone: UTC_TIME_ZONE, content: AT_JOIN });

    const member = await loginLocal(origin, handleSchema.parse(LOCAL_MEMBER.handle), LOCAL_MEMBER.password);
    await addMemberToChat(host, member, chatId, LOCAL_MEMBER.handle);
    // `redeemInvite` stamps joinSeq = the canon head at redeem (seq 3 — the AT_JOIN row).
    await host.trpc.chat.commitMessage.mutate({ chatId, timeZone: UTC_TIME_ZONE, content: POST_JOIN });

    // ── The DEFAULT arm FIRST (D121-B): `joinHistoryVisibility` defaults to `full`, so an invited member
    // sees the whole admitted history. That is the DESIGN — and asserting it here means the clamped arm
    // below cannot pass by accident (an empty page, a broken read, a wrong chatId).
    const openPage = await member.trpc.chat.listMessages.query({ chatId });
    const openWire = JSON.stringify(openPage);
    expect(openWire).toContain(GREETING);
    expect(openWire).toContain(PRE_JOIN);
    expect(openWire).toContain(POST_JOIN);

    // ── THE HOST OPTION UNDER TEST: the per-participant D16 floor.
    const userId = await memberUserId(host);
    await host.trpc.invites.setMemberHistoryVisibility.mutate({ chatId, userId, visibility: "from-join" });

    // PATH 1 — `chat.listMessages` (the canon page every message list renders from).
    const clampedPage = await member.trpc.chat.listMessages.query({ chatId });
    const clampedWire = JSON.stringify(clampedPage);
    expect(clampedWire).not.toContain(GREETING); // seq 1 — below the floor
    expect(clampedWire).not.toContain(PRE_JOIN); // seq 2 — below the floor
    expect(clampedWire).toContain(AT_JOIN); // seq 3 — AT the floor, INCLUSIVE by design
    expect(clampedWire).toContain(POST_JOIN); // seq 4 — above the floor
    expect(Math.min(...clampedPage.messages.map((m) => m.seq))).toBe(JOIN_SEQ);

    // PATH 1b — pagination stays honest: a `cursor` reaching under the floor returns an EMPTY page
    // (the same terminal signal an exhausted backward walk gives), never a fabricated one.
    const underFloor = await member.trpc.chat.listMessages.query({ chatId, cursor: { kind: "before", seq: JOIN_SEQ } });
    expect(underFloor.messages).toEqual([]);

    // PATH 2 — the DURABLE REPLAY (`sinceSeq: 0` on the real chat ROOM source: exactly what a member's
    // browser bus seeds itself with on attach). Same verdict, the other half of the stream.
    const memberReplay = requireSatisfied(
      await collectChatRoomFrames({
        socketId: runSocketId(),
        baseUrl: origin,
        headers: member.headers,
        chatId,
        sinceSeq: 0,
        until: (values) => values.some((v) => JSON.stringify(v).includes(POST_JOIN)),
        timeoutMs: STREAM_TIMEOUT_MS,
      }),
      "member replay",
    );
    const memberReplayWire = JSON.stringify(memberReplay);
    expect(memberReplayWire).toContain(POST_JOIN); // the replay actually delivered (not an empty timeout)
    expect(memberReplayWire).not.toContain(GREETING);
    expect(memberReplayWire).not.toContain(PRE_JOIN);

    // PATH 3 — the HOST, on the SAME room, on BOTH paths: unclamped (F2 — the host is never floored).
    const hostWire = JSON.stringify(await host.trpc.chat.listMessages.query({ chatId }));
    expect(hostWire).toContain(GREETING);
    expect(hostWire).toContain(PRE_JOIN);
    expect(hostWire).toContain(POST_JOIN);

    const hostReplay = requireSatisfied(
      await collectChatRoomFrames({
        socketId: runSocketId(),
        baseUrl: origin,
        headers: host.headers,
        chatId,
        sinceSeq: 0,
        until: (values) => values.some((v) => JSON.stringify(v).includes(POST_JOIN)),
        timeoutMs: STREAM_TIMEOUT_MS,
      }),
      "host replay",
    );
    expect(JSON.stringify(hostReplay)).toContain(PRE_JOIN);
  } finally {
    await host.trpc.character.remove.mutate({ characterId });
  }
});

// ══ 3. The chat EXPORT is host-gated (the download-shaped bypass of every read clamp) ═══════════════════

test("EXPORT: the chat transcript download 404s for a seated MEMBER and 200s for the HOST", async ({ baseURL }) => {
  test.setTimeout(CASE_LIVE_TURN_MS);
  const origin = baseURL ?? "";
  const host = ownerActor(origin);
  const characterId = await freshCharacter(host, characterHandleSchema.parse("e2e-export-gate"), {
    name: "Ledger",
    description: "e2e export-gate probe",
    greetings: [{ text: GREETING }],
  });

  try {
    const started = await host.trpc.chat.startChat.mutate({ characterIds: [characterId] });
    const chatId = started.chat.id;
    await host.trpc.chat.commitMessage.mutate({ chatId, timeZone: UTC_TIME_ZONE, content: PRE_JOIN });

    const member = await loginLocal(origin, handleSchema.parse(LOCAL_MEMBER.handle), LOCAL_MEMBER.password);
    await addMemberToChat(host, member, chatId, LOCAL_MEMBER.handle);
    // Seated AND reading the room — so the 404 below is the EXPORT gate biting, not a membership failure.
    expect(JSON.stringify(await member.trpc.chat.listMessages.query({ chatId }))).toContain(PRE_JOIN);

    // The member's own session cookie on the real download route. `exportChat` returns null for a non-host
    // caller and the registrar maps that to a BODILESS 404 — no transcript bytes, no existence oracle.
    for (const format of ["jsonl", "txt"]) {
      const refused = await fetch(`${origin}/api/export/chat/${chatId}?format=${format}`, { headers: member.headers });
      expect(refused.status, `member export (${format})`).toBe(HTTP_STATUS.notFound);
      expect(await refused.text()).toBe("");
    }

    // The HOST downloads the same transcript — proving the 404 is a ROLE gate, not a broken route.
    const allowed = await fetch(`${origin}/api/export/chat/${chatId}?format=jsonl`, { headers: host.headers });
    expect(allowed.status).toBe(HTTP_STATUS.ok);
    expect(await allowed.text()).toContain(PRE_JOIN);
  } finally {
    await host.trpc.character.remove.mutate({ characterId });
  }
});

// ══ 4. D122 — the multi-human persona plane ═════════════════════════════════════════════════════════════

const HOST_PERSONA_NAME = "D122 host cartographer";
const HOST_PERSONA_DESCRIPTION = "the host voice with a nonempty persona marker";
const MEMBER_PERSONA_NAME = "Zaraine";
const MEMBER_PERSONA_DESCRIPTION = "a wandering cartographer of the salt flats";
const CARD_USER_PROBE = "{{user}} is my brother";
const PERSONA_SECTION_ID = "persona";

/** The persona marker's row labels in a preview, voice part first. Empty when the section rendered nothing. */
function personaRowLabels(preview: TrpcClientOutput<"chat.previewAssembly">): readonly string[] {
  return preview.budget.sections.find((section) => section.sectionId === PERSONA_SECTION_ID)?.rows.map((row) => row.label) ?? [];
}

// Probe cleanup must retain one persona under each actor's own authority, including a fresh or crashed harness.
async function createProbePersona(actor: ActorClient, name: string, description: string): Promise<PersonaRow> {
  const owned = await actor.trpc.persona.list.query();
  if (owned.every((p) => p.name === name)) {
    await actor.trpc.persona.create.mutate({ input: { name: "D122 fixture baseline", description: "" } });
  }
  for (const stale of owned.filter((p) => p.name === name)) {
    await actor.trpc.persona.remove.mutate({ personaId: stale.id });
  }
  return await actor.trpc.persona.create.mutate({ input: { name, description } });
}

test("D122 ANCHOR: a HOST-pinned MEMBER-OWNED persona resolves in the room plane (card + assembly), and is not a dead pin", async ({ baseURL }) => {
  test.setTimeout(CASE_LIVE_TURN_MS);
  const origin = baseURL ?? "";
  const host = ownerActor(origin);
  // The card's own description probes CARD-context `{{user}}` — it renders against the room ANCHOR.
  const characterId = await freshCharacter(host, characterHandleSchema.parse("e2e-d122-persona"), {
    name: "Marrow",
    description: CARD_USER_PROBE,
    greetings: [{ text: GREETING }],
  });
  const member = await loginLocal(origin, handleSchema.parse(LOCAL_MEMBER.handle), LOCAL_MEMBER.password);
  // The persona is the MEMBER's OWN library entity (owner-sacred — minted under their principal, never the
  // host's). Idempotent across crashed runs.
  const persona = await createProbePersona(member, MEMBER_PERSONA_NAME, MEMBER_PERSONA_DESCRIPTION);
  // Empty persona descriptions produce no voice row; the ordering proof needs an explicit host voice.
  const hostPersona = await createProbePersona(host, HOST_PERSONA_NAME, HOST_PERSONA_DESCRIPTION);

  try {
    const started = await host.trpc.chat.startChat.mutate({ characterIds: [characterId], anchorPersonaId: hostPersona.id });
    const chatId = started.chat.id;
    await addMemberToChat(host, member, chatId, LOCAL_MEMBER.handle);

    // The MEMBER holds it as their own active persona for this room (the per-participant pointer). On its
    // own this steers the MEMBER's turns; the anchor pin below is what makes it the ROOM's `{{user}}`.
    await member.trpc.persona.setActivePersona.mutate({ chatId, personaId: persona.id });

    // BEFORE THE PIN — the room's anchor is the HOST's founding persona, so the voice part and the card's
    // `{{user}}` are the host's. The member is PRESENT, so D122 already puts their persona in the shared prompt,
    // but only as a headed people-block entry after the voice part, never as `{{user}}`. This is the honest
    // baseline for the pin, and exactly what a DEAD pin would look like after it.
    const unpinned = await host.trpc.chat.previewAssembly.query({ chatId, timeZone: UTC_TIME_ZONE });
    const unpinnedBytes = JSON.stringify(unpinned);
    expect(unpinnedBytes).toContain(MEMBER_PERSONA_NAME);
    expect(unpinnedBytes).toContain(MEMBER_PERSONA_DESCRIPTION);
    const unpinnedRows = personaRowLabels(unpinned);
    expect(unpinnedRows[0]).toContain(HOST_PERSONA_NAME);
    expect(unpinnedBytes).toContain(HOST_PERSONA_DESCRIPTION);
    expect(unpinnedRows.findIndex((label) => label.includes(MEMBER_PERSONA_NAME))).toBeGreaterThan(0);
    const unpinnedCard = await member.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(unpinnedCard.description).toBe(`${HOST_PERSONA_NAME} is my brother`);
    expect(unpinnedCard.description).not.toBe(`${MEMBER_PERSONA_NAME} is my brother`);

    // ── The HOST pins the MEMBER-OWNED persona as the room ANCHOR. Consent is the persona OWNER's present
    // membership, so this pin is legal — and D122's whole point is that it must not be a DEAD pin. ──
    await host.trpc.chat.setChatAnchorPersona.mutate({ chatId, personaId: persona.id });

    // The room's SHARED assembly now voices the member-owned persona: its part moves to the front of the
    // persona marker (ADR 0250 — the anchor human's seat persona binds `{{user}}`) and its description still
    // rides (owner ruling 2 — the presentation surface enters the shared prompt unconditionally, no toggle).
    // Pre-D122 the resolver read personas under the host's ownership, so a member-owned anchor resolved NULL.
    const pinned = await host.trpc.chat.previewAssembly.query({ chatId, timeZone: UTC_TIME_ZONE });
    expect(JSON.stringify(pinned)).toContain(MEMBER_PERSONA_DESCRIPTION);
    expect(personaRowLabels(pinned)[0]).toContain(MEMBER_PERSONA_NAME);

    // The member's OWN card read renders card `{{user}}` against that anchor — the display side of the same
    // resolver, read as the member (whose card view is itself D22-clamped at the room's `sheet` default).
    const card = await member.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(card.description).toBe(`${MEMBER_PERSONA_NAME} is my brother`);
    expect(card.description).not.toBe("User is my brother"); // the pre-D122 kit-floor symptom

    // The HOST's card read resolves the same anchor (the pin is the ROOM's, not per-viewer).
    const hostCard = await host.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(hostCard.description).toBe(`${MEMBER_PERSONA_NAME} is my brother`);

    // REFUSAL: re-pinning the room anchor is HOST-only — a member cannot clear the host's pin.
    const refused = await member.expectError("chat.setChatAnchorPersona", { chatId, personaId: null }, "mutation");
    expect(refused.status).toBeGreaterThanOrEqual(HTTP_STATUS.badRequest);

    // D315: the pin holds. Once the member leaves, the room still reads their persona as the card's identity, so
    // its name in the card is lawful. Voice stays consent-gated: the host's seat takes the voice part and the departed
    // persona has no row in the persona marker. The pinned case above is this case's positive control.
    await member.trpc.invites.selfLeave.mutate({ chatId });
    const held = await host.trpc.chat.getChat.query({ chatId });
    expect(held.anchorState).toBe("held");
    expect(held.anchorPersonaId).toBe(persona.id);
    const heldCard = await host.trpc.chat.getMemberCard.query({ chatId, characterId, timeZone: UTC_TIME_ZONE });
    expect(heldCard.description).toBe(`${MEMBER_PERSONA_NAME} is my brother`);
    const heldRows = personaRowLabels(await host.trpc.chat.previewAssembly.query({ chatId, timeZone: UTC_TIME_ZONE }));
    expect(heldRows[0]).toContain(HOST_PERSONA_NAME);
    expect(nonEmpty(heldRows).filter((label) => label.includes(MEMBER_PERSONA_NAME))).toEqual([]);
  } finally {
    await host.trpc.character.remove.mutate({ characterId });
    await member.trpc.persona.remove.mutate({ personaId: persona.id });
    await host.trpc.persona.remove.mutate({ personaId: hostPersona.id });
  }
});

/** Poll the canon (as the host) until the fixture turn's assistant reply has COMMITTED, or give up. The
 *  fixture streams in milliseconds, but `chat.send` returns on ACCEPTANCE — the commit lands over the bus a
 *  beat later, so a bare read races it.
 *
 *  SINGLE-EXIT ON PURPOSE. The obvious `return reply` / trailing `return undefined` shape is caught in a
 *  pincer: biome's `noUselessReturn`/`noUselessUndefined` reject the trailing statement, and dropping it
 *  reds `types:tests-dom` with TS7030 (`noImplicitReturns`, which the root `typecheck:graph` program does
 *  NOT enforce — it only surfaced in the commit hook). One accumulator + one return satisfies both. */
async function pollForReply(host: ActorClient, chatId: ChatId): Promise<MessagesPage["messages"][number] | undefined> {
  let reply: MessagesPage["messages"][number] | undefined;
  await expect
    .poll(
      async () => {
        const page = await host.trpc.chat.listMessages.query({ chatId });
        reply = [...page.messages].reverse().find((m) => m.role === "assistant" && m.content.includes(FIXTURE_COVER_MARKER));
        return reply !== undefined;
      },
      { timeout: REPLY_POLL_TIMEOUT_MS, intervals: [REPLY_POLL_INTERVAL_MS] },
    )
    .toBe(true);
  return reply;
}

// D122 R0/R1's OTHER half: a MEMBER-TRIGGERED turn. The anchor arm above proves the room-plane pin; this
// proves the trigger-plane read — the bytes a member's OWN turn actually shipped. The instrument is the
// STAMPED wire record (`chat.getVariantWire`, host-gated, immutable), not a dry-run preview: `previewAssembly`
// previews the HOST's next turn, so it resolves the HOST's persona by construction and can never observe
// this. The real streamed turn uses only the external scripted provider.
test("D122 TRIGGER: a MEMBER-triggered turn ships THEIR persona in the assembled prompt (the stamped wire record)", async ({ baseURL }) => {
  test.setTimeout(CASE_LIVE_FOLLOW_UP_MS);
  const origin = baseURL ?? "";
  const host = ownerActor(origin);
  await using fixture = await startFixtureProvider(E2E_RUN_PORTS.fixtureProvider, undefined, "What happened to the well?");
  let restoreProvider: (() => Promise<void>) | undefined;
  const characterId = await freshCharacter(host, characterHandleSchema.parse("e2e-d122-trigger"), {
    name: "Marrow",
    description: "e2e member-triggered persona probe",
    greetings: [{ text: GREETING }],
  });
  const member = await loginLocal(origin, handleSchema.parse(LOCAL_MEMBER.handle), LOCAL_MEMBER.password);
  const owned = await member.trpc.persona.list.query();
  for (const stale of owned.filter((p) => p.name === MEMBER_PERSONA_NAME)) {
    await member.trpc.persona.remove.mutate({ personaId: stale.id });
  }
  const persona = await member.trpc.persona.create.mutate({
    input: { name: MEMBER_PERSONA_NAME, description: MEMBER_PERSONA_DESCRIPTION },
  });

  try {
    restoreProvider = await configureCustomProvider(host, fixture.baseUrl, "fixture-model");
    const started = await host.trpc.chat.startChat.mutate({ characterIds: [characterId] });
    const chatId = started.chat.id;
    await addMemberToChat(host, member, chatId, LOCAL_MEMBER.handle);
    await member.trpc.persona.setActivePersona.mutate({ chatId, personaId: persona.id });

    // THE HOST MUST BE PRESENT. `deferIfHostOffline` (Part III §5) queues a non-host member's owed AI turn as
    // a durable `pending_turns` row whenever the funding host reads as OFFLINE — so a member send against a
    // socket-less host commits the user row and generates NOTHING. Holding a host chat-room socket open for
    // the turn is what a real co-present host has, and it is the difference between a live turn and a
    // silently deferred one (this cost a run to find).
    const hostSocket = await openChatRoomCollection({
      socketId: runSocketId(),
      baseUrl: origin,
      headers: host.headers,
      chatId,
      until: (values) => values.some((v) => JSON.stringify(v).includes(FIXTURE_COVER_MARKER)),
      timeoutMs: REPLY_POLL_TIMEOUT_MS,
    });

    // The MEMBER fires the turn. The anchor is deliberately UNSET, so the only way their persona can reach
    // the prompt is the trigger-plane resolution D122 widened.
    const turnPreset = await member.trpc.preset.create.mutate({
      name: "e2e turn params",
      kind: "chat",
      config: makePromptConfig({ params: { maxOutputTokens: 64 } }),
    });
    await member.trpc.settings.updateUserSettingsSection.mutate({ section: "seeds", patch: { defaultPresetId: turnPreset.id } });
    await member.trpc.chat.send.mutate({ chatId, timeZone: UTC_TIME_ZONE, content: "What happened to the well?" });
    // The presence socket must have SEEN the reply: a timed-out socket means the host was offline for part of
    // the turn, and the proof below would then describe a deferred turn rather than a live one.
    requireSatisfied(await hostSocket.collection, "host presence socket");

    // The reply row + its variant, read as the HOST (the wire record is a host/admin inspector read).
    // `chat.send` resolves when the turn is ACCEPTED, not when it commits (the reply lands over the bus), so
    // poll the canon for the committed row rather than racing it.
    const reply = await pollForReply(host, chatId);
    if (reply === undefined) {
      throw new Error("the fixture turn's reply must have committed");
    }
    const variants = await host.trpc.chat.listMessageVariants.query({ chatId, messageId: reply.id });
    const variantId = variants.at(-1)?.variantId;
    if (variantId === undefined) {
      throw new Error("the committed reply carries no variant");
    }

    // THE PROOF: the prompt STAMPED on that variant — the bytes that went to the model — carries the
    // member's persona name and description. Pre-D122 this read NULL for a non-host trigger and `{{user}}`
    // fell to the kit floor "User".
    const wireBytes = JSON.stringify(await host.trpc.chat.getVariantWire.query({ chatId, variantId }));
    expect(wireBytes).toContain(MEMBER_PERSONA_NAME);
    expect(wireBytes).toContain(MEMBER_PERSONA_DESCRIPTION);
    expect(wireBytes).not.toContain("roleplay with User"); // the pre-D122 kit-floor symptom
  } finally {
    await host.trpc.character.remove.mutate({ characterId });
    await member.trpc.persona.remove.mutate({ personaId: persona.id });
    await restoreProvider?.();
  }
});
