// @subject packages/server/src/domain/word-lists/verbs/write.ts
// @subject packages/server/src/domain/word-lists/verbs/bulk.ts
// @subject packages/server/src/domain/word-lists/verbs/portability.ts
// Every Word lists write announces itself on the owner's user bus, so a second device's library, deck chips and status
// pane re-read it: two subscriptions of one owner each hear one `wordListsChanged` per write, a rename that carries the
// presets also says the presets changed, a read announces nothing, and a neighbour hears nothing.
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import { WORD_EFFECT_BAN, WORD_EFFECT_DEFAULT } from "@orb/contracts/word-lists";
import { expect, test } from "@orb/testkit/node";

const LISTS_CHANGED: UserBusEvent = { type: "wordListsChanged" };
const PRESETS_CHANGED: UserBusEvent = { type: "presetsChanged" };

test("each library write reaches both of the owner's devices once, and never a neighbour", async ({ harness }) => {
  const owner = (await harness.actor()).id;
  const neighbour = (await harness.actor()).id;
  const caller = await harness.internalCallerFor(owner);
  // A preset that names the list's later name, written before anyone listens.
  await caller.preset.create({ name: "Uses it", kind: "generation", config: { ...DEFAULT_PROMPT_CONFIG, params: { wordLists: ["Purple prose"] } } });
  await using watching = new AsyncDisposableStack();
  const stop = new AbortController();
  // Two devices of one owner, and the neighbour's one.
  const traces: UserBusEvent[][] = [[], [], []];
  const loops = [owner, owner, neighbour].map(async (userId, index) => {
    for await (const event of harness.app.liveBuses.user.subscribeUserEvents(userId, stop.signal)) {
      traces[index]?.push(event);
    }
  });
  watching.defer(async () => {
    stop.abort();
    await Promise.allSettled(loops);
  });
  const announces = async (expected: readonly UserBusEvent[], write: () => Promise<unknown>): Promise<void> => {
    const before = traces.map((trace) => trace.length);
    await write();
    for (const device of [0, 1]) {
      await expect.poll(() => traces[device]?.slice(before[device])).toEqual(expected);
    }
  };

  let id = (await caller.wordLists.list()).at(0)?.id;
  await announces([LISTS_CHANGED], async () => {
    id = (await caller.wordLists.create({ name: "Slop", effect: WORD_EFFECT_DEFAULT, entries: ["delve", "tapestry"] })).id;
  });
  if (id === undefined) {
    throw new Error("the create answered no list");
  }
  const listId = id;
  const other = await caller.wordLists.create({ name: "Other", effect: WORD_EFFECT_BAN, entries: [] });
  await announces([LISTS_CHANGED], () => caller.wordLists.update({ id: listId, add: ["ozone"] }));
  await announces([LISTS_CHANGED], () => caller.wordLists.removeWords({ id: listId, phrases: ["ozone"] }));
  await announces([LISTS_CHANGED], () => caller.wordLists.moveWords({ from: listId, to: other.id, phrases: ["delve"] }));
  await announces([LISTS_CHANGED], () =>
    caller.wordLists.importWords({ format: "text", text: "fresh", into: { kind: "existing", id: listId, mode: "merge" } }),
  );
  await announces([LISTS_CHANGED], () => caller.wordLists.rename({ id: listId, name: "Purple prose", renamePresets: false }));
  await announces([LISTS_CHANGED, PRESETS_CHANGED], () => caller.wordLists.rename({ id: listId, name: "Slop again", renamePresets: true }));
  await announces([LISTS_CHANGED], () => caller.wordLists.remove({ id: other.id }));

  // A read announces nothing, and the neighbour heard none of it.
  const quiet = traces.map((trace) => trace.length);
  await caller.wordLists.get({ id: listId });
  await caller.wordLists.list();
  await caller.wordLists.create({ name: "Last", effect: WORD_EFFECT_BAN, entries: [] });
  // Had a read announced, its event would sit ahead of the create's.
  await expect.poll(() => traces[0]?.slice(quiet[0])).toEqual([LISTS_CHANGED]);
  expect(traces[2]).toEqual([]);
});
