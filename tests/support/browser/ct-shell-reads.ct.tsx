// The shared ambient map and the settings viewer's buddy read are the only backend the production shell needs on mount:
// routeTrpc refuses any procedure it omits. The buddy read is the corpus root's own answer, as no corpus capture holds it.

import { PRIMARY_NAV_NAME } from "../../../packages/client/src/lib/rail-names.ts";
import { createCorpusHarness } from "../node/corpus.ts";
import { expect, test } from "../node/ct-corpus.ts";
import { createShellMountReads, SHELL_AMBIENT_PATHS } from "../node/ct-shell-reads.ts";
import { routeTrpc } from "../node/route-trpc.ts";
import type { ShellAmbientStory } from "./ct-shell-reads-stories.tsx";

test("the production shell mounts on the shared ambient reads alone and renders its rail", async ({ corpus, corpusViewer, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(corpusViewer.userId);
  const trpc = await routeTrpc(page, createShellMountReads(corpus, corpusViewer.userId, caller));
  await mount<typeof ShellAmbientStory>("tests/support/browser/ct-shell-reads-stories/ShellAmbientStory", {});
  const rail = page.getByRole("navigation", { name: PRIMARY_NAV_NAME, exact: true });
  await expect(rail).toBeVisible();
  await expect(rail.getByRole("button").first()).toBeVisible();
  // Every entry is something the shell really asks for, so the map holds no read the shell never issues.
  await expect.poll(() => SHELL_AMBIENT_PATHS.filter((path) => trpc.count(path) === 0)).toEqual([]);
});
