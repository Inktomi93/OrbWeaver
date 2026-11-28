// A plugin prompt transform that answers `{ abort }` ends the turn it rewrites before any provider call, at both transform
// points, and the refusal names the transform and its reason; a sibling transform that rewrites still sends. A draft
// whose text is itself an abort-shaped JSON document stays a draft. A plugin installed by a member who does not host the
// room never runs there, so it cannot end the host's turn; the same plugin installed by the host does.
// @subject packages/server/src/domain/plugin/substrate/registrar.ts
// @subject packages/server/src/infra/plugin-host/sandbox.ts
// @subject packages/server/src/domain/chat/substrate/prompt-transforms.ts

import { spawn } from "node:child_process";
import { PROMPT_TRANSFORM_ABORTED_OP_CODE } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { PluginId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  makePluginBundle,
  readRoomCanon,
  seedChatInvite,
  seedInstalledPlugin,
  seedPluginGrant,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";

const MANIFEST = pluginManifestSchema.parse({
  id: "gatekeeper",
  name: "Gatekeeper",
  version: "1.0.0",
  description: "Ends a turn on a word, and tags every draft that passes.",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  capabilities: ["chat.transform", "storage.kv"],
});
const HALT_WORD = "halt";
const HALT_REASON = "the gate is shut";
const TAG = " [tagged]";
// A draft that reads as an abort document: the host reads the guest's value, never its text.
const LOOKALIKE = JSON.stringify({ abort: "not a refusal" });
// The assembled-prompt transform passes this many turns, then seals the room: the first turn is its own positive control.
const PASSES = 1;
const SEAL_REASON = "the room is sealed";
const SAW_LOG = "halt ran";
// `halt` registers before `tag`, so it runs first and an abort stops the fold before `tag` sees the draft.
const SOURCE = `const h = orb.host(1);
h.transforms.register({ name: "halt", point: "user_input", apply: async ({ draft }) => {
  h.log.info(${JSON.stringify(SAW_LOG)});
  return draft.includes(${JSON.stringify(HALT_WORD)}) ? { abort: ${JSON.stringify(HALT_REASON)} } : draft;
} });
h.transforms.register({ name: "tag", point: "user_input", apply: async ({ draft }) => draft + ${JSON.stringify(TAG)} });
h.transforms.register({ name: "seal", point: "assembled_dynamic", apply: async ({ draft }) => {
  const seen = Number((await h.storage.get("seen")) ?? "0") + 1;
  await h.storage.set("seen", String(seen));
  return seen > ${PASSES} ? { abort: ${JSON.stringify(SEAL_REASON)} } : draft;
} });`;
const REPLY = "Understood.";

function completion(text: string): Response {
  const frames = [`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`, terminalSseLine(), "data: [DONE]"];
  return new Response(`${frames.join("\n\n")}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

interface Room extends AsyncDisposable {
  readonly h: ChatRoot;
  /** The request bodies of every provider generation the room made. */
  readonly generations: readonly string[];
}

async function gatedRoom(): Promise<Room> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: REPLY,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const generations: string[] = [];
  const h = await createChatRoot({
    server: { pluginSpawn: spawn },
    memoryEnabled: false,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
        return await corpus.execute(request);
      }
      generations.push(await request.text());
      return completion(REPLY);
    },
  });
  return { h, generations, [Symbol.asyncDispose]: () => h[Symbol.asyncDispose]() };
}

/** Install and enable the gatekeeper for `caller`, through their own consent verbs. */
async function installGatekeeper(h: ChatRoot, caller: Principal): Promise<PluginId> {
  const installed = await seedInstalledPlugin(h.root, { caller, bundle: makePluginBundle(MANIFEST, SOURCE, h.root.clock.now()), grant: [] });
  await seedPluginGrant(h.root, { caller, pluginId: installed.outcome.id, grant: MANIFEST.capabilities, acknowledgedNetHosts: [], enable: true });
  return installed.outcome.id;
}

function send(h: ChatRoot, principal: Principal, content: string): ReturnType<ChatRoot["root"]["services"]["chat"]["send"]> {
  return h.root.services.chat.send({ principal, chatId: h.chatId, content, timeZone: UTC_TIME_ZONE });
}

async function userLines(h: ChatRoot): Promise<readonly string[]> {
  return (await readRoomCanon(h.root, h.owner, h.chatId)).filter((message) => message.role === "user").map((message) => message.content);
}

test("a plugin transform's abort ends the send before any provider call, and a sibling that rewrites still sends", { tags: ["slow"] }, async () => {
  await using room = await gatedRoom();
  const { h, generations } = room;
  await installGatekeeper(h, h.owner);

  await expect(send(h, h.owner, `${HALT_WORD} everything`)).rejects.toMatchObject({
    code: PROMPT_TRANSFORM_ABORTED_OP_CODE,
    message: expect.stringContaining(HALT_REASON),
  });
  await h.root.settleBackground();
  expect(generations).toEqual([]);
  expect(await userLines(h)).toEqual([]);

  // The refusal names the plugin and the transform that raised it.
  const refusal = await send(h, h.owner, `${HALT_WORD} again`).then(
    () => "",
    (error: unknown) => (error instanceof Error ? error.message : ""),
  );
  expect(refusal).toContain(MANIFEST.id);
  expect(refusal).toContain(":halt:");

  // The control: a draft the abort does not claim is rewritten by the sibling transform and sent.
  await send(h, h.owner, "hello");
  await h.root.settleBackground();
  expect(generations).toHaveLength(1);
  expect(generations[0]).toContain(`hello${TAG}`);
  expect(await userLines(h)).toEqual([`hello${TAG}`]);
});

test("a draft whose text reads as an abort document is a draft, not a refusal", { tags: ["slow"] }, async () => {
  await using room = await gatedRoom();
  const { h, generations } = room;
  await installGatekeeper(h, h.owner);

  await send(h, h.owner, LOOKALIKE);
  await h.root.settleBackground();
  expect(generations).toHaveLength(1);
  expect(await userLines(h)).toEqual([`${LOOKALIKE}${TAG}`]);
});

test("a plugin transform's abort at the assembled prompt ends the turn before any provider call", { tags: ["slow"] }, async () => {
  await using room = await gatedRoom();
  const { h, generations } = room;
  await installGatekeeper(h, h.owner);
  const character = h.characters[0];
  if (character === undefined) {
    throw new Error("the composed room seated no character");
  }
  const force = (): ReturnType<ChatRoot["root"]["services"]["chat"]["forceCharacterTurn"]> =>
    h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: character.id });

  // The control: the first turn passes the seal and generates.
  await force();
  expect(generations).toHaveLength(1);

  await expect(force()).rejects.toMatchObject({ code: PROMPT_TRANSFORM_ABORTED_OP_CODE, message: expect.stringContaining(SEAL_REASON) });
  expect(generations).toHaveLength(1);
});

test("a member's plugin never runs in a room they do not host, so it cannot end the host's turn", { tags: ["slow"] }, async () => {
  await using room = await gatedRoom();
  const { h, generations } = room;
  const { root, owner, chatId } = h;
  const member = await root.principalFor((await root.actor()).id);
  const invitation = await seedChatInvite(root, { principal: owner, chatId, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  const memberPlugin = await installGatekeeper(h, member);

  // The member's gate shuts on the word, and the host's send carries it: the turn is sent, rewritten by no one, and the
  // member's guest was never entered.
  await send(h, owner, `${HALT_WORD} everything`);
  await root.settleBackground();
  expect(generations).toHaveLength(1);
  expect(await userLines(h)).toEqual([`${HALT_WORD} everything`]);
  expect((await root.services.plugin.getLog({ caller: member, pluginId: memberPlugin, limit: 10 })).map((line) => line.message)).toEqual([]);

  // The control: the same plugin installed by the host ends the same send.
  const hostPlugin = await installGatekeeper(h, owner);
  await expect(send(h, owner, `${HALT_WORD} everything`)).rejects.toMatchObject({ code: PROMPT_TRANSFORM_ABORTED_OP_CODE });
  expect(generations).toHaveLength(1);
  expect((await root.services.plugin.getLog({ caller: owner, pluginId: hostPlugin, limit: 10 })).map((line) => line.message)).toEqual([SAW_LOG]);
});
