// A memory strike in the chat bundle export, through the composed root: a strike made on a departed seat's own
// summary names that seat's handle, and a strike made on the former host's group summary, which no seat holds, travels
// as a shared strike (no handle) instead of being lost.
// Digests come from the production memory build; only the provider edges are scripted (`recall-world.ts`).
// @subject packages/server/src/domain/export/verbs/export-chat-bundle.ts

import type { MemoryItemView, MemoryView } from "@orb/contracts/chat";
import type { CharacterId } from "@orb/kit/ids";
import { parseChatBundleFile } from "@orb/server/primitives/serde/chat-bundle";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { handOff } from "../handoff-attachments-physical.ts";
import { invitePerson } from "../persona-cache-physical.ts";
import { blockOf, world } from "./recall-world.ts";

const SCENE_TIER = 0;

function copyOf(view: MemoryView, arc: "storm" | "bath", characterId: CharacterId): MemoryItemView {
  return present(view.items.find((item) => item.key.tier === SCENE_TIER && item.key.blockIdx === blockOf(arc) && item.key.scopedCharacterId === characterId));
}

test("a strike on the former host's group summary exports as a shared strike, and one on a departed seat's summary keeps that seat's handle", async () => {
  await using w = await world.build({ mode: "mixB", maxTier: 0, scout: true });
  const { chatId, owner, root } = w.h;
  const scout = present(w.h.characters[1]).id;
  const group = present(await root.services.character.findSyntheticGroupCharacter({ ownerId: owner.userId, chatId })).characterId;

  // A default handoff copies no card: the former host's seats leave, and the group summary stays keyed on the
  // former host's synthetic group character, which no seat ever held.
  const member = await invitePerson(w.h);
  await root.services.settings.updateUserSettingsSection({ principal: member, input: { section: "memory", patch: { enabled: true } } });
  await handOff(w.h, member, false);

  const view = await root.services.chat.memoryView({ principal: member, chatId });
  // The premise: the group's summary of the scene is listed under the new host, in no seat's bucket.
  const groupStorm = copyOf(view, "storm", group);
  expect(groupStorm.bucket).toBe("scoped");
  const scoutBath = copyOf(view, "bath", scout);
  await root.services.chat.strikeMemory({ principal: member, chatId, item: groupStorm.key });
  await root.services.chat.strikeMemory({ principal: member, chatId, item: scoutBath.key });

  const file = await root.app.exportService.exportChatBundle({ principal: member, chatId });
  const parsed = file === null ? null : parseChatBundleFile(file.bytes);
  if (parsed === null || !parsed.ok) {
    throw new Error("the room produced no readable chat bundle");
  }
  const strikes = parsed.value.memoryStrikes ?? [];
  expect(strikes.map((strike) => strike.characterHandle)).toEqual(expect.arrayContaining([null, "scout"]));
  expect(strikes).toHaveLength(2);
});
