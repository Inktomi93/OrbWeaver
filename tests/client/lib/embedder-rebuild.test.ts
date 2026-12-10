// @subject packages/client/src/lib/embedder-rebuild.ts
// The re-index confirm names the encoder fact that moves the library, with the reason that fact is part of the vector
// space, and says plainly when the earlier encoder's settings were never recorded rather than inventing a comparison.

import { reindexConfirmDescription } from "@orb/client/lib";
import type { EmbedSpaceChangePreview } from "@orb/contracts/inference";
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

test("a recorded move with no differing fact adds no sentence of either kind", () => {
  const text = reindexConfirmDescription(PREVIEW);
  expect(text).not.toContain("weren't recorded");
  expect(text).not.toContain("changed from");
});
