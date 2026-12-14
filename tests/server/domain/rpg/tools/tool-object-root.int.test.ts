// A game whose actors carry different trackers records state on the Messages wire: the dedicated round's
// `update_party` goes out with an object root (a batch of per-group entries), so the vendor takes it in cheap mode and
// on the folded fallback, and the batch call lands each entry. The scripted edge answers the vendor's documented 400
// for a tool root that is not one object; a game whose trackers apply to everyone is the control. A batch with one bad
// entry is still a usable round: the good entry applies once, the bad one is dropped by name, and no structured retry
// goes out to restate or lose it. A model delta on an unread meter starts from its ceiling and is not clamped (the
// `applyTrackerWrites` header): 100 plus 7 reads 107 with no per-carrier max raised.
// @subject packages/server/src/domain/rpg/substrate/readonly-axis.ts
// @subject packages/server/src/domain/rpg/tools/apply.ts
// @subject packages/server/src/domain/rpg/tools/rounds/tool-round.ts
// @subject packages/server/src/domain/rpg/substrate/extraction-prompt.ts

import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import type { RpgTrackerDef } from "@orb/contracts/rpg";
import { actorRefKey, rpgTrackerDefSchema } from "@orb/contracts/rpg";
import { jsonValueSchema } from "@orb/kit/json";
import { appendedBy, finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, anthropicTextReply, messageEnd, messageStart, toolUseBlock } from "@orb/testkit/node/helpers";
import { z } from "zod";

const MODEL = modelIdSchema.parse("claude-opus-5-5");
const MESSAGES_PATH = "/v1/messages";
const STEELED = "steeled against the dark";
const GRIT = "grit";

/** One wire tool as the Messages body carries it. */
const wireToolSchema = z.looseObject({ name: z.string(), ["input_schema"]: z.record(z.string(), z.unknown()) });
const messagesBodySchema = z.looseObject({
  tools: z.array(wireToolSchema).optional(),
  // A structured state round asks for its change list here; the tool round never does.
  ["output_config"]: z.looseObject({ format: z.unknown().optional() }).optional(),
});

/** The Messages API's tool contract: `input_schema.type` is `"object"`, and no union stands at the root. */
function vendorRefusal(tools: readonly z.infer<typeof wireToolSchema>[]): string | null {
  for (const [index, tool] of tools.entries()) {
    const schema = tool["input_schema"];
    if (schema["type"] !== "object") {
      return `tools.${String(index)}.custom.input_schema.type: Field required`;
    }
    if ("oneOf" in schema || "anyOf" in schema || "allOf" in schema) {
      return `tools.${String(index)}.custom.input_schema: input_schema does not support oneOf, allOf, or anyOf at the top level`;
    }
  }
  return null;
}

type Reply = () => Response;

interface AnthropicRpgRoom extends AsyncDisposable {
  readonly root: Awaited<ReturnType<typeof createChatRoot>>["root"];
  readonly owner: Awaited<ReturnType<typeof createChatRoot>>["owner"];
  readonly chatId: Awaited<ReturnType<typeof createChatRoot>>["chatId"];
  /** Every Messages body the room sent, oldest first, the refused ones included. */
  readonly bodies: readonly z.infer<typeof messagesBodySchema>[];
}

/** The game's one actor tracker: `resolve` (text, set) or `grit` (meter, delta), on the user only (two write groups:
 *  the user, and the roster that carries nothing) or on everyone (one group). */
interface RoomOptions {
  readonly mode: "cheap" | "folded";
  readonly split: boolean;
  readonly tracker?: "resolve" | "grit";
  /** The answer to a structured state retry, should the round send one; a room without it answers from `replies`. */
  readonly retry?: Reply;
}

/** A lite game on the shipped `anthropic` row, its one tracker per {@link RoomOptions}. */
async function anthropicRpgRoom(replies: readonly Reply[], options: RoomOptions): Promise<AnthropicRpgRoom> {
  await using construction = new AsyncDisposableStack();
  const nextReply = construction.use(finiteReplies("anthropic rpg round", replies)).take;
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("the anthropic provider row has no endpoint");
  }
  const corpus = createCorpusProviderExecution({
    baseUrl: endpoint,
    modelIds: [MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned reply.",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
  });
  const bodies: z.infer<typeof messagesBodySchema>[] = [];
  const room = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      server: { rpgTrace: true, secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method !== "POST" || !new URL(request.url).pathname.endsWith(MESSAGES_PATH)) {
          return await corpus.execute(request);
        }
        const body = messagesBodySchema.parse(jsonValueSchema.parse(await request.json()));
        bodies.push(body);
        const refusal = vendorRefusal(body.tools ?? []);
        if (refusal !== null) {
          return Response.json({ type: "error", error: { type: "invalid_request_error", message: refusal } }, { status: 400 });
        }
        if (options.retry !== undefined && body["output_config"]?.format !== undefined) {
          return options.retry();
        }
        return nextReply()();
      },
    }),
  );
  const credential = await room.root.services.credentials.add({ principal: room.owner, provider: "anthropic", key: "controlled-corpus-key" });
  const connection = await room.root.services.connection.create({
    principal: room.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
  });
  await room.root.services.connection.setBinding({ principal: room.owner, task: "chat", connectionId: connection.id });
  const appliesTo: RpgTrackerDef["appliesTo"] = options.split ? [actorRefKey({ kind: "user", userId: room.owner.userId })] : "everyone";
  const tracker =
    options.tracker === "grit"
      ? rpgTrackerDefSchema.parse({ key: GRIT, label: "Grit", shape: "meter", max: 100, write: "delta", subject: "actor", appliesTo })
      : rpgTrackerDefSchema.parse({ key: "resolve", label: "Resolve", shape: "text", write: "set", subject: "actor", appliesTo });
  await room.root.services.rpg.createGame({ principal: room.owner, chatId: room.chatId, mode: "lite" });
  await room.root.services.rpg.updateConfig({
    principal: room.owner,
    chatId: room.chatId,
    extractionMode: options.mode,
    patch: { stateCaptureVehicle: "tools", trackers: [tracker] },
  });
  const lifetime = construction.move();
  return { root: room.root, owner: room.owner, chatId: room.chatId, bodies, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

const PLAYER_WRITE = { targetRef: "player", trackerSets: [{ key: "resolve", value: STEELED }] };

function prose(text: string): Reply {
  return () => anthropicSse(anthropicTextReply(MODEL, text));
}

/** The round's answer: one `update_party` call with the arguments its schema asks for. */
function partyCall(input: unknown): Reply {
  return () =>
    anthropicSse([
      messageStart(MODEL),
      ...toolUseBlock(0, { id: "toolu_0", name: "update_party", inputJson: JSON.stringify(input) }),
      ...messageEnd({ stopReason: "tool_use" }),
    ]);
}

type SentBody = AnthropicRpgRoom["bodies"][number];

/** One dial's `update_party` as the vendor received it. */
function partyToolOf(body: SentBody | undefined): Record<string, unknown> | undefined {
  return body?.tools?.find((tool) => tool.name === "update_party")?.["input_schema"];
}

/** One turn and its background round, bracketed: `bodies` are this turn's dials only, oldest first. */
async function playTurn(room: AnthropicRpgRoom): Promise<{ readonly bodies: readonly SentBody[]; readonly view: string; readonly failed: boolean }> {
  const params = { principal: room.owner, chatId: room.chatId };
  const { entries } = await appendedBy(room.bodies, async (): Promise<void> => {
    await room.root.services.chat.generate(params);
    await room.root.settleBackground();
  });
  const flushed = (room.root.app.rpgTrace?.recent({ chatId: room.chatId }) ?? []).map(({ event }) => event).filter((event) => "outcome" in event);
  return {
    bodies: entries,
    view: JSON.stringify(await room.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })),
    failed: flushed.some((event) => "outcome" in event && event.outcome === "failed"),
  };
}

test("a two-group game in cheap mode sends update_party as an object-rooted batch, and the batch call records state", async () => {
  await using room = await anthropicRpgRoom([prose("Mira squares her shoulders."), partyCall({ party: [PLAYER_WRITE] })], { mode: "cheap", split: true });
  const turn = await playTurn(room);
  expect(turn.bodies).toHaveLength(2);
  expect(partyToolOf(turn.bodies[1])).toMatchObject({ type: "object", properties: { party: { type: "array" } } });
  expect(turn.failed).toBe(false);
  expect(turn.view).toContain(STEELED);
});

test("a two-group folded game whose foreground answers prose only records state through the object-rooted fallback round", async () => {
  await using room = await anthropicRpgRoom([prose("Mira squares her shoulders."), partyCall({ party: [PLAYER_WRITE] })], { mode: "folded", split: true });
  const turn = await playTurn(room);
  expect(turn.bodies).toHaveLength(2);
  // The foreground mounts the cache-stable single-group tools; the fallback round carries the live groups as a batch.
  expect(partyToolOf(turn.bodies[0])).toMatchObject({ type: "object", properties: { targetRef: {} } });
  expect(partyToolOf(turn.bodies[1])).toMatchObject({ type: "object", properties: { party: { type: "array" } } });
  const trace = (room.root.app.rpgTrace?.recent({ chatId: room.chatId }) ?? []).map(({ event }) => event);
  expect(trace).toContainEqual(expect.objectContaining({ phase: "flush", path: "tool-round", fallbackReason: "no-terminal-calls" }));
  expect(turn.failed).toBe(false);
  expect(turn.view).toContain(STEELED);
});

test("a one-group game in cheap mode keeps the flat update_party and records state (control)", async () => {
  await using room = await anthropicRpgRoom([prose("Mira squares her shoulders."), partyCall(PLAYER_WRITE)], { mode: "cheap", split: false });
  const turn = await playTurn(room);
  expect(turn.bodies).toHaveLength(2);
  expect(partyToolOf(turn.bodies[1])).toMatchObject({ type: "object", properties: { targetRef: {} } });
  expect(partyToolOf(turn.bodies[1])).not.toHaveProperty("properties.party");
  expect(turn.failed).toBe(false);
  expect(turn.view).toContain(STEELED);
});

const GRIT_SPENT = { targetRef: "player", trackerDeltas: [{ key: GRIT, delta: -7 }] };
// No `targetRef`: the entry the drop lens names, beside a good one.
const NAMELESS_ENTRY = { trackerDeltas: [{ key: GRIT, delta: -1 }] };

/** The structured retry's answers a round with a usable call must never ask for: one restates the good write in the
 *  patch list the route sends, the other is no list of changes at all. */
const RETRY_KINDS = ["restates", "fails"] as const;
const RETRY_ANSWERS = {
  restates: () =>
    anthropicSse(
      anthropicTextReply(
        MODEL,
        JSON.stringify({
          changes: [
            { plane: "update_party", call: 0, field: "targetRef", item: 0, value: "player" },
            { plane: "update_party", call: 0, field: "trackerDeltas.key", item: 0, value: GRIT },
            { plane: "update_party", call: 0, field: "trackerDeltas.delta", item: 0, value: "-7" },
          ],
        }),
      ),
    ),
  fails: () => anthropicSse(anthropicTextReply(MODEL, "The party presses on.")),
} as const satisfies Record<(typeof RETRY_KINDS)[number], Reply>;

/** One cheap two-group turn whose round answers `update_party` with `batch`: the user's grit afterwards, the structured
 *  requests the turn sent, and the verdicts the round recorded per entry. */
async function gritTurn(
  batch: readonly unknown[],
  retry: Reply,
): Promise<{ readonly grit: unknown; readonly retries: number; readonly verdicts: readonly string[] }> {
  await using room = await anthropicRpgRoom([prose("A spear grazes your ribs."), partyCall({ party: batch })], {
    mode: "cheap",
    split: true,
    tracker: "grit",
    retry,
  });
  const turn = await playTurn(room);
  const view = await room.root.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: room.owner, chatId: room.chatId });
  const user = view.actors.find((actor) => actor.actorRef.kind === "user");
  const toolEvents = (room.root.app.rpgTrace?.recent({ chatId: room.chatId }) ?? []).map(({ event }) => event).filter((event) => event.phase === "tool");
  return {
    grit: user?.volatile?.trackerValues[GRIT]?.value ?? null,
    retries: turn.bodies.filter((body) => body["output_config"]?.format !== undefined).length,
    verdicts: toolEvents.flatMap((event) => ("calls" in event ? event.calls.map((call) => call.verdict) : [])),
  };
}

test.each(RETRY_KINDS)(
  "a batch with one bad entry applies the good entry once, drops the bad one by name, and sends no structured retry (retry that %s)",
  async (answer) => {
    const control = await gritTurn([GRIT_SPENT], RETRY_ANSWERS[answer]);
    const partial = await gritTurn([GRIT_SPENT, NAMELESS_ENTRY], RETRY_ANSWERS[answer]);
    expect(control).toMatchObject({ retries: 0, verdicts: ["applied"] });
    expect(control.grit).not.toBeNull();
    expect(partial).toEqual({ grit: control.grit, retries: 0, verdicts: ["applied", "dropped"] });
  },
);

test("a delta on an unread meter starts at its ceiling and is not clamped: 100 plus 7 reads 107 with no per-carrier max", async () => {
  const restore = { targetRef: "player", trackerDeltas: [{ key: GRIT, delta: 7 }] };
  await using room = await anthropicRpgRoom([prose("You catch your breath."), partyCall(restore)], { mode: "cheap", split: false, tracker: "grit" });
  const turn = await playTurn(room);
  expect(turn.failed).toBe(false);
  const view = await room.root.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: room.owner, chatId: room.chatId });
  expect(view.trackerDefs).toEqual([expect.objectContaining({ key: GRIT, max: 100 })]);
  const user = view.actors.find((actor) => actor.actorRef.kind === "user");
  // The reading passed the def's ceiling, and the carrier's own ceiling override stayed unset: no raised max.
  expect(user?.volatile?.trackerValues[GRIT]).toEqual({ value: 107, max: null, items: null });
});
