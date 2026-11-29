// Stats labels a shared name the way the lists that own the names do (ui-surface-and-interaction-rules §6.6): a character bar
// adds its handle only when the library says the name is shared and the handle is not the name's own slug, and a persona bar
// adds the persona list's stamp only when another of the user's personas carries the name, played or not.

import { personaRowQualifiers } from "@orb/client/lib";
import { brandedId, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { embeddingCallTokenSplit, momentumBarItems, personaBarItems } from "#client/features/stats/lib/analytics-view-model.ts";

const ids = createSeededIds(FIXTURE_ID_CURSOR);
const handle = brandedId("CharacterHandle");

test("momentum bars qualify a shared name by handle, across Rising and Falling and past the rows on screen", () => {
  const bars = momentumBarItems({
    rising: [
      // The handle is the name's own slug, so it repeats the name and the bar keeps the name alone.
      { characterId: ids.typeId(ID_PREFIX.character), name: "Tamsin", handle: handle.parse("tamsin"), nameIsAmbiguous: true, delta: 12 },
      { characterId: ids.typeId(ID_PREFIX.character), name: "Tamsin", handle: handle.parse("tamsin-moor"), nameIsAmbiguous: true, delta: 5 },
      // Mara's namesake is in the library but not in momentum: the library verdict still qualifies her.
      { characterId: ids.typeId(ID_PREFIX.character), name: "Mara", handle: handle.parse("mara-of-the-hill"), nameIsAmbiguous: true, delta: 4 },
      { characterId: ids.typeId(ID_PREFIX.character), name: "Rowan", handle: handle.parse("rowan-ash"), nameIsAmbiguous: false, delta: 3 },
    ],
    falling: [{ characterId: ids.typeId(ID_PREFIX.character), name: "Tamsin", handle: handle.parse("tamsin-vale"), nameIsAmbiguous: true, delta: -7 }],
  });

  expect(bars.rising).toEqual([
    { label: "Tamsin", value: 12 },
    { label: "Tamsin · tamsin-moor", value: 5 },
    { label: "Mara · mara-of-the-hill", value: 4 },
    { label: "Rowan", value: 3 },
  ]);
  expect(bars.falling).toEqual([{ label: "Tamsin · tamsin-vale", value: 7 }]);
});

test("persona bars qualify a name another persona shares, counted over the whole persona list", () => {
  const firstSage = ids.typeId(ID_PREFIX.persona);
  const secondSage = ids.typeId(ID_PREFIX.persona);
  const rowan = ids.typeId(ID_PREFIX.persona);
  const unplayedRowan = ids.typeId(ID_PREFIX.persona);
  const qualifiers = personaRowQualifiers(
    [
      { id: firstSage, name: "Sage", updatedAt: 1 },
      { id: secondSage, name: "Sage", updatedAt: 2 },
      { id: rowan, name: "Rowan", updatedAt: 3 },
      { id: unplayedRowan, name: "Rowan", updatedAt: 4 },
      { id: ids.typeId(ID_PREFIX.persona), name: "Wren", updatedAt: 5 },
    ],
    (at) => `edited ${String(at)}`,
    (at) => `edited at ${String(at)}`,
  );
  const bars = personaBarItems(
    [
      { personaId: firstSage, name: "Sage", messageCount: 40 },
      { personaId: rowan, name: "Rowan", messageCount: 25 },
      { personaId: secondSage, name: "Sage", messageCount: 9 },
    ],
    qualifiers,
  );

  expect(bars).toEqual([
    { label: "Sage · edited 1", value: 40 },
    { label: "Rowan · edited 3", value: 25 },
    { label: "Sage · edited 2", value: 9 },
  ]);
});

test("an embedding call's token split names each side's kinds as the provider reported them, and nothing for a call with none", () => {
  expect(
    embeddingCallTokenSplit({
      input: [
        { modality: "text", tokens: 12 },
        { modality: "image", tokens: 40 },
      ],
      output: [{ modality: "text", tokens: 3 }],
    }),
  ).toBe("In: text 12, image 40 · Out: text 3");
  // A partial split names only the side it holds; an empty side and an absent split name nothing.
  expect(embeddingCallTokenSplit({ input: [{ modality: "image", tokens: 7 }], output: [] })).toBe("In: image 7");
  expect(embeddingCallTokenSplit({})).toBeNull();
  expect(embeddingCallTokenSplit(null)).toBeNull();
});
