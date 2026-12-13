// E2E (LOCAL mode) — the MID-SLOT RESUME arm of the §3.6 hidden-span strip (808ba09cc6), with two real
// principals. This is the ONE §3.6 sub-claim the existing live specs cannot reach, and it had never been
// driven end-to-end.
//
// THE DEFECT IT PINS (808ba09cc6, "CONFIRMED LEAK — member-visible, exploitable on demand"): the hidden-span
// scrub is STATEFUL over a slot's whole delta stream — a `<lie …/>` opener is withheld until its `/>`
// arrives. That state used to be allocated PER SUBSCRIPTION (one map in the SSE generator, another thrown
// away inside every `replayChatEvents` call), so any reader that began — or RESUMED — while a span was open
// cold-started mid-tag. The continuation carries no `<`, so a fresh scrubber called all of it safe and
// forwarded the secret's tail. And it was an ORACLE, not a race: the withheld opener makes the member's
// ghost visibly STALL, telling them exactly when to reconnect. The fix moved the state to the PRODUCER
// (`createMemberDeltaStamper`, stamping `ChatBusEvent.memberText` before the durable append), making every
// read seam a stateless field read.
//
// WHY THE SIBLING SPECS DON'T COVER IT: `live-reasoning-strip` replays from `sinceSeq: 0`, i.e. from BEFORE
// the opener — a stateful reader and a per-subscription one behave identically there. The defect only
// exists in the byte window BETWEEN the two chunks of a straddling tag, so this spec resumes from exactly
// that boundary. The fixture provider streams the span in two chunks for this reason
// (support/fixture-provider.ts).
//
// THE INSTRUMENT: the durable chat-ROOM replay at a cursor equal to the seq of the opener's own frame, so
// the member's FIRST delivered delta is the tag's tail. Two belts against a vacuous green —
//   • a DIFFERENTIAL: the HOST resumes from the SAME cursor and MUST receive the tail (so the assertion is
//     "withheld from the member", not "nobody gets anything after that cursor");
//   • a DELIVERY floor: the member MUST receive the post-`/>` prose that rides the SAME chunk as the tail
//     (so "delivered nothing at all" cannot pass as "correctly withheld").
//
// Routine model-free selection: the real turn uses only the external scripted provider.

import { handleSchema } from "@orb/contracts/identity";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { makePromptConfig } from "@orb/testkit/iso";
import { pageObject, pageString } from "@orb/tooling/floor/browser/page-validate";
import { addMemberToChat, configureCustomProvider, loginLocal, ownerActor } from "./support/actors.ts";
import { expect, test } from "./support/corpus-test.ts";
import {
  FIXTURE_COVER_MARKER,
  FIXTURE_LIE_REASON,
  FIXTURE_LIE_SPAN_OPEN,
  FIXTURE_LIE_TAIL,
  FIXTURE_POST_SPAN_PROSE,
  startFixtureProvider,
} from "./support/fixture-provider.ts";
import { E2E_RUN_PORTS, LOCAL_MEMBER } from "./support/modes.ts";
import { runSocketId } from "./support/run-names.ts";
import type { StreamValue } from "./support/sse.ts";
import { collectChatRoomFrames, deliveredText, openChatRoomCollection, readStreamEvent, requireSatisfied, textDeltaOf } from "./support/sse.ts";
import { CASE_LIVE_FOLLOW_UP_MS } from "./support/timeouts.ts";

const CARD_HANDLE = "e2e-span-resume";
const STREAM_TIMEOUT_MS = 60_000;
/** A distinctive fragment of the opener chunk — used to LOCATE its durable frame in the host's stream. */
const OPENER_MARKER = FIXTURE_LIE_SPAN_OPEN.slice(-24);

/** Stop collecting once the turn's reply has COMMITTED for this viewer (its content carries the cover
 *  marker) — by then every delta of the slot has flowed past. */
function sawReply(values: readonly StreamValue[]): boolean {
  return values.some((value) => {
    const event = readStreamEvent(value);
    if (event["type"] !== "messageCommitted" || event["view"] === undefined) {
      return false;
    }
    const view = pageObject(event["view"], "committed SSE view");
    return pageString(view["content"], "committed SSE view content").includes(FIXTURE_COVER_MARKER);
  });
}

/** The durable `seq` of the frame carrying the span's OPENER chunk, read off the HOST's stream (the host
 *  sees deltas verbatim, so the raw opener bytes are findable there). Resuming AT this seq puts a reader's
 *  first delta squarely inside the still-open tag. */
function openerSeq(values: readonly StreamValue[]): number | undefined {
  // A delta never fans without its row (D342), so its frame always carries a cursor.
  return values.find((value) => textDeltaOf(value)?.includes(OPENER_MARKER))?.seq ?? undefined;
}

test("P3 mid-slot resume: a MEMBER resuming INSIDE an open <lie> tag never receives its tail; the HOST does", async ({ baseURL }) => {
  test.setTimeout(CASE_LIVE_FOLLOW_UP_MS);
  const origin = baseURL ?? "";
  const host = ownerActor(origin);
  await using fixture = await startFixtureProvider(E2E_RUN_PORTS.fixtureProvider, undefined, "What happened to the well?");
  let restoreProvider: (() => Promise<void>) | undefined;

  const priorList = await host.trpc.character.list.query({});
  const prior = priorList.items.find((c) => c.handle === CARD_HANDLE);
  if (prior !== undefined) {
    await host.trpc.character.remove.mutate({ characterId: prior.id });
  }
  const character = await host.trpc.character.create.mutate({
    input: { handle: CARD_HANDLE, name: "Baron", description: "e2e mid-slot resume probe", greetings: [{ text: "The hall is cold." }] },
  });

  try {
    restoreProvider = await configureCustomProvider(host, fixture.baseUrl, "fixture-model");
    const started = await host.trpc.chat.startChat.mutate({ characterIds: [character.id] });
    const chatId = started.chat.id;
    await host.trpc.rpg.createGame.mutate({ chatId, mode: "lite" });
    await host.trpc.rpg.updateConfig.mutate({ chatId, patch: { deception: true, hiddenContentReveal: true } });

    const member = await loginLocal(origin, handleSchema.parse(LOCAL_MEMBER.handle), LOCAL_MEMBER.password);
    await addMemberToChat(host, member, chatId, LOCAL_MEMBER.handle);

    // The HOST watches the turn live — their stream carries the raw deltas, which is how we learn the
    // durable seq of the opener chunk (the cursor the member will resume from). The host fires the turn
    // themselves, so no host-presence defer applies.
    const hostLive = await openChatRoomCollection({
      socketId: runSocketId(),
      baseUrl: origin,
      headers: host.headers,
      chatId,
      until: sawReply,
      timeoutMs: STREAM_TIMEOUT_MS,
    });
    const turnPreset = await host.trpc.preset.create.mutate({
      name: "e2e turn params",
      kind: "chat",
      config: makePromptConfig({ params: { maxOutputTokens: 64 } }),
    });
    await host.trpc.settings.updateUserSettingsSection.mutate({ section: "seeds", patch: { defaultPresetId: turnPreset.id } });
    await host.trpc.chat.send.mutate({ chatId, timeZone: UTC_TIME_ZONE, content: "What happened to the well?" });
    const hostValues = requireSatisfied(await hostLive.collection, "host live");

    const cursor = openerSeq(hostValues);
    expect(cursor, "the host's stream must carry the span's opener chunk (the fixture streams it split)").toBeDefined();
    const sinceSeq = cursor ?? 0;

    // ── THE RESUME. Both viewers re-attach at the SAME cursor — the boundary between the opener and the
    // tail — so each one's first delivered delta is the tag's continuation. ──
    const memberResume = requireSatisfied(
      await collectChatRoomFrames({
        socketId: runSocketId(),
        baseUrl: origin,
        headers: member.headers,
        chatId,
        sinceSeq,
        until: sawReply,
        timeoutMs: STREAM_TIMEOUT_MS,
      }),
      "member resume",
    );
    const hostResume = requireSatisfied(
      await collectChatRoomFrames({
        socketId: runSocketId(),
        baseUrl: origin,
        headers: host.headers,
        chatId,
        sinceSeq,
        until: sawReply,
        timeoutMs: STREAM_TIMEOUT_MS,
      }),
      "host resume",
    );

    const memberBytes = JSON.stringify(memberResume);

    // DELIVERY FLOOR — read from text deltas only, because the committed frame repeats this prose and would pass
    // with no resumed delta at all. The post-`/>` prose rides the SAME chunk as the tail, so receiving it proves the
    // reader got that chunk and withheld only the tag.
    expect(deliveredText(memberResume), "the member's resumed deltas must deliver the chunk's visible bytes").toContain(FIXTURE_POST_SPAN_PROSE);

    // THE INVARIANT — no tail, no tag, in the member's whole resumed payload.
    expect(memberBytes).not.toContain(FIXTURE_LIE_TAIL);
    expect(memberBytes).not.toContain(FIXTURE_LIE_REASON);
    expect(memberBytes).not.toContain("<lie");

    // THE DIFFERENTIAL — the HOST resuming from the identical cursor DOES receive the tail, so the member's
    // clean payload is a per-viewer withholding, not "the cursor was past everything".
    expect(deliveredText(hostResume), "the host resuming from the same cursor must receive the tail (else the cursor proved nothing)").toContain(
      FIXTURE_LIE_TAIL,
    );
  } finally {
    await host.trpc.character.remove.mutate({ characterId: character.id });
    await restoreProvider?.();
  }
});
