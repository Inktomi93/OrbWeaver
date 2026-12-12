// @subject packages/client/src/features/credentials/components/connection-editor.tsx
// Switching background work back on for the bound embedder funds it again, so when its model changed while it was paused
// the switch moves the owner's vector space: the editor asks for the rebuild preview and holds the write until the user
// confirms. The same switch on an embedder whose space did not change writes straight through with no confirm, even
// when the model list answers while its preview asks: the list's check correction must not take the switch's place. A
// model picked while the switch's preview asks waits its turn, then asks its own: both edits land.

import { allowBackgroundSwitchName, connectionSummary, REINDEX_CONFIRM_COPY } from "@orb/client/lib";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { createShellAmbientReads, holdServed, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const SERVED = [
  "sessions.me",
  "settings.getUserSettings",
  "search.spaceStatus",
  "workloads.list",
  "connection.list",
  "connection.listBindings",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
  "connection.embedSpaceChangePreview",
  "connection.update",
  "credentials.list",
  "credentials.storageStatus",
] as const;

type CorpusRoot = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<CorpusRoot["internalCallerFor"]>>;
type Served = (typeof SERVED)[number];

/** Pause the corpus's bound text embedder, run `whilePaused`, then open its editor and return its background switch.
 *  `held` replaces how chosen procedures are served, so a case can hold a request; the server still answers each one. */
async function pausedEmbedderSwitch(
  { mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">,
  stack: AsyncDisposableStack,
  whilePaused: (caller: Caller, connectionId: Parameters<Caller["connection"]["get"]>[0]["connectionId"]) => Promise<void>,
  held: (caller: Caller) => Partial<TrpcRoutes<Served>> = () => ({}),
): Promise<Locator> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    structuredReplies: new Map(),
    chatText: (): never => {
      throw new Error("The background switch must not request a chat completion");
    },
    images: [],
  });
  const root = stack.use(await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false }));
  const caller = await root.internalCallerFor(root.ownerId);
  const connectionId = (await caller.connection.listBindings()).find((binding) => binding.task === "embed")?.binding?.connectionId;
  if (connectionId === null || connectionId === undefined) {
    throw new Error("The corpus binds no text embedder");
  }
  // The model is checked against the list already, so the editor's own check correction writes nothing on arrival.
  await caller.connection.update({ connectionId, patch: { allowBackground: false, modelCheck: "listed" } });
  await whilePaused(caller, connectionId);
  const connection = await caller.connection.get({ connectionId });
  expect(connection.allowBackground).toBe(false);

  await routeTrpc(page, { ...createShellAmbientReads(root.corpus.wire, root.ownerId), ...serveCorpusProcedures(caller, SERVED), ...held(caller) });
  await mount<typeof ConnectionsListStory>(STORY, {});
  // The list is taller than the story's column, so the row opens from the keyboard, where its place on screen does not matter.
  const listRow = page.getByRole("button", { name: connectionSummary(connection), exact: true });
  await listRow.focus();
  await listRow.press("Enter");
  // The confirm is modal, so the editor behind it leaves the accessibility tree while it asks; the switch is still read there.
  return page.getByRole("switch", { name: allowBackgroundSwitchName(connection), exact: true, includeHidden: true });
}

/** Press the switch from the keyboard: the editor is taller than the story's column, so its place on screen does not matter. */
async function flip(backgroundSwitch: Locator): Promise<void> {
  await backgroundSwitch.focus();
  await backgroundSwitch.press("Space");
}

function rebuildConfirm(page: Page): Locator {
  return page.getByRole("alertdialog", { name: REINDEX_CONFIRM_COPY.title });
}

test("switching background work back on after the paused embedder's model changed previews the rebuild before it writes", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const backgroundSwitch = await pausedEmbedderSwitch({ mount, page }, stack, async (caller, connectionId) => {
    await caller.connection.update({ connectionId, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL, modelCheck: "listed" } });
  });
  await flip(backgroundSwitch);
  const confirm = rebuildConfirm(page);
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(`model changed from ${CORPUS_EMBED_MODEL} to ${CORPUS_ALTERNATE_EMBED_MODEL}`);
  // The write waits for the answer: background work stays off while the confirm asks.
  await expect(backgroundSwitch).not.toBeChecked();
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  await expect(backgroundSwitch).toBeChecked();
});

test("switching background work back on for an embedder whose space did not change writes with no confirm", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const backgroundSwitch = await pausedEmbedderSwitch({ mount, page }, stack, () => Promise.resolve());
  await flip(backgroundSwitch);
  await expect(backgroundSwitch).toBeChecked();
  await expect(rebuildConfirm(page)).toHaveCount(0);
});

test("a switch pressed while the model list answers is written, not taken over by the list's check correction", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const catalog = holdServed();
  const preview = holdServed();
  const corrected = Promise.withResolvers<void>();
  let previews = 0;
  const backgroundSwitch = await pausedEmbedderSwitch(
    { mount, page },
    stack,
    // An unchecked model makes the editor correct its check once the model list answers.
    async (caller, connectionId) => {
      await caller.connection.update({ connectionId, patch: { modelCheck: "unchecked" } });
    },
    (caller) => ({
      ...serveCorpusProcedures(caller, ["connection.catalogModels"], () => catalog),
      // The switch's own preview is held; a later one, or a write of the check alone, is the correction arriving.
      ...serveCorpusProcedures(caller, ["connection.embedSpaceChangePreview"], () => {
        previews += 1;
        if (previews > 1) {
          corrected.resolve();
        }
        return previews === 1 ? preview : undefined;
      }),
      ...serveCorpusProcedures(caller, ["connection.update"], (input): undefined => {
        if (input.patch.modelCheck !== undefined) {
          corrected.resolve();
        }
      }),
    }),
  );
  await flip(backgroundSwitch);
  // The switch's preview is asking when the model list answers and the editor corrects the check.
  await preview.requested;
  catalog.release();
  await corrected.promise;
  preview.release();
  await expect(backgroundSwitch).toBeChecked();
  await expect(rebuildConfirm(page)).toHaveCount(0);
});

test("a model picked while the switch's preview asks waits its turn, and both edits land", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const preview = holdServed();
  let previews = 0;
  let label = "";
  const backgroundSwitch = await pausedEmbedderSwitch(
    { mount, page },
    stack,
    async (caller, connectionId) => {
      label = (await caller.connection.get({ connectionId })).label;
    },
    // Only the switch's preview is held; the model's own preview is answered when it is asked.
    (caller) => ({
      ...serveCorpusProcedures(caller, ["connection.embedSpaceChangePreview"], () => {
        previews += 1;
        return previews === 1 ? preview : undefined;
      }),
    }),
  );
  const alternate = page.getByRole("option", { name: CORPUS_ALTERNATE_EMBED_MODEL, exact: true });
  await expect(alternate).toBeVisible();
  await flip(backgroundSwitch);
  await preview.requested;
  // The pick commits at once, inside the round trip the switch's preview is still waiting on.
  await alternate.click();
  preview.release();

  // The switch moved nothing on its own, so it lands first; the model change, judged with background work on, then asks.
  await expect(backgroundSwitch).toBeChecked();
  const confirm = rebuildConfirm(page);
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(`model changed from ${CORPUS_EMBED_MODEL} to ${CORPUS_ALTERNATE_EMBED_MODEL}`);
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  const landed = page.getByRole("switch", { name: allowBackgroundSwitchName({ label, model: CORPUS_ALTERNATE_EMBED_MODEL }), exact: true });
  await expect(landed).toBeChecked();
});
