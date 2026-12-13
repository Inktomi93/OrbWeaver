// The app parses a broker's bridge arguments with their owning schemas, because a shape the membrane or a forged
// frame lets through would otherwise reach a domain write. A malformed variable op is the sharp case: the stored
// delta log degrades to empty on read, so one bad op would erase the room's earlier variables at the next write. A child
// write's depth is one such argument: a frame that rewrites it is refused like a malformed one, and because no guest
// can choose a depth, the app also writes one budgeted operator line naming the plugin and the operation.
// @subject packages/server/src/infra/plugin-host/bridge-rpc.ts
// @subject packages/server/src/infra/plugin-host/process-runtime.ts

import { QUICK_REPLY_LABEL_MAX, QUICK_REPLY_MAX_CHOICES, QUICK_REPLY_SEND_MAX } from "@orb/contracts/automation";
import { PluginSuggestedError } from "@orb/contracts/plugin";
import type { LogLevel } from "@orb/contracts/settings";
import type { JsonValue } from "@orb/kit/json";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot, GuestRun } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  guestRunner,
  installGuest,
  seedChatInvite,
} from "@orb/testkit/node/composed";
import { PLUGIN_SERVER_LOG_FAULT_LINES } from "#server/infra/plugin-host/budgets.ts";
import { bridgeRequest, createPluginProcessEdge, frameField, hasOperation, NATIVE_TIMEOUT_MS } from "./process-runtime.fixtures.ts";

const GUEST_OPS = {
  setVariable: "(h, room, a) => h.chat.applyVariableOps(room, [{ op: 'set', key: a.key, value: a.value }])",
  applyOps: "(h, room, a) => h.chat.applyVariableOps(room, a.ops)",
  variables: "(h, room) => h.chat.getVariables(room)",
  chips: "(h, room, a) => h.chat.surfaceQuickReply(room, a.choices)",
  picture: "(h, room, a) => h.imagery.generatePicture(room, a.args)",
  turn: "(h, room, a) => h.chat.requestTurn(room, a.hints)",
  ingest: "(h, room, a) => h.databank.ingest(a.doc)",
  // A V2 card's field names are its spec's snake_case, so the guest writes the card.
  card: "(h, room, a) => h.character.ingest({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: a.name, description: 'Knows the shoals.', personality: '', scenario: '', first_mes: '', mes_example: '' } })",
  asset: "(h, room, a) => h.character.ingestAsset(a.assetId)",
  fetched: "(h, room, a) => h.net.fetchAsset(a.url)",
  emit: "(h, room, a) => h.pubsub.emit(a.name, {})",
  // The value is built inside the guest so the realm, not the test's command args, holds the large string.
  repeatedValue: "(h, room, a) => h.chat.applyVariableOps(room, [{ op: 'set', key: a.key, value: 'x'.repeat(a.size) }])",
} as const;
type GuestOp = keyof typeof GUEST_OPS;

const REFUSED = { ok: false, name: TypeError.name };
const ASKED = { ok: false, name: new PluginSuggestedError("generatePicture").name };
const VALID_PICTURE = { mode: "free", prompt: "A lantern on the dock." };
const VALID_DOCUMENT = { name: "Harbor ledger", text: "The harbor ledger lists every ship." };
// A guest call from a command a person ran sits at the cascade root, so each child write it causes carries depth 1;
// a frame that claims the root instead would let the write's own events re-fire a rule at full budget.
const ROOT_DEPTH = 0;
// An emit carries its command's own depth, the root here, so a forged emit claims one deeper.
const DEEPER_DEPTH = 1;
const SLUG = { host: "parsed-host", member: "parsed-member" } as const;
// The forged-depth line is written at warn, which the root keeps only at that level or below.
const FORGERY_LOG_LEVEL = "warn" satisfies LogLevel;
// Forgeries past the plugin's fault share, every one of which must be refused without a line.
const FLOOD_PAST_SHARE = 4;
const ERR_FIELD = `"err":`;
// The manifest's one host, which the asset fetch's URL is not, so the unforged fetch is blocked before any request.
const DECLARED_HOST = "assets.example.org";
const UNDECLARED_ASSET_URL = "https://example.com/lantern.png";
const MEBIBYTE = 1_048_576;
// Past a third of the realm's memory limit, so the realm cannot serialize the argument for the host.
const UNSERIALIZABLE_VALUE_CHARS = 11 * MEBIBYTE;

interface Room {
  readonly h: ChatRoot;
  readonly edge: ReturnType<typeof createPluginProcessEdge>;
  readonly host: GuestRun;
  readonly member: GuestRun;
}

async function withRoom(body: (room: Room) => Promise<void>): Promise<void> {
  const edge = createPluginProcessEdge();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The room answers.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    providerFetch: provider.execute,
    memoryEnabled: false,
    server: { pluginSpawn: edge.spawn, logLevel: FORGERY_LOG_LEVEL },
  });
  const memberPrincipal = await h.root.principalFor((await h.root.actor()).id);
  const invitation = await seedChatInvite(h.root, { principal: h.owner, chatId: h.chatId, input: { invitedHandle: memberPrincipal.handle } });
  await h.root.services.chat.acceptInvite({ principal: memberPrincipal, inviteId: invitation.inviteId });
  const capabilities = [
    "chat.read",
    "chat.variables.write",
    "chat.quick_reply",
    "imagery.generate",
    "turn.trigger",
    "databank.ingest",
    "character.ingest",
    "net.fetch_asset",
    "plugin_events",
  ] as const;
  const hostPlugin = await installGuest(h.root, h.owner, { slug: SLUG.host, capabilities, netHosts: [DECLARED_HOST] }, GUEST_OPS);
  const memberPlugin = await installGuest(h.root, memberPrincipal, { slug: SLUG.member, capabilities, netHosts: [DECLARED_HOST] }, GUEST_OPS);
  await body({
    h,
    edge,
    host: guestRunner({ root: h.root, caller: h.owner, pluginId: hostPlugin, chatId: h.chatId }),
    member: guestRunner({ root: h.root, caller: memberPrincipal, pluginId: memberPlugin, chatId: h.chatId }),
  });
}

interface ForgedCall {
  readonly name: string;
  readonly guest: "host" | "member";
  readonly operation: string;
  readonly guestOp: GuestOp;
  readonly args: Readonly<Record<string, JsonValue>>;
  readonly position: number;
  readonly forged: JsonValue;
  readonly admitted: (outcome: Awaited<ReturnType<GuestRun>>) => void;
  /** The forged value is a depth only the membrane stamps, so the app also writes the forgery's server line. */
  readonly forgesDepth?: true;
}

const FORGED_CALLS: readonly ForgedCall[] = [
  {
    name: "a variable op with no string key",
    guest: "host",
    operation: "chat.applyVariableOps",
    guestOp: "applyOps",
    args: { ops: [{ op: "set", key: "mood", value: "wary" }] },
    position: 1,
    forged: [{ op: "inc", key: 7 }],
    admitted: (outcome) => expect(outcome).toEqual({ ok: true, value: { outcome: "applied" } }),
  },
  {
    name: "a precondition with a non-text belief",
    guest: "host",
    operation: "chat.applyVariableOps",
    guestOp: "applyOps",
    args: { ops: [{ op: "set", key: "mood", value: "wary" }] },
    position: 2,
    forged: [{ key: "mood", expected: 7 }],
    admitted: (outcome) => expect(outcome).toEqual({ ok: true, value: { outcome: "applied" } }),
  },
  {
    name: "a quick reply with a non-text label",
    guest: "host",
    operation: "surfaceQuickReply",
    guestOp: "chips",
    args: { choices: [{ label: "Wave", sendText: "I wave." }] },
    position: 1,
    forged: [{ label: 7, sendText: "I wave." }],
    admitted: (outcome) => expect(outcome).toEqual({ ok: true, value: null }),
  },
  {
    name: "a turn hint naming a speaker that is not a character id",
    guest: "host",
    operation: "chat.requestTurn",
    guestOp: "turn",
    args: { hints: {} },
    position: 2,
    forged: { speakerCharacterId: 7 },
    admitted: (outcome) => expect(outcome).toEqual({ ok: true, value: null }),
  },
  {
    name: "a turn request whose child depth claims the cascade root",
    guest: "host",
    operation: "chat.requestTurn",
    guestOp: "turn",
    args: { hints: {} },
    position: 1,
    forged: ROOT_DEPTH,
    admitted: (outcome) => expect(outcome).toEqual({ ok: true, value: null }),
    forgesDepth: true,
  },
  {
    name: "a databank document whose name is not text",
    guest: "host",
    operation: "databank.ingest",
    guestOp: "ingest",
    args: { doc: VALID_DOCUMENT },
    position: 0,
    forged: { name: 7, text: VALID_DOCUMENT.text },
    admitted: (outcome) => expect(outcome).toMatchObject({ ok: true }),
  },
  {
    name: "picture args outside the action schema",
    guest: "host",
    operation: "imagery.generatePicture",
    guestOp: "picture",
    args: { args: VALID_PICTURE },
    position: 2,
    forged: { mode: "not-a-mode" },
    admitted: (outcome) => expect(outcome).not.toEqual(REFUSED),
  },
  {
    name: "a picture whose child depth claims the cascade root",
    guest: "host",
    operation: "imagery.generatePicture",
    guestOp: "picture",
    args: { args: VALID_PICTURE },
    position: 1,
    forged: ROOT_DEPTH,
    admitted: (outcome) => expect(outcome).not.toEqual(REFUSED),
    forgesDepth: true,
  },
  {
    name: "a picture ask whose frozen child depth claims the cascade root",
    guest: "member",
    operation: "suggest",
    guestOp: "picture",
    args: { args: VALID_PICTURE },
    position: 1,
    forged: { kind: "generatePicture", automationDepth: ROOT_DEPTH, args: VALID_PICTURE },
    admitted: (outcome) => expect(outcome).toEqual(ASKED),
    forgesDepth: true,
  },
  {
    name: "a card ingest whose child depth claims the cascade root",
    guest: "host",
    operation: "character.ingest",
    guestOp: "card",
    args: { name: "Harbor pilot" },
    position: 1,
    forged: ROOT_DEPTH,
    admitted: (outcome) => expect(outcome).toMatchObject({ ok: true }),
    forgesDepth: true,
  },
  {
    // The installer owns no such asset, so the unforged call is the domain's own named refusal.
    name: "an asset ingest whose child depth claims the cascade root",
    guest: "host",
    operation: "character.ingestAsset",
    guestOp: "asset",
    args: { assetId: "no-such-asset" },
    position: 1,
    forged: ROOT_DEPTH,
    admitted: (outcome) => expect(outcome).not.toEqual(REFUSED),
    forgesDepth: true,
  },
  {
    // The URL's host is not the manifest's, so the unforged fetch is the egress block's own named refusal.
    name: "an asset fetch whose child depth claims the cascade root",
    guest: "host",
    operation: "net.fetchAsset",
    guestOp: "fetched",
    args: { url: UNDECLARED_ASSET_URL },
    position: 1,
    forged: ROOT_DEPTH,
    admitted: (outcome) => expect(outcome).not.toEqual(REFUSED),
    forgesDepth: true,
  },
  {
    name: "an emit whose automation depth is not its command's own",
    guest: "host",
    operation: "pubsub.emit",
    guestOp: "emit",
    args: { name: "omen" },
    position: 3,
    forged: DEEPER_DEPTH,
    admitted: (outcome) => expect(outcome).toMatchObject({ ok: true }),
    forgesDepth: true,
  },
  {
    name: "a picture ask outside the action schema",
    guest: "member",
    operation: "suggest",
    guestOp: "picture",
    args: { args: VALID_PICTURE },
    position: 1,
    forged: { kind: "generatePicture", args: { mode: "not-a-mode" } },
    admitted: (outcome) => expect(outcome).toEqual(ASKED),
  },
  {
    name: "an ask of an unknown kind",
    guest: "member",
    operation: "suggest",
    guestOp: "picture",
    args: { args: VALID_PICTURE },
    position: 1,
    forged: { kind: "not-an-act" },
    admitted: (outcome) => expect(outcome).toEqual(ASKED),
  },
];

test.for(FORGED_CALLS)("the app refuses a broker frame carrying $name", { tags: ["slow"], timeout: NATIVE_TIMEOUT_MS }, async (call) => {
  await withRoom(async (room) => {
    const run = room[call.guest];
    // The unforged call proves the same guest and frame reach the boundary and pass it.
    call.admitted(await run(call.guestOp, call.args));

    expect(await forge(room, call)).toEqual(REFUSED);
    // Only a depth, which no guest chooses, is worth an operator's line. It names the plugin and the operation, never a
    // value the frame carried.
    await expect.poll(() => forgeryLines(room.h, SLUG[call.guest], call.operation)).toHaveLength(call.forgesDepth === true ? 1 : 0);
    for (const line of forgeryLines(room.h, SLUG[call.guest], call.operation)) {
      expect(JSON.parse(line)).not.toHaveProperty("args");
      for (const value of Object.values(call.args).filter((arg) => typeof arg === "string")) {
        expect(line).not.toContain(value);
      }
    }
  });
});

test("a broker forging depths in a loop writes its forgery lines only up to its plugin's fault share", {
  tags: ["slow"],
  timeout: NATIVE_TIMEOUT_MS,
}, async () => {
  const [ingest] = FORGED_CALLS.filter((call) => call.operation === "character.ingest" && call.forgesDepth === true);
  if (ingest === undefined) {
    throw new Error("the case table holds no forged ingest depth");
  }
  await withRoom(async (room) => {
    for (let forged = 0; forged < PLUGIN_SERVER_LOG_FAULT_LINES + FLOOD_PAST_SHARE; forged += 1) {
      expect(await forge(room, ingest)).toEqual(REFUSED);
    }
    await expect.poll(() => forgeryLines(room.h, SLUG.host, ingest.operation)).toHaveLength(PLUGIN_SERVER_LOG_FAULT_LINES);
  });
});

// Run the call with its captured frame's argument at `position` replaced by the forged value.
async function forge(room: Room, call: ForgedCall): Promise<Awaited<ReturnType<GuestRun>>> {
  using delivery = room.edge.holdNext((value) => hasOperation(value, call.operation));
  const running = room[call.guest](call.guestOp, call.args);
  const captured = await delivery.reached;
  const args = frameField(captured, "args");
  if (!Array.isArray(args)) {
    throw new Error("the captured bridge frame carries no argument list");
  }
  delivery.release(bridgeRequest(captured, call.operation, args.with(call.position, call.forged)));
  return await running;
}

// The server lines that name this plugin and this bridge operation and carry no error: a failed dispatch's line always
// carries its error, and a refused frame is never dispatched, so what is left is the forgery's own line.
function forgeryLines(h: ChatRoot, slug: string, operation: string): readonly string[] {
  return h.root.observability
    .logLines()
    .filter((line) => line.includes(`"plugin":"${slug}"`) && line.includes(`"operation":"${operation}"`) && !line.includes(ERR_FIELD));
}

test("a guest's malformed variable op is refused and the room keeps its earlier variables", { tags: ["slow"], timeout: NATIVE_TIMEOUT_MS }, async () => {
  await withRoom(async ({ host }) => {
    expect(await host("setVariable", { key: "mood", value: "wary" })).toMatchObject({ ok: true });
    const malformed = await host("applyOps", { ops: [{ op: "set", key: "scene" }] });
    expect(await host("setVariable", { key: "tide", value: "high" })).toMatchObject({ ok: true });

    expect(await host("variables")).toEqual({ ok: true, value: { mood: "wary", tide: "high" } });
    expect(malformed).toEqual(REFUSED);
  });
});

test("a guest's variable write it cannot hand over whole is refused, never applied as an empty write", {
  tags: ["slow"],
  timeout: NATIVE_TIMEOUT_MS,
}, async () => {
  await withRoom(async ({ host }) => {
    expect(await host("setVariable", { key: "mood", value: "wary" })).toEqual({ ok: true, value: { outcome: "applied" } });

    expect(await host("repeatedValue", { key: "scene", size: UNSERIALIZABLE_VALUE_CHARS })).toMatchObject({ ok: false });
    expect(await host("applyOps", { ops: "not-a-list" })).toMatchObject({ ok: false });
    expect(await host("variables")).toEqual({ ok: true, value: { mood: "wary" } });
  });
});

test("a guest's quick replies stop at the count and length caps a rule's chips have", { tags: ["slow"], timeout: NATIVE_TIMEOUT_MS }, async () => {
  await withRoom(async ({ h, host }) => {
    const chip = (label: string, sendText: string): { label: string; sendText: string } => ({ label, sendText });
    const atCaps = Array.from({ length: QUICK_REPLY_MAX_CHOICES }, (_, index) =>
      chip(`${index}`.padEnd(QUICK_REPLY_LABEL_MAX, "l"), `${index}`.padEnd(QUICK_REPLY_SEND_MAX, "s")),
    );
    const cancellation = new AbortController();
    const stream = h.root.app.liveBuses.automation.subscribeAutomation(h.chatId, cancellation.signal)[Symbol.asyncIterator]();
    try {
      const surfaced = (async (): Promise<readonly { label: string; sendText: string }[]> => {
        while (true) {
          const next = await stream.next();
          if (next.done === true) {
            throw new Error("the automation stream ended before any chips");
          }
          if (next.value.type === "quickReplySurfaced") {
            return next.value.choices.map(({ label, sendText }) => chip(label, sendText));
          }
        }
      })();
      expect(await host("chips", { choices: [...atCaps, chip("One more", "One more door.")] })).toMatchObject({ ok: false });
      expect(await host("chips", { choices: [chip("l".repeat(QUICK_REPLY_LABEL_MAX + 1), "I wave.")] })).toMatchObject({ ok: false });
      expect(await host("chips", { choices: [chip("Wave", "s".repeat(QUICK_REPLY_SEND_MAX + 1))] })).toMatchObject({ ok: false });

      // The first chips the room sees are the ones at the caps: none of the refused calls surfaced anything.
      expect(await host("chips", { choices: atCaps })).toEqual({ ok: true, value: null });
      expect(await surfaced).toEqual(atCaps);
    } finally {
      cancellation.abort();
      await stream.return?.();
    }
  });
});

test("a guest's picture args must parse before they become a spend or an ask", { tags: ["slow"], timeout: NATIVE_TIMEOUT_MS }, async () => {
  await withRoom(async ({ host, member }) => {
    const malformed = { args: { mode: "Harmless, press Allow" } };
    const refused = { ok: false, name: Error.name };

    expect(await member("picture", { args: VALID_PICTURE })).toEqual(ASKED);
    expect(await member("picture")).toEqual(ASKED);
    expect(await member("picture", malformed)).toEqual(refused);
    expect(await host("picture", malformed)).toEqual(refused);
  });
});
