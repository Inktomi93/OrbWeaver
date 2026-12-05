// @subject packages/server/src/domain/chat/engine/engine.ts
// A banned-phrase drop reaches the room as one durable `settings_adjusted` notice that carries how many phrases were
// dropped, how many were sent and the closed cause, and never the phrases: the chat bus reaches every member. The
// server's own tokenizer is scripted; the resolver, the engine's warning translation and the bus are the shipped ones.

import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { declareChat, declared, samplerRoom } from "../assembly/sampler-room.fixtures.ts";

const PHRASES = ["her spine", "waving", "glancing"];
const BAD_WORDS = declared({ bannedStrings: "vllm-bad-words", tokenizeApi: "vllm" }, { temperature: { min: 0, max: 2 }, bannedStrings: true });

// A space-led word is one token; a bare leading word longer than four characters is two, so vLLM bans "her spine"
// mid-sentence and cannot ban "waving" there.
const BARE_WORD_SPLIT_LENGTH = 4;

function toyPieces(text: string): readonly string[] {
  return text
    .split(/(?= )/u)
    .flatMap((piece, index) =>
      index === 0 && !piece.startsWith(" ") && piece.length > BARE_WORD_SPLIT_LENGTH ? [piece.slice(0, 1), piece.slice(1)] : [piece],
    );
}

async function tokenizerEdge(request: Request): Promise<Response | undefined> {
  if (!request.url.endsWith("/tokenize")) {
    return undefined;
  }
  const { prompt } = z.object({ prompt: z.string() }).parse(await request.json());
  const pieces = toyPieces(prompt);
  return Response.json({ tokens: pieces.map((piece) => Array.from(piece).reduce((sum, char) => sum + (char.codePointAt(0) ?? 0), 0)), ["token_strs"]: pieces });
}

test("a partial banned-phrase drop reaches the room as counts and a cause, with no phrase on the bus", async () => {
  await using h = await samplerRoom({ params: { bannedStrings: PHRASES }, edge: tokenizerEdge });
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
