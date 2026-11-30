// @subject packages/server/src/domain/plugin/activation/activate.ts
// @subject packages/server/src/infra/plugin-host/port.ts
// A call its caller gave up on is no strike while the guest is parked on a host call, or while the call still waited
// behind another one: the cancel already capped its cost, and a slow host read is not the plugin's fault. A call parked
// on no host call is stuck in its own code and strikes, so repeated ones disable the plugin. A hang no caller cancels
// still meets its settlement wall and strikes, and so does a cancelled call the host ended first at its CPU window,
// because a Worker inside guest bytecode reads no cancel (D347). The strike count is read from the plugin's row, which no door shows; a guest
// throw after each case is the one strike it must hold, and the writes land in call order, so it proves the case done.
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { PluginId } from "@orb/kit/ids";
import { PLUGIN_CRASH_DISABLE_THRESHOLD } from "@orb/server/domain/plugin";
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
  seedInstalledPlugin,
  seedPluginGrant,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { capturePluginRows } from "@orb/testkit/node/rows";
import { createPluginProcessEdge, hasOperation, NATIVE_TIMEOUT_MS, PLUGIN_PROCESS_OPERATIONS } from "../process-runtime.fixtures.ts";

const HOLD = "hold";
const HANG = "hang";
const BOOM = "boom";
const BOOM_MESSAGE = "the guest threw";
// The host's wall end reaches the caller as a failed action carrying the wall's own reason.
const WALL_ENDED = /did not settle within its \d+ms wall/;
const REPLY = "The turn went on without the transform.";
const BOOM_COMMAND = `h.ui.registerCommand({ name: ${JSON.stringify(BOOM)}, describe: "Throw", onRun: () => { throw new Error(${JSON.stringify(BOOM_MESSAGE)}); } });`;

interface GuestPlugin {
  readonly manifest: PluginManifest;
  readonly source: string;
}

// The transform waits on one host read, which the case holds past its deadline.
const SLOW: GuestPlugin = {
  manifest: pluginManifestSchema.parse({
    id: "slow-transform",
    name: "Slow transform",
    version: "1.0.0",
    description: "A prompt transform that waits on one host read.",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities: ["chat.transform", "storage.kv", "ui.surface"],
  }),
  source: `const h = orb.host(1);
h.transforms.register({ name: "slow", point: "assembled_dynamic", apply: async (args) => { await h.storage.get("gate"); return args.draft; } });
h.ui.registerCommand({ name: ${JSON.stringify(HOLD)}, describe: "Await one host read", onRun: async () => { await h.storage.get("gate"); } });
h.ui.registerCommand({ name: ${JSON.stringify(HANG)}, describe: "Never answer", onRun: () => new Promise(() => {}) });
${BOOM_COMMAND}`,
};

// The transform spins in guest bytecode, where its Worker reads no cancel, so only its CPU window ends it.
const SPIN: GuestPlugin = {
  manifest: pluginManifestSchema.parse({
    id: "spin-transform",
    name: "Spin transform",
    version: "1.0.0",
    description: "A prompt transform that never stops running.",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities: ["chat.transform", "ui.surface"],
  }),
  source: `const h = orb.host(1);
h.transforms.register({ name: "spin", point: "assembled_dynamic", apply: () => { for (;;) {} } });
${BOOM_COMMAND}`,
};
// The transform parks on a promise nothing will ever settle, with no host call open, so only its caller's cancel ends it.
const PARK: GuestPlugin = {
  manifest: pluginManifestSchema.parse({
    id: "park-transform",
    name: "Park transform",
    version: "1.0.0",
    description: "A prompt transform that parks on its own promise.",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities: ["chat.transform", "ui.surface"],
  }),
  source: `const h = orb.host(1);
h.transforms.register({ name: "park", point: "assembled_dynamic", apply: () => new Promise(() => {}) });
${BOOM_COMMAND}`,
};
// One small step of the harness scheduler per poll, so the transform's deadline passes while the read is still held.
const TICK_MS = 50;
const POLL = { timeout: 20_000, interval: 25 } as const;

function completion(text: string): Response {
  const frames = [`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`, terminalSseLine(), "data: [DONE]"];
  return new Response(`${frames.join("\n\n")}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

interface Room {
  readonly h: ChatRoot;
  readonly edge: ReturnType<typeof createPluginProcessEdge>;
  readonly pluginId: PluginId;
  readonly generations: string[];
}

async function withRoom(plugin: GuestPlugin, body: (room: Room) => Promise<void>): Promise<void> {
  const edge = createPluginProcessEdge();
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: REPLY,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const generations: string[] = [];
  await using h = await createChatRoot({
    server: { pluginSpawn: edge.spawn },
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
  const installed = await seedInstalledPlugin(h.root, {
    caller: h.owner,
    bundle: makePluginBundle(plugin.manifest, plugin.source, h.root.clock.now()),
    grant: [],
  });
  await seedPluginGrant(h.root, {
    caller: h.owner,
    pluginId: installed.outcome.id,
    grant: plugin.manifest.capabilities,
    acknowledgedNetHosts: [],
    enable: true,
  });
  await body({ h, edge, pluginId: installed.outcome.id, generations });
}

function command(room: Room, name: string): Promise<unknown> {
  return room.h.root.services.plugin.invokeUiCommand({
    // A person's own click, which nothing cancels: only the host's own bounds end it.
    signal: new AbortController().signal,
    caller: room.h.owner,
    pluginId: room.pluginId,
    name,
    args: "",
    chatId: null,
  });
}

async function statusOf(room: Room): Promise<string> {
  return (await capturePluginRows(room.h.root.db, room.h.root.ownerId, room.pluginId)).plugin.status;
}

async function crashesOf(room: Room): Promise<number> {
  return (await capturePluginRows(room.h.root.db, room.h.root.ownerId, room.pluginId)).plugin.consecutiveCrashes;
}

// Run one turn, ticking the harness scheduler until the turn has passed the transform's deadline and generated.
// `generated` is how many generations the room has made once this turn has.
async function turnPastTheDeadline(room: Room, generated = 1): Promise<void> {
  const character = room.h.characters[0];
  if (character === undefined) {
    throw new Error("the composed room seated no character");
  }
  const turn = room.h.root.services.chat.forceCharacterTurn({ principal: room.h.owner, chatId: room.h.chatId, characterId: character.id });
  await expect
    .poll(() => {
      room.h.root.timers.advance(TICK_MS);
      return room.generations.length;
    }, POLL)
    .toBe(generated);
  expect(await turn).toMatchObject({ aborted: false });
}

// The one strike a guest throw holds, after everything the case started has been counted.
async function strikesThroughOwnThrow(room: Room): Promise<number> {
  await expect(command(room, BOOM)).rejects.toThrow(BOOM_MESSAGE);
  return await crashesOf(room);
}

test("a transform its deadline gave up on mid-read is ended by the host and takes no strike", { tags: ["slow"], timeout: NATIVE_TIMEOUT_MS }, async () => {
  await withRoom(SLOW, async (room) => {
    using held = room.edge.holdNext((value) => hasOperation(value, PLUGIN_PROCESS_OPERATIONS.read));
    const turning = turnPastTheDeadline(room);
    await held.reached;
    await turning;
    // The read answers after the deadline, as a slow but healthy transform's would.
    held.release();
    expect(await strikesThroughOwnThrow(room)).toBe(1);
  });
});

test("a transform cancelled while it waits behind its plugin's other call never runs and takes no strike", {
  tags: ["slow"],
  timeout: NATIVE_TIMEOUT_MS,
}, async () => {
  await withRoom(SLOW, async (room) => {
    using held = room.edge.holdNext((value) => hasOperation(value, PLUGIN_PROCESS_OPERATIONS.read));
    const holding = command(room, HOLD);
    await held.reached;
    // The transform queues behind the held command in the plugin's one runtime, and its deadline passes there.
    await turnPastTheDeadline(room);
    held.release();
    await holding;
    expect(await strikesThroughOwnThrow(room)).toBe(1);
  });
});

test("a command that hangs with no caller to cancel it meets its settlement wall and strikes", { tags: ["slow"], timeout: NATIVE_TIMEOUT_MS }, async () => {
  await withRoom(SLOW, async (room) => {
    await expect(command(room, HANG)).rejects.toThrow(WALL_ENDED);
    expect(await crashesOf(room)).toBe(1);
  });
});

test("a transform its deadline gave up on that spins until its CPU window ends it still strikes", { tags: ["slow"], timeout: NATIVE_TIMEOUT_MS }, async () => {
  await withRoom(SPIN, async (room) => {
    await turnPastTheDeadline(room);
    // The throw queues behind the spin in the plugin's one runtime, so the spin's end is counted first.
    expect(await strikesThroughOwnThrow(room)).toBe(2);
  });
});

test("a transform parked on no host call that its deadline gave up on strikes, and repeated ones disable the plugin", {
  tags: ["slow"],
  timeout: NATIVE_TIMEOUT_MS,
}, async () => {
  await withRoom(PARK, async (room) => {
    for (let turn = 1; turn <= PLUGIN_CRASH_DISABLE_THRESHOLD; turn += 1) {
      await turnPastTheDeadline(room, turn);
      // The strike lands when the Worker answers the cancel, after the turn has moved on.
      await expect.poll(() => crashesOf(room), POLL).toBe(turn);
      expect(await statusOf(room)).toBe(turn < PLUGIN_CRASH_DISABLE_THRESHOLD ? "enabled" : "errored");
    }
  });
});
