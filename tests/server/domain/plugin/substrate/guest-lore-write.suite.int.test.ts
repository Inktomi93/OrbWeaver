// A real guest's lore write is a capability, not a back door: its macros are stored inert so a later turn cannot
// turn `worldinfo.write` into a chat variable write, it reaches only books attached to the invoking room, it lives
// in its own per-plugin title namespace, and that namespace has a per-book entry ceiling.
// @subject packages/server/src/domain/plugin/substrate/bridge.ts

import { spawn } from "node:child_process";
import { PluginSuggestedError } from "@orb/contracts/plugin";
import type { WorldBookId } from "@orb/kit/ids";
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
import { z } from "zod";
import { PLUGIN_LORE_ENTRIES_PER_BOOK_MAX } from "#server/domain/plugin/substrate/host-v1.ts";
import { bridgeRequest, createPluginProcessEdge, hasOperation } from "../../../infra/plugin-host/process-runtime.fixtures.ts";
import { wireOf, wireText } from "../../chat/scenario-physical.ts";

const LORE_OPS = {
  lore: "(h, room, a) => h.worldInfo.upsertEntry(room, a.entry)",
  fill: "async (h, room, a) => { for (let i = 0; i < a.count; i += 1) { await h.worldInfo.upsertEntry(room, { ...a.entry, entryKey: a.prefix + i }); } }",
  burst:
    "async (h, room, a) => (await Promise.allSettled(a.keys.map((entryKey) => h.worldInfo.upsertEntry(room, { ...a.entry, entryKey })))).map((r) => r.status === 'fulfilled' ? 'written' : r.reason.message)",
} as const;
const VARIABLE = "tension";
const LIVE_TEMPLATE = `{{setvar::${VARIABLE}::99}}The tension rises.`;
// A run of three braces: the neutralizer must leave no opener inside it.
const RUN_TEMPLATE = `{{{setvar::${VARIABLE}::77}}}The tension {{{char}}} holds.`;
const ASK_WAIT_MS = 20_000;
const WRITTEN = "written";
// Each burst stays under the membrane's concurrent host-call cap, and two of them overrun the room left in the book.
const OVERLAP_BURST = 24;
const OVERLAP_ROOM = 20;

interface LoreRoom {
  readonly h: ChatRoot;
  readonly attached: WorldBookId;
  readonly unattached: WorldBookId;
  readonly guest: (slug: string) => Promise<GuestRun>;
}

async function loreRoom(pluginSpawn: ReturnType<typeof createPluginProcessEdge>["spawn"] = spawn): Promise<LoreRoom> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The room answers.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using construction = new AsyncDisposableStack();
  const h = construction.use(await createChatRoot({ providerFetch: provider.execute, memoryEnabled: false, server: { pluginSpawn } }));
  const attached = (await h.caller.worldInfo.createBook({ input: { name: "Room lore" } })).id;
  const unattached = (await h.caller.worldInfo.createBook({ input: { name: "Another room's lore" } })).id;
  await h.caller.worldInfo.attachToChat({ chatId: h.chatId, bookId: attached });
  const guest = async (slug: string): Promise<GuestRun> => {
    const pluginId = await installGuest(h.root, h.owner, { slug, capabilities: ["chat.read", "worldinfo.write"] }, LORE_OPS);
    return guestRunner({ root: h.root, caller: h.owner, pluginId, chatId: h.chatId });
  };
  construction.move();
  return { h, attached, unattached, guest };
}

const entryOf = (bookId: WorldBookId, entryKey: string, contentTemplate: string): Readonly<Record<string, string | string[]>> => ({
  bookId,
  entryKey,
  keys: ["mood"],
  contentTemplate,
  position: "before",
});

async function entriesOf(h: ChatRoot, bookId: WorldBookId): ReturnType<ChatRoot["caller"]["worldInfo"]["listEntries"]> {
  return await h.caller.worldInfo.listEntries({ bookId });
}

function burstOutcomes(burst: unknown): readonly string[] {
  return z.object({ ok: z.literal(true), value: z.array(z.string()) }).parse(burst).value;
}

/** The text's words, with braces and invisible separators folded to single spaces: an evaluated macro loses its name. */
function words(text: string): string {
  return text.replace(/[^\p{L}\p{N}:]+/gu, " ").trim();
}

async function runtimeVariables(h: ChatRoot): Promise<Record<string, string>> {
  return await h.root.services.chat.getRuntimeVariables({ principal: h.owner, chatId: h.chatId });
}

test("a guest lore write is stored macro-inert, so the turn that renders it changes no chat variable", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  // A human entry with a live macro on the same key is the control: it shows the turn renders matched lore.
  const control = await h.caller.worldInfo.createEntry({
    bookId: room.attached,
    input: { title: "control", content: "{{setvar::control::1}}The room is calm." },
  });
  await h.caller.worldInfo.updateEntry({ entryId: control.id, input: { keys: ["mood"] } });
  const run = await room.guest("lore-writer");

  expect(await run("lore", { entry: entryOf(room.attached, "mood", LIVE_TEMPLATE) })).toEqual({ ok: true, value: null });
  expect(await run("lore", { entry: entryOf(room.attached, "mood-run", RUN_TEMPLATE) })).toEqual({ ok: true, value: null });
  const { newest } = await wireOf(h, () => h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "The mood shifts." }));
  await h.root.settleBackground();

  expect(await runtimeVariables(h)).toEqual({ control: "1" });
  const wire = words(wireText(newest));
  expect(wire).toContain("The room is calm");
  expect(wire).toContain(words(LIVE_TEMPLATE));
  expect(wire).toContain(words(RUN_TEMPLATE));
});

test("a guest lore write reaches only a book attached to the invoking room", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  const run = await room.guest("lore-writer");

  expect(await run("lore", { entry: entryOf(room.unattached, "mood", "Elsewhere.") })).toMatchObject({ ok: false });
  expect(await entriesOf(h, room.unattached)).toEqual([]);

  expect(await run("lore", { entry: entryOf(room.attached, "mood", "Here.") })).toEqual({ ok: true, value: null });
  expect((await entriesOf(h, room.attached)).map(({ content }) => content)).toEqual(["Here."]);
});

test("each plugin writes its own entry per key: a re-write updates it, and a human's same-named entry is untouched", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  const written = await h.caller.worldInfo.createEntry({ bookId: room.attached, input: { title: "mood", content: "Written by hand." } });
  const human = await h.caller.worldInfo.updateEntry({ entryId: written.id, input: { keys: ["mood"] } });
  const first = await room.guest("lore-writer");
  const second = await room.guest("other-lore-writer");

  await first("lore", { entry: entryOf(room.attached, "mood", "First draft.") });
  await first("lore", { entry: entryOf(room.attached, "mood", "Second draft.") });
  await second("lore", { entry: entryOf(room.attached, "mood", "Another plugin.") });

  const entries = await entriesOf(h, room.attached);
  expect(entries.find(({ id }) => id === human.id)).toEqual(human);
  expect(entries.map(({ content }) => content).toSorted()).toEqual(["Another plugin.", "Second draft.", "Written by hand."]);
});

test("a guest lore write is stored at the seat the guest named, and a re-write moves it", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  const run = await room.guest("lore-writer");
  const seats = async (): Promise<readonly (string | undefined)[]> => (await entriesOf(h, room.attached)).map(({ metadata }) => metadata?.position);

  await run("lore", { entry: { ...entryOf(room.attached, "mood", "Placed."), position: "after" } });
  expect(await seats()).toEqual(["after"]);
  await run("lore", { entry: { ...entryOf(room.attached, "mood", "Moved."), position: "authors_note_top" } });
  expect(await seats()).toEqual(["authors_note_top"]);
});

test("a guest re-write leaves a seat the host moved by hand", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  const run = await room.guest("lore-writer");

  await run("lore", { entry: { ...entryOf(room.attached, "mood", "Placed."), position: "after" } });
  const [written] = await entriesOf(h, room.attached);
  if (written === undefined) {
    throw new Error("the guest wrote no entry");
  }
  await h.caller.worldInfo.updateEntry({ entryId: written.id, input: { metadata: { ...written.metadata, position: "example_messages_top" } } });
  await run("lore", { entry: { ...entryOf(room.attached, "mood", "Rewritten."), position: "after" } });

  const [after] = await entriesOf(h, room.attached);
  expect([after?.content, after?.metadata?.position]).toEqual(["Rewritten.", "example_messages_top"]);
});

const SUGGESTED = new PluginSuggestedError("worldInfoUpsert").name;

/** A member's guest, whose lore writes become asks, and the room's stream of raised asks. */
async function memberAsks(h: ChatRoot, cancellation: AbortController): Promise<{ readonly run: GuestRun; readonly nextAsk: () => Promise<string> }> {
  const member = await h.root.principalFor((await h.root.actor()).id);
  const invitation = await seedChatInvite(h.root, { principal: h.owner, chatId: h.chatId, input: { invitedHandle: member.handle } });
  await h.root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  const pluginId = await installGuest(h.root, member, { slug: "lore-asker", capabilities: ["chat.read", "worldinfo.write"] }, LORE_OPS);
  const events = h.root.app.liveBuses.automation.subscribeAutomation(h.chatId, AbortSignal.any([cancellation.signal, AbortSignal.timeout(ASK_WAIT_MS)]));
  const stream = events[Symbol.asyncIterator]();
  const nextAsk = async (): Promise<string> => {
    while (true) {
      const next = await stream.next();
      if (next.done === true) {
        throw new Error("the automation stream ended before an ask");
      }
      if (next.value.type === "suggestionRaised") {
        return next.value.summary;
      }
    }
  };
  return { run: guestRunner({ root: h.root, caller: member, pluginId, chatId: h.chatId }), nextAsk };
}

test.for<{ name: string; malformed: Readonly<Record<string, JsonValue>> }>([
  { name: "a book id that is not one", malformed: { bookId: "not-a-book" } },
  { name: "keys that are not text", malformed: { keys: [1] } },
  { name: "keys that are not a list", malformed: { keys: "mood" } },
  { name: "a key that is not text", malformed: { entryKey: 7 } },
  { name: "content that is not text", malformed: { contentTemplate: 7 } },
  { name: "an unknown position", malformed: { position: "sideways" } },
])("a member's guest raises no ask for a lore entry with $name", { tags: ["slow"] }, async ({ malformed }) => {
  const room = await loreRoom();
  await using h = room.h;
  const cancellation = new AbortController();
  const { run, nextAsk } = await memberAsks(h, cancellation);
  try {
    const raised = nextAsk();
    expect(await run("lore", { entry: { ...entryOf(room.attached, "refused", "No."), ...malformed } })).not.toMatchObject({ name: SUGGESTED });
    expect(await run("lore", { entry: entryOf(room.attached, "asked", "Yes.") })).toEqual({ ok: false, name: SUGGESTED });
    expect(await raised).toContain("asked");
  } finally {
    cancellation.abort();
  }
});

test("the app process raises no ask for a malformed lore entry a broker forges", { tags: ["slow"] }, async () => {
  const edge = createPluginProcessEdge();
  const room = await loreRoom(edge.spawn);
  await using h = room.h;
  const cancellation = new AbortController();
  const { run, nextAsk } = await memberAsks(h, cancellation);
  try {
    const raised = nextAsk();
    using delivery = edge.holdNext((value) => hasOperation(value, "suggest"));
    const forged = run("lore", { entry: entryOf(room.attached, "asked", "Yes.") });
    const frame = await delivery.reached;
    delivery.release(bridgeRequest(frame, "suggest", [h.chatId, { kind: "worldInfoUpsert", entry: { entryKey: "forged" } }]));
    expect(await forged).toEqual({ ok: false, name: TypeError.name });
    expect(await run("lore", { entry: entryOf(room.attached, "asked", "Yes.") })).toEqual({ ok: false, name: SUGGESTED });
    expect(await raised).toContain("asked");
  } finally {
    cancellation.abort();
  }
});

test("a plugin's entries in one book stop at the ceiling, while updates and other plugins still write", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  const written = await h.caller.worldInfo.createEntry({ bookId: room.attached, input: { title: "human", content: "Written by hand." } });
  await h.caller.worldInfo.updateEntry({ entryId: written.id, input: { keys: ["mood"] } });
  const run = await room.guest("lore-writer");
  const other = await room.guest("other-lore-writer");
  const entry = entryOf(room.attached, "unused", "Filled.");

  expect(await run("fill", { entry, prefix: "e", count: PLUGIN_LORE_ENTRIES_PER_BOOK_MAX })).toEqual({ ok: true, value: null });
  expect(await run("lore", { entry: { ...entry, entryKey: "past-the-ceiling" } })).toMatchObject({ ok: false });
  expect(await entriesOf(h, room.attached)).toHaveLength(PLUGIN_LORE_ENTRIES_PER_BOOK_MAX + 1);

  expect(await run("lore", { entry: { ...entry, entryKey: "e3", contentTemplate: "Updated." } })).toEqual({ ok: true, value: null });
  expect(await other("lore", { entry: { ...entry, entryKey: "theirs", contentTemplate: "Another plugin." } })).toEqual({ ok: true, value: null });
  const contents = (await entriesOf(h, room.attached)).map(({ content }) => content);
  expect(contents).toHaveLength(PLUGIN_LORE_ENTRIES_PER_BOOK_MAX + 2);
  expect(contents).toEqual(expect.arrayContaining(["Updated.", "Another plugin."]));
});

test("overlapping writes in one invocation stop at the ceiling, refuse by name and still update an owned entry", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  const run = await room.guest("burst-writer");
  const entry = entryOf(room.attached, "unused", "Filled.");
  expect(await run("fill", { entry, prefix: "e", count: PLUGIN_LORE_ENTRIES_PER_BOOK_MAX - 1 })).toEqual({ ok: true, value: null });

  const burst = await run("burst", { entry, keys: ["e0", "late-a", "late-b", "late-c"] });

  const refusals = burstOutcomes(burst).filter((outcome) => outcome !== WRITTEN);
  expect(refusals).toHaveLength(2);
  for (const refusal of refusals) {
    expect(refusal).toContain(`already owns ${String(PLUGIN_LORE_ENTRIES_PER_BOOK_MAX)} entries`);
  }
  expect(await entriesOf(h, room.attached)).toHaveLength(PLUGIN_LORE_ENTRIES_PER_BOOK_MAX);
});

test("overlapping invocations of one plugin stop at the ceiling, while another plugin's write beside them lands", { tags: ["slow"] }, async () => {
  const room = await loreRoom();
  await using h = room.h;
  const run = await room.guest("overlap-writer");
  const other = await room.guest("overlap-neighbour");
  const entry = entryOf(room.attached, "unused", "Filled.");
  const filled = PLUGIN_LORE_ENTRIES_PER_BOOK_MAX - OVERLAP_ROOM;
  expect(await run("fill", { entry, prefix: "e", count: filled })).toEqual({ ok: true, value: null });
  const keysFor = (side: string): string[] => Array.from({ length: OVERLAP_BURST }, (_, index) => `${side}-${String(index)}`);

  const [left, right, neighbour] = await Promise.all([
    run("burst", { entry, keys: keysFor("left") }),
    run("burst", { entry, keys: keysFor("right") }),
    other("lore", { entry: { ...entry, entryKey: "neighbour" } }),
  ]);

  const written = [left, right].flatMap((burst) => burstOutcomes(burst)).filter((outcome) => outcome === WRITTEN);
  expect(written).toHaveLength(OVERLAP_ROOM);
  expect(neighbour).toEqual({ ok: true, value: null });
  expect(await entriesOf(h, room.attached)).toHaveLength(PLUGIN_LORE_ENTRIES_PER_BOOK_MAX + 1);
});
