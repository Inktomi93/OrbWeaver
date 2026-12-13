// E2E (LOCAL mode) — the P3 deception REASONING-CHANNEL host-only cut (D110 §3.6), proven END-TO-END through
// the REAL member SSE + durable-replay paths with a REAL member principal. This is the half of §3.6 the
// member-strip spec (live-member-strip.local.spec.ts) documented as domain-only: when a game is
// DECEPTION-ACTIVE, the WHOLE reasoning channel goes host-only — a member's live chat ROOM and its
// durable replay must carry NO reasoning (deltas nulled, `view.reasoning` nulled, `reasoningStreamDone`
// dropped), while the HOST's stream carries it verbatim.
//
// THE DETERMINISTIC INPUT (the legit way, no product backdoor): reasoning is MODEL-GENERATED. `chat.editReasoning`
// can rewrite a stored trace, but it cannot create the live reasoning channel this spec proves the strip on, and
// `reasoningHostOnly` lives only in the chat room source. So the deterministic source is a SCRIPTED OpenAI-compatible PROVIDER
// (support/fixture-provider.ts) the app talks to through a REAL `custom-openai` (BYO endpoint) connection — the same
// product path a user gets pointing orbweaver at any OpenAI-compatible endpoint. The fixture streams a known
// `reasoning` channel (spelling the lie's truth) + a `<lie>` body span, so a real `chat.send` turn produces
// both hidden-class channels deterministically. This is harness test infra (like a mock IdP), NOT a product
// change.
//
// THE PROOF runs entirely through paths a real member/host use:
//   1. LIVE: the MEMBER attaches their OWN socket's chat room; the host fires the turn; the member's
//      collected stream has ZERO reasoning bytes (no reasoning delta, no `view.reasoning`, and the lie truth is
//      absent everywhere), while the HOST's live stream carries the reasoning channel + the truth.
//   2. REPLAY: the same two viewers replay from `sinceSeq: 0` (the durable log the client seeds on attach)
//      — the member's replay is reasoning-free; the host's carries it. Same verdict, both halves of the stream.
//
// Routine model-free selection: the real turn uses only the external scripted provider.

import type { MessageView } from "@orb/contracts/chat";
import { messageViewSchema } from "@orb/contracts/chat";
import { handleSchema } from "@orb/contracts/identity";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { makePromptConfig, present } from "@orb/testkit/iso";
import { pageObject, pageString } from "@orb/tooling/floor/browser/page-validate";
import { addMemberToChat, configureCustomProvider, loginLocal, ownerActor } from "./support/actors.ts";
import { expect, test } from "./support/corpus-test.ts";
import { FIXTURE_COVER_MARKER, FIXTURE_LIE_TRUTH, startFixtureProvider } from "./support/fixture-provider.ts";
import { E2E_RUN_PORTS, LOCAL_MEMBER } from "./support/modes.ts";
import { runSocketId } from "./support/run-names.ts";
import type { StreamValue } from "./support/sse.ts";
import { collectChatRoomFrames, openChatRoomCollection, readStreamEvent, requireSatisfied } from "./support/sse.ts";
import { CASE_LIVE_FOLLOW_UP_MS } from "./support/timeouts.ts";

const CARD_HANDLE = "e2e-reasoning-strip";
const STREAM_TIMEOUT_MS = 60_000;

/** Did any collected stream value carry a reasoning byte — a `reasoning`-kind delta OR a non-null
 *  `view.reasoning`? The member's stream must have NONE on a deception game. */
function hasReasoning(values: readonly StreamValue[]): boolean {
  return values.some((value) => {
    const event = readStreamEvent(value);
    if (event["type"] === "delta") {
      const delta = pageObject(event["delta"], "SSE reasoning delta");
      if (pageString(delta["kind"], "SSE reasoning delta kind") === "reasoning" && pageString(delta["text"], "SSE reasoning delta text").length > 0) {
        return true;
      }
    }
    if (!("view" in event)) {
      return false;
    }
    const view = pageObject(event["view"], "SSE reasoning view");
    if (view["reasoning"] === null) {
      return false;
    }
    pageString(view["reasoning"], "SSE view reasoning");
    return true;
  });
}

/** Serialize the unnormalized parsed frames, including unknown fields, for whole-payload leak checks. */
function streamBytes(values: readonly StreamValue[]): string {
  return JSON.stringify(values);
}

/** The turn's REPLY committed row (identified by the member-visible cover marker — the greeting doesn't carry
 *  it), or undefined. The stop-collecting signal: the fixture streams reasoning THEN the cover-prose body, so
 *  once the reply commit lands both channels have flowed past this viewer. */
function replyCommit(values: readonly StreamValue[]): StreamValue | undefined {
  return values.find((value) => {
    const event = readStreamEvent(value);
    if (event["type"] !== "messageCommitted" || event["view"] === undefined) {
      return false;
    }
    const view = pageObject(event["view"], "committed SSE view");
    return pageString(view["content"], "committed SSE view content").includes(FIXTURE_COVER_MARKER);
  });
}

/** The message view a `messageCommitted` value carries. */
function committedView(value: StreamValue | undefined): MessageView | undefined {
  if (value === undefined) {
    return undefined;
  }
  const event = readStreamEvent(value);
  return event["type"] === "messageCommitted" && event["view"] !== undefined ? messageViewSchema.parse(event["view"]) : undefined;
}

/** Stop once the turn's reply commit has landed for this viewer (its content carries the cover marker). */
function sawReply(values: readonly StreamValue[]): boolean {
  return replyCommit(values) !== undefined;
}

test("P3 reasoning host-only: a deception turn's reasoning channel is withheld from the MEMBER's live SSE + replay, delivered to the HOST", async ({
  baseURL,
}) => {
  test.setTimeout(CASE_LIVE_FOLLOW_UP_MS);
  const origin = baseURL ?? "";
  const host = ownerActor(origin);

  await using fixture = await startFixtureProvider(E2E_RUN_PORTS.fixtureProvider, undefined, "What happened to the well?");
  let restoreProvider: (() => Promise<void>) | undefined;

  // Fresh spec-owned character (idempotent across crashed runs).
  const priorList = await host.trpc.character.list.query({});
  const prior = priorList.items.find((c) => c.handle === CARD_HANDLE);
  if (prior !== undefined) {
    await host.trpc.character.remove.mutate({ characterId: prior.id });
  }
  const character = await host.trpc.character.create.mutate({
    input: { handle: CARD_HANDLE, name: "Baron", description: "e2e reasoning-strip probe", greetings: [{ text: "Welcome to the keep." }] },
  });

  try {
    // HOST: point the chat Model role at the scripted fixture (a real `custom-openai` connection), a lite game with
    // deception active, and seat the member.
    restoreProvider = await configureCustomProvider(host, fixture.baseUrl, "fixture-model");
    const started = await host.trpc.chat.startChat.mutate({ characterIds: [character.id] });
    const chatId = started.chat.id;
    await host.trpc.rpg.createGame.mutate({ chatId, mode: "lite" });
    await host.trpc.rpg.updateConfig.mutate({ chatId, patch: { deception: true, hiddenContentReveal: true } });

    const member = await loginLocal(origin, handleSchema.parse(LOCAL_MEMBER.handle), LOCAL_MEMBER.password);
    await addMemberToChat(host, member, chatId, LOCAL_MEMBER.handle);

    // ── LIVE: both viewers subscribe their OWN stream, THEN the host fires a real turn (the fixture streams a
    // reasoning channel + a <lie>). Collect each stream until the assistant reply commits. ──
    const [memberLive, hostLive] = await Promise.all([
      openChatRoomCollection({ socketId: runSocketId(), baseUrl: origin, headers: member.headers, chatId, until: sawReply, timeoutMs: STREAM_TIMEOUT_MS }),
      openChatRoomCollection({ socketId: runSocketId(), baseUrl: origin, headers: host.headers, chatId, until: sawReply, timeoutMs: STREAM_TIMEOUT_MS }),
    ]);
    const turnPreset = await host.trpc.preset.create.mutate({
      name: "e2e turn params",
      kind: "chat",
      config: makePromptConfig({ params: { maxOutputTokens: 64 } }),
    });
    await host.trpc.settings.updateUserSettingsSection.mutate({ section: "seeds", patch: { defaultPresetId: turnPreset.id } });
    await host.trpc.chat.send.mutate({ chatId, timeZone: UTC_TIME_ZONE, content: "What happened to the well?" });

    // Both collections must have SEEN the reply commit: the member's arm below is all absence assertions, which a
    // timed-out empty stream would pass without delivering a byte.
    const [memberCollection, hostCollection] = await Promise.all([memberLive.collection, hostLive.collection]);
    const memberValues = requireSatisfied(memberCollection, "member live");
    const hostValues = requireSatisfied(hostCollection, "host live");

    // The MEMBER's live stream: NO reasoning channel at all, and the lie truth absent from the whole payload
    // (body span stripped AND reasoning withheld) — the security-critical invariant, at the real wire.
    expect(hasReasoning(memberValues)).toBe(false);
    expect(streamBytes(memberValues)).not.toContain(FIXTURE_LIE_TRUTH);
    // The HOST's live stream: the reasoning channel IS delivered, carrying the truth (the host sees the model's
    // thinking) — proves the withholding is per-VIEWER, not a blanket drop.
    expect(hasReasoning(hostValues)).toBe(true);
    expect(streamBytes(hostValues)).toContain(FIXTURE_LIE_TRUTH);

    // ── REPLAY: the durable log from sinceSeq 0 (the client's draft-promotion seed) — same per-viewer
    // verdict on the replay half. The turn has committed, so a fresh connect replays it. ──
    const memberReplay = requireSatisfied(
      await collectChatRoomFrames({
        socketId: runSocketId(),
        baseUrl: origin,
        headers: member.headers,
        chatId,
        sinceSeq: 0,
        until: sawReply,
        timeoutMs: STREAM_TIMEOUT_MS,
      }),
      "member replay",
    );
    const hostReplay = requireSatisfied(
      await collectChatRoomFrames({
        socketId: runSocketId(),
        baseUrl: origin,
        headers: host.headers,
        chatId,
        sinceSeq: 0,
        until: sawReply,
        timeoutMs: STREAM_TIMEOUT_MS,
      }),
      "host replay",
    );

    expect(hasReasoning(memberReplay)).toBe(false);
    expect(streamBytes(memberReplay)).not.toContain(FIXTURE_LIE_TRUTH);
    expect(hasReasoning(hostReplay)).toBe(true);
    expect(streamBytes(hostReplay)).toContain(FIXTURE_LIE_TRUTH);

    // Cross-check the at-commit body view: the member's REPLY row exists (they see the turn happened, cover
    // prose intact) but its content is lie-stripped and its reasoning is null — the durable member truth. The
    // HOST's same reply row carries the reasoning verbatim.
    const memberReplyCommit = committedView(replyCommit(memberReplay));
    expect(memberReplyCommit).toBeDefined();
    expect(memberReplyCommit?.reasoning ?? null).toBeNull();
    expect(memberReplyCommit?.content ?? "").toContain(FIXTURE_COVER_MARKER);
    expect(present(memberReplyCommit).content).not.toContain(FIXTURE_LIE_TRUTH);

    const hostReplyCommit = committedView(replyCommit(hostReplay));
    expect(hostReplyCommit?.reasoning ?? "").toContain(FIXTURE_LIE_TRUTH);
  } finally {
    await host.trpc.character.remove.mutate({ characterId: character.id });
    await restoreProvider?.();
  }
});
