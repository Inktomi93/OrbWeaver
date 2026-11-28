// A Smart pick renders every roster member's card line, and an `{{expr}}` in each card runs CEL. The whole roster
// spends one cost meter, so a room's expression budget does not grow with its size: the expressions past the budget
// render as refused macros in the reranker's documents.
// @subject packages/server/src/domain/chat/engine/character-line.ts
// @subject packages/server/src/domain/chat/verbs/turn.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { send, smartRoom } from "./smart-picker.fixtures.ts";
import { saveSpeakerConnection } from "./speaker-funding-physical.ts";

// Two deep over 350 elements: about two thirds of one meter, answering 350, so a second one is past a shared budget.
const DOUBLE = `{{expr::cel.bind(l, "${"a".repeat(350)}".split(""), l.map(a, l.map(b, a+b)).size())}}`;
const rerankBodySchema = z.object({ documents: z.array(z.string()) });

test("three cards' expressions in one Smart pick share one budget", async () => {
  await using room = await smartRoom(
    {
      chat: ["Aria answers."],
      rerank: [
        { index: 0, ["relevance_score"]: 5 },
        { index: 1, ["relevance_score"]: 1 },
        { index: 2, ["relevance_score"]: 0 },
      ],
    },
    {
      characters: ["aria", "bryn", "cara"].map((name) => createCharacterSchema.parse({ handle: name, name, description: DOUBLE })),
      group: { output: "per-speaker", policy: "smart", allowSelfResponses: true },
    },
  );
  await saveSpeakerConnection(room.h, room.peer.baseUrl, "rerank");
  await send(room);
  const [rank] = room.peer.requests.filter((request) => new URL(request.url).pathname === "/v1/rerank");
  const body = rerankBodySchema.parse(await rank?.clone().json());
  // The first line renders inside the budget; the next two are refused, not given a budget each.
  expect(body.documents).toEqual(["aria: 350", "bryn: ", "cara: "]);
});
