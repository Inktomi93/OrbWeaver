// @subject packages/client/src/lib/embedder-rebuild.ts
// The re-index confirm names the encoder fact that moves the library, with the reason that fact is part of the vector
// space, and says plainly when the earlier encoder's settings were never recorded rather than inventing a comparison.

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

test("a moved fact is named with what it was, what it becomes and why it matters", () => {
  const text = reindexConfirmDescription({
    ...PREVIEW,
    spaceMove: {
      recorded: true,
      moved: [
        { name: "model", before: "embed-a", after: "embed-b", reason: "another model answers the same input with another vector" },
        { name: "dtype", before: null, after: "q8", reason: "the served precision" },
      ],
    },
  });
  expect(text).toContain("model changed from embed-a to embed-b: another model answers the same input with another vector.");
  expect(text).toContain("dtype changed from not set to q8: the served precision.");
});

test("a generation that recorded no facts says so and names nothing", () => {
  const text = reindexConfirmDescription({ ...PREVIEW, spaceMove: { recorded: false, moved: [] } });
  expect(text).toContain("The earlier embedding model's settings weren't recorded");
  expect(text).not.toContain("changed from");
});

// The recorded facts are narrower than the move identity (the connection row, its headers, extras and URL path are not
// recorded), so a move can name no differing fact. The confirm must still say what changed rather than stay silent.
test("a recorded move with no differing fact names the connection settings as the cause", () => {
  const text = reindexConfirmDescription(PREVIEW);
  expect(text).toContain(REINDEX_CONFIRM_COPY.unnamedCause);
  expect(text).not.toContain(REINDEX_CONFIRM_COPY.notRecorded);
  expect(text).not.toContain("changed from");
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
  expect(text).toContain(`dims changed from not set to 64: ${reason}.`);
  expect(text).not.toContain("`");
  expect(text).not.toContain("embedding.dims");
});
