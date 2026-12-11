// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/inference/src/plan/words.ts
// A banned-phrase drop reaches the room as one durable `settings_adjusted` notice that carries how many phrases were
// dropped, how many were sent and the closed cause, and never the phrases: the chat bus reaches every member. A ban on a
// name in the room is skipped (D358) and says so the same way, once per place the ban lives, naming a list by id only. The
// server's own tokenizer is scripted; the resolver, the engine's warning translation and the bus are the shipped ones.

import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import { expect, test } from "@orb/testkit/node";
import { vllmTokenizeResponse } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { CHARACTER, declareChat, declared, samplerRoom } from "../assembly/sampler-room.fixtures.ts";
import { wireOf } from "../scenario-physical.ts";

const PHRASES = ["her spine", "waving", "glancing"];
const PRIVATE_LIST = "Private bans";
const BAD_WORDS = declared({ bannedStringsSpelling: "vllm-bad-words", tokenizeApi: "vllm" }, { temperature: { min: 0, max: 2 }, bannedStrings: true });

// The toy tokenizer splits a bare leading word of five characters or more in two, so vLLM bans "her spine" mid-sentence
// and cannot ban "waving" there.
async function tokenizerEdge(request: Request): Promise<Response | undefined> {
  if (!request.url.endsWith("/tokenize")) {
    return undefined;
  }
  const { prompt } = z.object({ prompt: z.string() }).parse(await request.json());
  return vllmTokenizeResponse(prompt);
}

test("a partial banned-phrase drop reaches the room as counts and a cause, with no phrase on the bus", async () => {
  await using h = await samplerRoom({ params: { wordExtras: PHRASES.map((phrase) => ({ phrase, effect: WORD_EFFECT_BAN })) }, edge: tokenizerEdge });
  await declareChat(h, BAD_WORDS);
  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const warnings = (await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId })).flatMap(({ event }) =>
    event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.adjustment === WARNING_CODE.samplingKnobDropped ? [event] : [],
  );
  expect(warnings).toMatchObject([{ adjustment: WARNING_CODE.samplingKnobDropped, knob: "bannedStrings", droppedCount: 2, sentCount: 1, cause: "sequence" }]);
  for (const phrase of PHRASES) {
    expect(JSON.stringify(warnings)).not.toContain(phrase);
  }
});

test("a ban on a name in the room is skipped with a drop per source that names its list by id, and the bus carries neither the list's name nor the phrase", async () => {
  await using h = await samplerRoom({
    params: { wordLists: [PRIVATE_LIST], wordExtras: [{ phrase: CHARACTER, effect: WORD_EFFECT_BAN }] },
    edge: tokenizerEdge,
  });
  const list = await h.caller.wordLists.create({ name: PRIVATE_LIST, effect: WORD_EFFECT_BAN, entries: [CHARACTER.toLowerCase(), "her spine"] });
  await declareChat(h, BAD_WORDS);
  const sent = await wireOf(h, () => h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." }));
  // The positive control: the list's other ban rode, and the name rode in no ban.
  expect(z.object({ ["banned_strings"]: z.array(z.string()) }).parse(sent.bodies[0])["banned_strings"]).toStrictEqual(["her spine"]);

  const events = (await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId })).flatMap(({ event }) =>
    event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.cause === "name-in-room" ? [event] : [],
  );
  expect(events).toMatchObject([
    { adjustment: WARNING_CODE.samplingKnobDropped, knob: "bannedStrings", cause: "name-in-room" },
    { adjustment: WARNING_CODE.samplingKnobDropped, knob: "wordLists", cause: "name-in-room", wordListId: list.id },
  ]);
  // The preset's own phrases are no library list, so their drop names none.
  expect(events[0]?.wordListId).toBeUndefined();
  expect(JSON.stringify(events)).not.toContain(PRIVATE_LIST);
  expect(JSON.stringify(events)).not.toContain(CHARACTER.toLowerCase());
});
