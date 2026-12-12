// A game whose actors carry different trackers records state on the Messages wire: the dedicated round's
// `update_party` goes out with an object root (a batch of per-group entries), so the vendor takes it in cheap mode and
// on the folded fallback, and the batch call lands each entry. The scripted edge answers the vendor's documented 400
// for a tool root that is not one object; a game whose trackers apply to everyone is the control.
// @subject packages/server/src/domain/rpg/tools/rounds/tool-round.ts
// @subject packages/contracts/src/rpg/extraction-prompt.ts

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

/** One wire tool as the Messages body carries it. */
const wireToolSchema = z.looseObject({ name: z.string(), ["input_schema"]: z.record(z.string(), z.unknown()) });
const messagesBodySchema = z.looseObject({ tools: z.array(wireToolSchema).optional() });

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

/** A lite game on the shipped `anthropic` row with one set tracker, `resolve`: on the user's own actor only (two write
 *  groups: the user, and the roster that carries nothing) or on everyone (one group). */
async function anthropicRpgRoom(replies: readonly Reply[], options: { readonly mode: "cheap" | "folded"; readonly split: boolean }): Promise<AnthropicRpgRoom> {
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
  const resolve = rpgTrackerDefSchema.parse({ key: "resolve", label: "Resolve", shape: "text", write: "set", subject: "actor", appliesTo });
  await room.root.services.rpg.createGame({ principal: room.owner, chatId: room.chatId, mode: "lite" });
  await room.root.services.rpg.updateConfig({
    principal: room.owner,
    chatId: room.chatId,
    extractionMode: options.mode,
    patch: { stateCaptureVehicle: "tools", trackers: [resolve] },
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
    view: JSON.stringify(await room.root.services.rpg.getTrackerView(params)),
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
