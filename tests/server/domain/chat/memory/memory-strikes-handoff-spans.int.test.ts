// A new host with their own embed space reads each memory block's span from their own grid. The room's segments sit in
// the old host's embed space too, on the grid the room had then; after a handoff and a block size change, the new
// host's sweep writes the room's spans into their space at the new grid, and a block must resolve to the span its own
// generation holds, never the union of the two. Through the composed root: the strike lands on the storm summary and
// not on a wider one, and the unstruck scenes beside it reach the new host's prompt. Digests come from the production
// memory build; only the provider edges are scripted (`recall-world.ts`).
// @subject packages/server/src/domain/chat/memory/persistence/queries.ts
// @subject packages/server/src/domain/chat/memory/persistence/strikes.ts
// @subject packages/server/src/domain/chat/memory/recall/recall.ts

import type { MemoryView } from "@orb/contracts/chat";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { seedCorpusConnections } from "@orb/testkit/node/composed";
import { handOff } from "../handoff-attachments-physical.ts";
import { invitePerson } from "../persona-cache-physical.ts";
import { BLOCK_SIZE, blockOf, probe, RECALL_KNOBS, recallTurn, sceneOf, setTurnParams, strikeItem, world } from "./recall-world.ts";

type World = Awaited<ReturnType<typeof world.build>>;

// A window small enough that no scene is still verbatim in the prompt, so only memory can carry one.
const MEMORY_ONLY = { maxContextTokens: 2048, maxOutputTokens: 64 } as const;
const ASK = `Tell me about the scene. ${probe("duel")} ${probe("shrine")} ${probe("storm")}`;

/** Every tier-0 summary of the storm scene, with its block position, strike and whether it retells a struck turn. */
function stormPieces(view: MemoryView): readonly (readonly [number, MemoryView["items"][number]["strike"], boolean])[] {
  return view.items
    .filter((item) => item.key.tier === 0 && item.text.includes("arc-storm."))
    .map((item) => [item.key.blockIdx, item.strike, item.retellsStruck] as const);
}

/** Strike the storm scene, hand the room to a host with their own embed space, drop the block size to one message and
 *  run the new host's sweep: the room's spans now sit in their space beside the old host's rows at the old grid. */
async function handOffAndReblock(
  w: World,
): Promise<{ readonly room: ChatRoot; readonly host: ChatRoot["owner"]; readonly strikeId: Awaited<ReturnType<typeof strikeItem>> }> {
  await w.h.caller.settings.updateAppSettings({ partial: { memoryDefaults: RECALL_KNOBS } });
  const strikeId = await strikeItem(w.h, sceneOf(await w.h.caller.chat.memoryView({ chatId: w.h.chatId }), "storm").key);
  const host = await invitePerson(w.h);
  await w.h.root.services.settings.updateUserSettingsSection({ principal: host, input: { section: "memory", patch: { enabled: true } } });
  await seedCorpusConnections(w.h.root, host);
  await handOff(w.h, host, true);
  await w.h.caller.settings.updateAppSettings({ partial: { memoryDefaults: { blockSize: 1 } } });
  await w.activate(host);
  return { room: { ...w.h, owner: host }, host, strikeId };
}

test("after a handoff and a smaller block size, the strike sits on the storm summary of the new host's grid and the unstruck scenes beside it reach their prompt", async () => {
  await using w = await world.build({ mode: "mixB", maxTier: 0 });
  const { room, host, strikeId } = await handOffAndReblock(w);
  const stormBlocks = [blockOf("storm") * BLOCK_SIZE, blockOf("storm") * BLOCK_SIZE + 1];

  // The strike's own summary carries it, and the scene's other line is left out as retelling it.
  const asHost = await w.h.root.services.chat.memoryView({ principal: host, chatId: w.h.chatId });
  expect(stormPieces(asHost)).toEqual([
    [stormBlocks[0], { strikeId, changedSinceStrike: true }, false],
    [stormBlocks[1], null, true],
  ]);
  expect(asHost.unmatchedStrikes).toEqual([]);

  // The unstruck scenes beside the strike reach the new host's prompt; the struck one does not.
  await setTurnParams(room, host, MEMORY_ONLY);
  const struck = await recallTurn(room, ASK, MEMORY_ONLY);
  expect(struck.prompt).toContain("arc-duel.");
  expect(struck.prompt).toContain("arc-shrine.");
  expect(struck.prompt).not.toContain("arc-storm.");

  // The control: restored, the scene reaches the prompt, so the strike alone kept it out.
  await w.h.root.services.chat.restoreMemory({ principal: host, chatId: w.h.chatId, strikeId });
  expect((await recallTurn(room, ASK, MEMORY_ONLY)).prompt).toContain("arc-storm.");
});
