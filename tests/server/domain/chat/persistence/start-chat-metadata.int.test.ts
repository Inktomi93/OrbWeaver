// @subject packages/server/src/domain/chat/verbs/start-chat.ts
// @subject packages/server/src/domain/chat/contract/metadata.ts
// Subject is the stored `chats.metadata` bytes a creation writes, so the cases read the row directly.
import { createCharacterSchema } from "@orb/contracts/character";
import { chats } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { eq, sql } from "drizzle-orm";

test("startChat stores no opening label in the room's metadata, whichever policy the caller picked", async () => {
  await using harness = await createServerHarness();
  const principal = await harness.principalFor(harness.ownerId);
  const character = await harness.services.character.create({
    principal,
    input: createCharacterSchema.parse({ name: "Aria", handle: "aria", description: "A traveller.", greetings: [{ text: "Hello." }] }),
  });
  const explicit = await harness.services.chat.startChat({ principal, characterIds: [character.id], opening: "first-message" });
  const implicit = await harness.services.chat.startChat({ principal, characterIds: [character.id] });
  for (const { chat } of [explicit, implicit]) {
    const row = await harness.db.select({ metadata: chats.metadata }).from(chats).where(eq(chats.id, chat.id)).get();
    expect(row?.metadata ?? null).toBeNull();
  }
  // Positive control: the greeting the policy resolves to is still seeded, so the policy ran.
  expect(explicit.opening?.messages).toHaveLength(1);
  expect(implicit.opening?.messages).toHaveLength(1);
});

test("a stored row that still carries the retired opening key reads its sibling room behavior unchanged", async () => {
  await using harness = await createServerHarness();
  const principal = await harness.principalFor(harness.ownerId);
  const { chat } = await harness.services.chat.startChat({ principal, characterIds: [], opening: "none" });
  await harness.services.chat.setGroupConfig({ principal, chatId: chat.id, config: { output: "narrator", policy: "list" } });
  // Rows written before the key was dropped hold it; the product cannot produce that state now.
  await harness.db
    .update(chats)
    .set({ metadata: sql`json_set(${chats.metadata}, '$.opening', 'greet-all')` })
    .where(eq(chats.id, chat.id));
  expect(await harness.services.chat.getGroupConfigForChat({ principal, chatId: chat.id })).toMatchObject({ output: "narrator", policy: "list" });
});
