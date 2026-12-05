// @subject packages/server/src/domain/chat/persistence/queries.ts
// @subject packages/server/src/domain/chat/persistence/canon-write.ts
// A reply whose provider split its prompt by modality carries that split to its view, at commit and on a later read;
// a reply whose provider split nothing carries none.
import { expect, test } from "@orb/testkit/node";
import { imageRoom, nativeText } from "../engine/inline-image-physical.ts";

const PROSE = "She hums the tune back.";

test("a reply's view states the prompt's modality split the provider reported, at commit and on read", async () => {
  await using room = await imageRoom([[nativeText(PROSE)]], false, {
    usageMetadata: new Map([
      [
        0,
        {
          promptTokenCount: 30,
          candidatesTokenCount: 4,
          totalTokenCount: 34,
          promptTokensDetails: [
            { modality: "TEXT", tokenCount: 20 },
            { modality: "AUDIO", tokenCount: 10 },
          ],
        },
      ],
    ]),
  });
  const committed = (await room.turn()).messages.findLast(({ role }) => role === "assistant");
  const expected = {
    input: [
      { modality: "text", tokens: 20 },
      { modality: "audio", tokens: 10 },
    ],
    output: [],
  };
  expect(committed).toMatchObject({ content: PROSE, modalitySplit: expected });
  const read = (await room.canon()).messages.findLast(({ role }) => role === "assistant");
  expect(read?.modalitySplit).toEqual(expected);
});

test("a reply whose provider reported no split carries none", async () => {
  await using room = await imageRoom([[nativeText(PROSE)]]);
  const read = (await room.canon()).messages;
  expect(read).toEqual([]);
  await room.turn();
  expect((await room.canon()).messages.findLast(({ role }) => role === "assistant")).toMatchObject({ content: PROSE, modalitySplit: null });
});
