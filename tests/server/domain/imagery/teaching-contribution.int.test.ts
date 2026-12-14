// @subject packages/server/src/domain/imagery/teaching-contribution.ts
// @subject packages/server/src/domain/imagery/tool/index.ts
// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/server/src/domain/chat/engine/recover-narrative.ts
// The room's model-pictures toggle decides whether a chat turn offers the model the `generate_image` tool. Off, no
// turn offers it. On, the host's turn can make a portrait, and the reply carries it into the room: a member renders
// it through the room asset gate and a stranger is refused. On a turn a member started, the tool asks the room's seat
// check as that member, so with the host's member-pictures switch off a portrait refuses with its reason and makes
// nothing, while a scene, a background and a free picture in the same turn still reach the room. A game turn that
// recovers from a prose-less answer keeps the picture its first pass made. Every turn runs through the tRPC door on
// the composed root; only the provider is scripted.
import type { MessageView, ToolCallRecord } from "@orb/contracts/chat";
import { CHAT_NOT_HOST_OP_CODE, MEMBER_CHARACTER_PICTURES_OFF_OP_CODE } from "@orb/contracts/chat";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import type { GenerateImageToolResult } from "@orb/contracts/imagery";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { assetIdsInContent } from "@orb/kit/content";
import type { AssetId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, createCorpusProviderExecution, createServerHarness, makeAssetBytes } from "@orb/testkit/node/composed";
import { z } from "zod";
import { IMAGERY_GENERATE_IMAGE_TOOL_NAME } from "#server/domain/imagery/substrate/index.ts";
import type { RPG_TOOL_ROUND_TOOL_NAMES } from "#server/domain/rpg/substrate/extraction.ts";
import { HOST_MODEL, IMAGE_MODEL, policyRoom } from "./verbs/imagery-policy-room.fixtures.ts";

const IMAGE_GENERATIONS_SUFFIX = "/images/generations";
const SCENE_KEYWORDS = "traveller, blue coat, loom";
const CLOSING_LINE = "The traveller turns back to the loom.";
// A turn request carries a tool list; the extraction and every other side call carry none.
const OFFERS_TOOLS = '"tools":[';
const CARRIES_TOOL_RESULT = '"role":"tool"';
const SCENE_TOOL = "update_scene" satisfies (typeof RPG_TOOL_ROUND_TOOL_NAMES)[number];
const RECOVERED_LOCATION = "The loom room";

interface ScriptedTurn {
  readonly execute: typeof fetch;
  readonly images: Uint8Array[];
  readonly bodies: string[];
  readonly posts: (suffix: string) => number;
  /** The image tool calls, by their arguments, the model emits on the next turn request that offers tools. */
  readonly queueCalls: (calls: readonly object[]) => void;
}

/** The provider edge, answering by what each request is: a turn request that offers tools gets the queued image tool
 *  calls once, a turn request carrying their results gets the closing line, and every other call gets scene
 *  keywords. */
function scriptedTurns(): ScriptedTurn {
  const images: Uint8Array[] = [];
  const bodies: string[] = [];
  const paths: string[] = [];
  let queued: readonly object[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [HOST_MODEL, IMAGE_MODEL],
    embedding: [1, 0, 0],
    chatText: SCENE_KEYWORDS,
    structuredReplies: new Map(),
    images,
    usage: { promptTokens: 40, completionTokens: 15 },
    completion: (body) => {
      if (body.includes(CARRIES_TOOL_RESULT)) {
        return { text: CLOSING_LINE, toolCalls: [] };
      }
      if (!body.includes(OFFERS_TOOLS) || queued.length === 0) {
        return;
      }
      const calls = queued.map((args) => ({ name: IMAGERY_GENERATE_IMAGE_TOOL_NAME, argumentsJson: JSON.stringify(args) }));
      queued = [];
      return { text: "", toolCalls: calls };
    },
  });
  return {
    images,
    bodies,
    posts: (suffix): number => paths.filter((path) => path.endsWith(suffix)).length,
    queueCalls: (calls): void => {
      queued = calls;
    },
    execute: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        paths.push(new URL(request.url).pathname);
        bodies.push(await request.clone().text());
      }
      return await provider.execute(request);
    },
  };
}

/** The provider edge for a folded game turn that discharges into tool calls: the turn's first request calls the image
 *  tool, the request carrying its result answers with the scene tool and no prose, and the recovery pass, which no
 *  longer offers the scene tool, writes the narrative. */
function recoveringTurn(): Pick<ScriptedTurn, "execute" | "images" | "posts"> {
  const images: Uint8Array[] = [];
  const paths: string[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [HOST_MODEL, IMAGE_MODEL],
    embedding: [1, 0, 0],
    chatText: SCENE_KEYWORDS,
    structuredReplies: new Map(),
    images,
    usage: { promptTokens: 40, completionTokens: 15 },
    completion: (body) => {
      if (body.includes(CARRIES_TOOL_RESULT)) {
        return { text: "", toolCalls: [{ name: SCENE_TOOL, argumentsJson: JSON.stringify({ location: RECOVERED_LOCATION }) }] };
      }
      if (!offeredImageTool(body)) {
        return;
      }
      return body.includes(`"${SCENE_TOOL}"`)
        ? { text: "", toolCalls: [{ name: IMAGERY_GENERATE_IMAGE_TOOL_NAME, argumentsJson: JSON.stringify({ mode: "free", prompt: "the loom at dusk" }) }] }
        : { text: CLOSING_LINE, toolCalls: [] };
    },
  });
  return {
    images,
    posts: (suffix): number => paths.filter((path) => path.endsWith(suffix)).length,
    execute: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        paths.push(new URL(request.url).pathname);
      }
      return await provider.execute(request);
    },
  };
}

/** The room over the scripted provider, with the host's chat bound to a model that takes tools. */
async function toolRoom(root: ServerTestHarness): ReturnType<typeof policyRoom> {
  const room = await policyRoom(root);
  const tools = await root.services.connection.create({
    principal: room.host,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: HOST_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: true, silencesProse: false } },
      server: { detectServer: false },
    },
  });
  await root.services.connection.setBinding({ principal: room.host, task: "chat", connectionId: tools.id });
  return room;
}

function imageCalls(messages: readonly MessageView[]): readonly ToolCallRecord[] {
  return messages.flatMap((view) => view.toolCalls).filter(({ name }) => name === IMAGERY_GENERATE_IMAGE_TOOL_NAME);
}

// The pictures the tool's model-facing result names; extra result keys are dropped.
const toolPicturesSchema = z.object({ assetIds: z.array(typeIdSchema(ID_PREFIX.asset)) }).strip() satisfies z.ZodType<
  Pick<GenerateImageToolResult, "assetIds">
>;

function picturesOf(record: ToolCallRecord | undefined): readonly AssetId[] {
  return toolPicturesSchema.parse(JSON.parse(record?.result ?? "null")).assetIds;
}

function replyOf(messages: readonly MessageView[]): MessageView {
  const reply = messages.find(({ role }) => role === "assistant");
  if (reply === undefined) {
    throw new Error("the turn committed no reply");
  }
  return reply;
}

function offeredImageTool(body: string): boolean {
  return body.includes(OFFERS_TOOLS) && body.includes(`"${IMAGERY_GENERATE_IMAGE_TOOL_NAME}"`);
}

test("a turn offers the image tool only while the host's model-pictures toggle is on, and then the host's turn makes a portrait", async () => {
  const wire = scriptedTurns();
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await toolRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  expect((await hostCaller.chat.getChat({ chatId: room.chat.id })).modelPictures).toBe(false);

  const quiet = await hostCaller.chat.send({ chatId: room.chat.id, content: "Show me the traveller.", timeZone: UTC_TIME_ZONE });
  expect(quiet.aborted).toBe(false);
  expect(wire.bodies.length).toBeGreaterThan(0);
  expect(nonEmpty(wire.bodies).filter(offeredImageTool)).toEqual([]);

  expect(await hostCaller.chat.setModelPictures({ chatId: room.chat.id, enabled: true })).toBe(true);
  expect((await hostCaller.chat.getChat({ chatId: room.chat.id })).modelPictures).toBe(true);
  wire.queueCalls([{ mode: "character" }]);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const drawn = await hostCaller.chat.send({ chatId: room.chat.id, content: "Show me the traveller again.", timeZone: UTC_TIME_ZONE });
  expect(drawn.aborted).toBe(false);
  expect(wire.bodies.filter(offeredImageTool).length).toBeGreaterThan(0);
  const [portrait] = imageCalls(drawn.messages);
  expect(portrait).toMatchObject({ isError: false });
  const assetIds = picturesOf(portrait);
  expect(assetIds).toHaveLength(1);
  expect(wire.posts(IMAGE_GENERATIONS_SUFFIX)).toBe(1);
  const hostsPictures = await root.services.assets.listOwned({ principal: room.host, kinds: ["generated"], limit: 10 });
  expect(hostsPictures.map(({ assetId }) => assetId)).toEqual(assetIds);

  // The reply carries the picture into the room: a member renders it, a stranger to the room gets nothing.
  expect(assetIdsInContent(replyOf(drawn.messages).content)).toEqual(assetIds);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  expect((await memberCaller.assets.resolveChatBlobRefs({ chatId: room.chat.id, assetIds: [...assetIds] })).map(({ assetId }) => assetId)).toEqual(assetIds);
  const stranger = await root.internalCallerFor((await root.actor()).id);
  expect(await stranger.assets.resolveChatBlobRefs({ chatId: room.chat.id, assetIds: [...assetIds] })).toEqual([]);
});

test("on a turn a member started, with the host's member-pictures switch off, the model's portrait refuses with its reason and its scene, background and free pictures run", async () => {
  const wire = scriptedTurns();
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await toolRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  expect(await hostCaller.chat.setModelPictures({ chatId: room.chat.id, enabled: true })).toBe(true);
  expect(await hostCaller.chat.setMemberCharacterPictures({ chatId: room.chat.id, enabled: false })).toBe(false);

  wire.queueCalls([{ mode: "character" }, { mode: "scenario" }, { mode: "background" }, { mode: "free", prompt: "the loom at dusk" }]);
  for (let picture = 0; picture < 3; picture += 1) {
    wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  }
  // A room of two humans waits for everyone before it replies, so the member asks for the reply themselves.
  await memberCaller.chat.send({ chatId: room.chat.id, content: "Paint the traveller for me.", timeZone: UTC_TIME_ZONE });
  const turn = await memberCaller.chat.generate({ chatId: room.chat.id, timeZone: UTC_TIME_ZONE });
  expect(turn.aborted).toBe(false);
  const [portrait, ...others] = imageCalls(turn.messages);
  expect(portrait).toMatchObject({ isError: true, result: expect.stringContaining(MEMBER_CHARACTER_PICTURES_OFF_OP_CODE) });
  expect(others.map(({ isError }) => isError)).toEqual([false, false, false]);
  expect(wire.posts(IMAGE_GENERATIONS_SUFFIX)).toBe(3);

  // The refused portrait made nothing, so the reply carries exactly the three pictures that ran, and the member who
  // asked renders each of them.
  const made = others.flatMap(picturesOf);
  expect(made).toHaveLength(3);
  expect(assetIdsInContent(replyOf(turn.messages).content)).toEqual(made);
  expect((await memberCaller.assets.resolveChatBlobRefs({ chatId: room.chat.id, assetIds: made })).map(({ assetId }) => assetId).toSorted()).toEqual(
    made.toSorted(),
  );
});

test("a member's composer fill is not offered the image tool, which the room's replies are offered, and the member cannot turn the toggle", async () => {
  const wire = scriptedTurns();
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await toolRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  await expect(memberCaller.chat.setModelPictures({ chatId: room.chat.id, enabled: true })).rejects.toMatchObject({ cause: { code: CHAT_NOT_HOST_OP_CODE } });
  expect((await hostCaller.chat.getChat({ chatId: room.chat.id })).modelPictures).toBe(false);
  expect(await hostCaller.chat.setModelPictures({ chatId: room.chat.id, enabled: true })).toBe(true);

  // The positive control: a reply in the same room is offered the tool.
  await hostCaller.chat.send({ chatId: room.chat.id, content: "Describe the loom.", timeZone: UTC_TIME_ZONE });
  expect(wire.bodies.filter(offeredImageTool).length).toBeGreaterThan(0);
  const before = wire.bodies.length;

  const fill: string[] = [];
  for await (const delta of await memberCaller.chat.impersonateStream({ chatId: room.chat.id, timeZone: UTC_TIME_ZONE })) {
    fill.push(JSON.stringify(delta));
  }
  expect(fill.length).toBeGreaterThan(0);
  const fillBodies = wire.bodies.slice(before);
  expect(fillBodies.length).toBeGreaterThan(0);
  expect(nonEmpty(fillBodies).filter(offeredImageTool)).toEqual([]);
});

test("the toggle is the funder's consent, so a host handoff and a fork each start it off for the new funder", async () => {
  const wire = scriptedTurns();
  // A handoff is a multi-human door, so this deployment authenticates by forwarded header.
  await using root = await createServerHarness({
    startJobs: false,
    providerFetch: wire.execute,
    secretBoxKey: Buffer.alloc(32, 3),
    env: { [AUTH_MODE_KEY]: "forward-header", [AUTH_FALLBACK_KEY]: "deny" },
  });
  const room = await toolRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  const memberCaller = await root.internalCallerFor(room.member.userId);
  expect(await hostCaller.chat.setModelPictures({ chatId: room.chat.id, enabled: true })).toBe(true);

  // A fork is funded by its forker; the source keeps the host's own consent.
  const fork = await hostCaller.chat.forkChat({ chatId: room.chat.id });
  expect((await hostCaller.chat.getChat({ chatId: fork.chat.id })).modelPictures).toBe(false);
  expect((await hostCaller.chat.getChat({ chatId: room.chat.id })).modelPictures).toBe(true);

  await hostCaller.invites.nominateHostHandoff({ chatId: room.chat.id, userId: room.member.userId });
  await memberCaller.invites.acceptHostHandoff({ chatId: room.chat.id });
  const handedOver = await memberCaller.chat.getChat({ chatId: room.chat.id });
  expect(handedOver.viewerIsHost).toBe(true);
  expect(handedOver.modelPictures).toBe(false);
});

test("a game turn that makes a picture and then answers with tool calls and no prose recovers, and the recovered reply carries the picture", async () => {
  const wire = recoveringTurn();
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await toolRoom(root);
  const hostCaller = await root.internalCallerFor(room.host.userId);
  expect(await hostCaller.chat.setModelPictures({ chatId: room.chat.id, enabled: true })).toBe(true);
  await root.services.rpg.createGame({ principal: room.host, chatId: room.chat.id, mode: "lite" });
  await root.services.rpg.updateConfig({ principal: room.host, chatId: room.chat.id, extractionMode: "folded" });
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));

  const turn = await hostCaller.chat.send({ chatId: room.chat.id, content: "Paint the loom room.", timeZone: UTC_TIME_ZONE });
  expect(turn.aborted).toBe(false);
  expect(wire.posts(IMAGE_GENERATIONS_SUFFIX)).toBe(1);
  // The recovery ran: the narrative is the recovery pass's, and the scene write is the first pass's.
  const reply = replyOf(turn.messages);
  expect(reply.content).toContain(CLOSING_LINE);
  expect(await root.services.rpg.getTrackerView({ signal: new AbortController().signal, principal: room.host, chatId: room.chat.id })).toMatchObject({
    ambient: { location: RECOVERED_LOCATION },
  });
  // The recovered reply carries the first pass's picture, though its tool record went with that pass.
  const made = (await root.services.assets.listOwned({ principal: room.host, kinds: ["generated"], limit: 10 })).map(({ assetId }) => assetId);
  expect(made).toHaveLength(1);
  expect(assetIdsInContent(reply.content)).toEqual(made);
});
