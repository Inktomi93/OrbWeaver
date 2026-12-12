// @subject packages/client/src/lib/embedder-rebuild.ts
// The re-index confirm leads with the change, naming it whatever the server could tell: the encoder facts it moves with
// what each was and becomes, else the caller's own names for the edit. It reads as at most four sentences, each opening
// with a capital, and says plainly when the earlier encoder's settings were never recorded rather than inventing a
// comparison.

import { REINDEX_CONFIRM_COPY, reindexConfirmDescription } from "@orb/client/lib";
import type { EmbedSpaceChangePreview } from "@orb/contracts/inference";
import { embedLeafReason } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const PREVIEW: EmbedSpaceChangePreview = {
  refusal: null,
  reindex: true,
  stored: { cards: 12, memory: 0, documents: 0, images: 0 },
  embedCalls: 12,
  utilityModelSet: true,
  spaceMove: { recorded: true, moved: [] },
};

// Every scope stored and no Utility model: the longest consequence the confirm can say.
const EVERY_SCOPE: EmbedSpaceChangePreview = {
  ...PREVIEW,
  stored: { cards: 12, memory: 3, documents: 4, images: 5 },
  embedCalls: 24,
  utilityModelSet: false,
};

const MODEL_MOVE = { name: "model", before: "embed-a", after: "embed-b", reason: "another model answers the same input with another vector" };
const DTYPE_MOVE = { name: "dtype", before: null, after: "q8", reason: "the served precision" };
const EDIT_NAMES = ["Vector width", "Background work on"];

// Each shape the server's preview can take, the caller's names for the edit, and what in the text must name the change.
const CASES = [
  { shape: "unread preview", preview: null, names: EDIT_NAMES, named: EDIT_NAMES },
  { shape: "unrecorded earlier generation", preview: { ...EVERY_SCOPE, spaceMove: { recorded: false, moved: [] } }, names: EDIT_NAMES, named: EDIT_NAMES },
  { shape: "recorded move naming no fact", preview: EVERY_SCOPE, names: EDIT_NAMES, named: EDIT_NAMES },
  {
    shape: "one moved fact",
    preview: { ...EVERY_SCOPE, spaceMove: { recorded: true, moved: [MODEL_MOVE] } },
    names: EDIT_NAMES,
    named: ["embed-a", "embed-b"],
  },
  {
    shape: "several moved facts",
    preview: { ...EVERY_SCOPE, spaceMove: { recorded: true, moved: [MODEL_MOVE, DTYPE_MOVE] } },
    names: EDIT_NAMES,
    named: ["embed-a", "embed-b", "q8", REINDEX_CONFIRM_COPY.unset],
  },
] as const satisfies readonly {
  readonly shape: string;
  readonly preview: EmbedSpaceChangePreview | null;
  readonly names: readonly string[];
  readonly named: readonly string[];
}[];

/** The text split at each sentence end: a full stop followed by a space or the end. */
function sentencesOf(text: string): readonly string[] {
  return text.split(/(?<=\.)\s+/u).filter((sentence) => sentence !== "");
}

for (const { shape, preview, names, named } of CASES) {
  test(`a confirm over ${shape} names the change in its first sentence and reads as at most four capitalized sentences`, () => {
    const sentences = sentencesOf(reindexConfirmDescription(preview, names));
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences.length).toBeLessThanOrEqual(4);
    for (const sentence of sentences) {
      expect(sentence.charAt(0)).toBe(sentence.charAt(0).toUpperCase());
      expect(sentence.charAt(0)).not.toBe(sentence.charAt(0).toLowerCase());
    }
    for (const name of named) {
      expect(sentences[0]).toContain(name);
    }
  });
}

test("a generation that recorded no facts says so, not that the connection settings moved", () => {
  const text = reindexConfirmDescription({ ...PREVIEW, spaceMove: { recorded: false, moved: [] } });
  expect(text).toContain(REINDEX_CONFIRM_COPY.notRecorded);
  expect(text).not.toContain(REINDEX_CONFIRM_COPY.unnamedCause);
});

// The recorded facts are narrower than the move identity (the connection row, its headers, extras and URL path are not
// recorded), so a move can name no differing fact. The confirm must still say why rather than stay silent.
test("a recorded move with no differing fact names the connection settings as the cause", () => {
  const text = reindexConfirmDescription(PREVIEW);
  expect(text).toContain(REINDEX_CONFIRM_COPY.unnamedCause);
  expect(text).not.toContain(REINDEX_CONFIRM_COPY.notRecorded);
});

// A leaf reason is shown to the user: production's own words, with no code markup around a key or a route name.
test("a moved leaf names production's reason with no code markup", () => {
  const reason = embedLeafReason("dims");
  if (reason === undefined) {
    throw new Error("dims must define a vector space");
  }
  const text = reindexConfirmDescription({
    ...PREVIEW,
    spaceMove: { recorded: true, moved: [{ name: "dims", before: null, after: "64", reason }] },
  });
  expect(text.toLowerCase()).toContain(reason.toLowerCase());
  expect(text).toContain("64");
  expect(text).not.toContain("`");
  expect(text).not.toContain("embedding.dims");
});
