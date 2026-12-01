// The Den console's commands name the surfaces this screen labels (4471), through the composed section door over a real
// root: /build lands on the radio view the screen calls Changes, /new starts a session under the same words as the list
// band's own start, and /inbox names what waits in the review row's words rather than a place with no label.
// Layer: CT, because the subject is the copy a person reads against the control it opens. Red: a command that names a
// surface the screen never shows, or a create verb that differs from the band's.
// @subject packages/client/src/features/buddy/components/den-console.tsx

import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import { DEN_NEW_SESSION_ACTION, DEN_REVIEW_ROW_LINE, DEN_VIEW_WORDS, denCommandName } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;

test("each command names the surface it opens, and one verb starts a session everywhere", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-commands-copy", [step([], "Ready.")]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: "dice" });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: "Say ready." })).id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  // /build lands on the view the screen labels Changes, and says that label.
  const changes = page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true });
  const consoleView = page.getByRole("radio", { name: DEN_VIEW_WORDS.console, exact: true });
  await expect(changes).not.toBeChecked();
  expect(denCommandName("build")).toContain(DEN_VIEW_WORDS.changes);
  await page.getByRole("button", { name: denCommandName("build"), exact: true }).click();
  await expect(changes).toBeChecked();

  // One verb starts a session: /new says the band's own words, and the band offers them.
  expect(denCommandName("new")).toContain(DEN_NEW_SESSION_ACTION.toLowerCase());
  await consoleView.click();
  await expect(page.getByRole("button", { name: DEN_NEW_SESSION_ACTION, exact: true })).toBeVisible();

  // /inbox names what waits in the review row's words, not a place the screen never labels.
  const approvalWords = DEN_REVIEW_ROW_LINE.replace(/^A change waits /u, "");
  expect(denCommandName("inbox")).toContain(approvalWords);
});
