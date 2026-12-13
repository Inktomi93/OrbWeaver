// An error the frame document builder throws that no frame-fault predicate recognises is a defect, not a fault: it
// reaches the surface's error boundary and is never answered with the frame's error state (D375). A builder that builds
// answers its document under the same boundary.
// @subject packages/ui/src/markdown/frame/frame-document.ts

import { expect, test } from "@orb/testkit/ct-corpus";
import { BOUNDARY_CAUGHT, BUILDER_DEFECT, BUILT_LINE } from "./_frame-document-names.ts";
import type { FrameDocumentBoundaryStory } from "./_frame-document-stories.tsx";

const STORY = "tests/client/features/chat/components/_frame-document-stories/FrameDocumentBoundaryStory";

test("an unrecognised error thrown in the document builder reaches the error boundary, not the failed state", async ({ mount, page }) => {
  await mount<typeof FrameDocumentBoundaryStory>(STORY, { defect: true });
  await expect(page.getByRole("alert")).toHaveText(`${BOUNDARY_CAUGHT}: ${BUILDER_DEFECT}`);
  await expect(page.locator('output[data-state="failed"]')).toHaveCount(0);
});

test("a builder that builds answers its document under the same boundary", async ({ mount, page }) => {
  await mount<typeof FrameDocumentBoundaryStory>(STORY, { defect: false });
  await expect(page.locator('output[data-state="ready"]')).toContainText(BUILT_LINE);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
