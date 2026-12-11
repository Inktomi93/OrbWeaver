// @subject packages/server/src/domain/chat/assembly/sampler-names.ts
// The names an antislop proxy must leave alone are the room's own: each present character's and the user's, whole and
// by word. A group room names every character, and a room whose user has no persona names the default user.

import { createCharacterSchema } from "@orb/contracts/character";
import type { UserIntent } from "@orb/contracts/preset";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import { expect, test } from "@orb/testkit/node";
import { CHARACTER, declared, samplerRoom, turnBody } from "./sampler-room.fixtures.ts";

const ANTISLOP = declared({ antislop: true }, { temperature: { min: 0, max: 2 }, bannedStrings: true });
const PARAMS = { wordExtras: [{ phrase: "her spine", effect: WORD_EFFECT_BAN }], slopList: "flashnext" } satisfies UserIntent;

test("a one-character room with no persona sends the character's name, its words and the default user as the allow list", async () => {
  await using h = await samplerRoom({ params: PARAMS });
  const body = await turnBody(h, ANTISLOP);
  expect(body["slop_allow"]).toEqual([CHARACTER, "Mary", "Jane", "Watson", DEFAULT_PERSONA_NAME]);
  // Control: the same turn's list rides, so the allow list above is the proxy's own field and not an absent one.
  expect(body["slop_list"]).toBe("flashnext");
});

test("a group room sends every present character's name and words, once each", async () => {
  await using h = await samplerRoom({
    params: PARAMS,
    characters: [
      createCharacterSchema.parse({ handle: "mj", name: CHARACTER, description: "A photographer." }),
      createCharacterSchema.parse({ handle: "pp", name: "Peter Parker", description: "A reporter." }),
      createCharacterSchema.parse({ handle: "may", name: "Mary", description: "An aunt." }),
    ],
    group: { output: "per-speaker", policy: "list" },
  });
  const body = await turnBody(h, ANTISLOP);
  expect(body["slop_allow"]).toEqual([CHARACTER, "Mary", "Jane", "Watson", "Peter Parker", "Peter", "Parker", DEFAULT_PERSONA_NAME]);
});
