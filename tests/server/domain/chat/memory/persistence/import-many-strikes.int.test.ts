// A room file carrying more memory strikes than one insert can bind restores every strike onto the room it lands.
// @subject packages/server/src/domain/chat/memory/persistence/import-strikes.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { chatMemoryStrikes } from "@orb/db";
import type { CharacterHandle } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import type { PortableMemoryStrike } from "@orb/server/primitives/serde/chat-bundle";
import { buildChatBundleFile, parseChatBundleFile } from "@orb/server/primitives/serde/chat-bundle";
import { FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { signedInBox, transcriptFile } from "@orb/testkit/node/composed";

const HANDLE = castId<CharacterHandle>("keeper");
// A strike row binds its 11 columns, so 3,000 strikes in one insert bind 33,000 values, past SQLite's 32,766.
const STRIKE_COUNT = 3000;
// Every strike needs a span of its own: 80 messages hold 3,240 spans with start at or before end.
const MESSAGE_COUNT = 80;

/** The first `count` distinct spans over `messages` messages, each a shared strike on the scene tier. */
function strikes(count: number, messages: number): PortableMemoryStrike[] {
  const out: PortableMemoryStrike[] = [];
  for (let start = 0; start < messages && out.length < count; start += 1) {
    for (let end = start; end < messages && out.length < count; end += 1) {
      out.push({ characterHandle: null, tier: 0, startMessageIndex: start, endMessageIndex: end, topicAnchor: null, createdAt: FROZEN_AT_MS });
    }
  }
  return out;
}

test("a room file past one insert's bound variables in strikes restores every strike", { tags: ["slow"] }, async () => {
  await using box = await signedInBox();
  await box.services.character.create({
    principal: await box.principalFor(box.ownerId),
    input: createCharacterSchema.parse({ handle: HANDLE, name: "Keeper", description: "Keeps the record of struck scenes." }),
  });
  const file = transcriptFile({
    characterHandles: [HANDLE],
    lines: Array.from({ length: MESSAGE_COUNT }, (_, index) => ({ role: "user" as const, content: `Scene ${index}.` })),
  });
  const parsed = parseChatBundleFile(file.bytes);
  if (!parsed.ok) {
    throw new Error(`the transcript builder wrote a chat file production refuses: ${parsed.reason}`);
  }
  const carried = strikes(STRIKE_COUNT, MESSAGE_COUNT);
  expect(carried).toHaveLength(STRIKE_COUNT);
  const chat = box.app.portability.find((entity) => entity.kind === "chat");
  if (chat === undefined) {
    throw new Error("production composition has no chat portability descriptor");
  }

  const outcome = await chat.importFile(box.ownerId, { filename: file.filename, bytes: buildChatBundleFile({ ...parsed.value, memoryStrikes: carried }) });
  const landed = await box.db.select({ id: chatMemoryStrikes.id }).from(chatMemoryStrikes);

  expect({ ok: outcome.ok, landed: landed.length }).toEqual({ ok: true, landed: STRIKE_COUNT });
});
