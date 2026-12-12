// @subject packages/client/src/features/credentials/components/connection-editor.tsx
// Switching background work back on for the bound embedder funds it again, so when its model changed while it was paused
// the switch moves the owner's vector space: the editor asks for the rebuild preview and holds the write until the user
// confirms. The same switch on an embedder whose space did not change writes straight through with no confirm, even
// when the model list answers while its preview asks: the list's check correction must not take the switch's place. A
// model picked while the switch's preview asks waits its turn, then asks its own: both edits land, and the editor says
// how many edits wait meanwhile. A refused edit's line never hides the next edit's confirm, a cancelled confirm hands the
// turn to the edit behind it, and leaving the settings section while an edit asks drops it with a notice and leaves
// the queue free for the next edit.

import {
  allowBackgroundSwitchName,
  connectionSummary,
  embedRefusalText,
  REINDEX_CONFIRM_COPY,
  reindexDroppedNotice,
  reindexWaitingText,
} from "@orb/client/lib";
import { modelIdSchema } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { ShellAmbientStory } from "@orb/testkit/browser";
import { seedShellState } from "@orb/testkit/browser/spec";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { createShellAmbientReads, holdServed, routeTrpc, SECTION_LABELS, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import { CONNECTIONS_GROUP_LABEL } from "#client/features/credentials/lib/credentials-names.ts";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const SHELL_STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const THIRD_EMBED_MODEL = modelIdSchema.parse(`${CORPUS_EMBED_MODEL}-third`);
const EMBEDDINGS_URL = `${CORPUS_PROVIDER_ENDPOINT}/embeddings`;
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
type ConnectionId = Parameters<Caller["connection"]["get"]>[0]["connectionId"];
type Served = (typeof SERVED)[number];

interface EmbedderRoot {
  readonly root: CorpusRoot;
  readonly caller: Caller;
  readonly connectionId: ConnectionId;
}

/** A corpus whose provider lists three embed models, and its bound text embedder with the model checked against that list,
 *  so the editor's own check correction writes nothing on arrival. `refused`: the provider answers an embedding request for
 *  this model with 401, so the preview's width probe refuses it. */
async function embedderRoot(stack: AsyncDisposableStack, refused?: ModelId): Promise<EmbedderRoot> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, THIRD_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    structuredReplies: new Map(),
    chatText: (): never => {
      throw new Error("A guarded connection edit must not request a chat completion");
    },
    images: [],
  });
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (refused !== undefined && request.url === EMBEDDINGS_URL && (await request.clone().text()).includes(refused)) {
      return Response.json({ error: { message: "The key may not use this model" } }, { status: 401 });
    }
    return await provider.execute(request);
  };
  const root = stack.use(await createCorpusHarness(undefined, { providerFetch, startJobs: false }));
  const caller = await root.internalCallerFor(root.ownerId);
  const connectionId = (await caller.connection.listBindings()).find((binding) => binding.task === "embed")?.binding?.connectionId;
  if (connectionId === null || connectionId === undefined) {
    throw new Error("The corpus binds no text embedder");
  }
  await caller.connection.update({ connectionId, patch: { modelCheck: "listed" } });
  return { root, caller, connectionId };
}

/** Open `connectionId`'s editor from its list row and return its background switch. The list is taller than the story's
 *  column, so the row opens from the keyboard, where its place on screen does not matter. */
async function openEditor(page: Page, { caller, connectionId }: EmbedderRoot): Promise<Locator> {
  const connection = await caller.connection.get({ connectionId });
  const listRow = page.getByRole("button", { name: connectionSummary(connection), exact: true });
  await listRow.focus();
  await listRow.press("Enter");
  // The confirm is modal, so the editor behind it leaves the accessibility tree while it asks; the switch is still read there.
  return page.getByRole("switch", { name: allowBackgroundSwitchName(connection), exact: true, includeHidden: true });
}

/** Mount the Connections list over `embedder`, `held` replacing how chosen procedures are served so a case can hold a
 *  request (the server still answers each one), and open the embedder's editor. */
async function mountEditor(
  { mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">,
  embedder: EmbedderRoot,
  held: (caller: Caller) => Partial<TrpcRoutes<Served>> = () => ({}),
): Promise<Locator> {
  const { root, caller } = embedder;
  await routeTrpc(page, { ...createShellAmbientReads(root.corpus.wire, root.ownerId), ...serveCorpusProcedures(caller, SERVED), ...held(caller) });
  await mount<typeof ConnectionsListStory>(STORY, {});
  return await openEditor(page, embedder);
}

/** Pause the corpus's bound text embedder, run `whilePaused`, then open its editor and return its background switch. */
async function pausedEmbedderSwitch(
  args: Pick<PlaywrightTestArgs, "mount" | "page">,
  stack: AsyncDisposableStack,
  whilePaused: (caller: Caller, connectionId: ConnectionId) => Promise<void>,
  held?: (caller: Caller) => Partial<TrpcRoutes<Served>>,
): Promise<Locator> {
  const embedder = await embedderRoot(stack);
  await pauseThen(embedder, whilePaused);
  return await mountEditor(args, embedder, held);
}

async function pauseThen({ caller, connectionId }: EmbedderRoot, whilePaused: (caller: Caller, connectionId: ConnectionId) => Promise<void>): Promise<void> {
  await caller.connection.update({ connectionId, patch: { allowBackground: false } });
  await whilePaused(caller, connectionId);
  expect((await caller.connection.get({ connectionId })).allowBackground).toBe(false);
}

/** Serve every preview but the first as it is asked; the first waits on `first`. */
function holdFirstPreview(first: ReturnType<typeof holdServed>): (caller: Caller) => Partial<TrpcRoutes<Served>> {
  let previews = 0;
  return (caller) =>
    serveCorpusProcedures(caller, ["connection.embedSpaceChangePreview"], () => {
      previews += 1;
      return previews === 1 ? first : undefined;
    });
}

/** Press the switch from the keyboard: the editor is taller than the story's column, so its place on screen does not matter. */
async function flip(backgroundSwitch: Locator): Promise<void> {
  await backgroundSwitch.focus();
  await backgroundSwitch.press("Space");
}

function rebuildConfirm(page: Page): Locator {
  return page.getByRole("alertdialog", { name: REINDEX_CONFIRM_COPY.title });
}

/** The editor's status while guarded edits are checked or wait their turn. */
function editsWaiting(page: Page): Locator {
  return page.locator("[data-edits-waiting]");
}

/** What the confirm names for a change of the embedder's model away from the corpus's own. */
function modelChange(to: ModelId): string {
  return `model changed from ${CORPUS_EMBED_MODEL} to ${to}`;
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
  const embedder = await embedderRoot(stack);
  await pauseThen(embedder, () => Promise.resolve());
  const { label } = await embedder.caller.connection.get({ connectionId: embedder.connectionId });
  // Only the switch's preview is held; the model's own preview is answered when it is asked.
  const backgroundSwitch = await mountEditor({ mount, page }, embedder, holdFirstPreview(preview));
  const alternate = page.getByRole("option", { name: CORPUS_ALTERNATE_EMBED_MODEL, exact: true });
  await expect(alternate).toBeVisible();
  await flip(backgroundSwitch);
  await preview.requested;
  await expect(editsWaiting(page)).toHaveText(reindexWaitingText(1));
  // The pick commits at once, inside the round trip the switch's preview is still waiting on, and is seen to wait.
  await alternate.click();
  await expect(editsWaiting(page)).toHaveText(reindexWaitingText(2));
  preview.release();

  // The switch moved nothing on its own, so it lands first; the model change, judged with background work on, then asks.
  await expect(backgroundSwitch).toBeChecked();
  const confirm = rebuildConfirm(page);
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(modelChange(CORPUS_ALTERNATE_EMBED_MODEL));
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  const landed = page.getByRole("switch", { name: allowBackgroundSwitchName({ label, model: CORPUS_ALTERNATE_EMBED_MODEL }), exact: true });
  await expect(landed).toBeChecked();
  await expect(editsWaiting(page)).toHaveCount(0);
});

test("a model refused while another pick waits does not hide the waiting pick's confirm", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const preview = holdServed();
  const embedder = await embedderRoot(stack, CORPUS_ALTERNATE_EMBED_MODEL);
  const { label } = await embedder.caller.connection.get({ connectionId: embedder.connectionId });
  await mountEditor({ mount, page }, embedder, holdFirstPreview(preview));
  const alternate = page.getByRole("option", { name: CORPUS_ALTERNATE_EMBED_MODEL, exact: true });
  await expect(alternate).toBeVisible();
  await alternate.click();
  await preview.requested;
  await page.getByRole("option", { name: THIRD_EMBED_MODEL, exact: true }).click();
  preview.release();

  // The provider refuses the first pick, so its preview says so and writes nothing; the second pick still asks.
  // The confirm is modal, so the line behind it is read with the hidden part of the tree.
  await expect(page.getByRole("alert", { includeHidden: true }).filter({ hasText: embedRefusalText({ kind: "auth" }) })).toHaveCount(1);
  const confirm = rebuildConfirm(page);
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(modelChange(THIRD_EMBED_MODEL));
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  const landed = page.getByRole("switch", { name: allowBackgroundSwitchName({ label, model: THIRD_EMBED_MODEL }), exact: true });
  await expect(landed).toBeChecked();
});

test("cancelling one pick's confirm writes nothing for it and hands the confirm to the pick waiting behind it", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const preview = holdServed();
  const embedder = await embedderRoot(stack);
  await mountEditor({ mount, page }, embedder, holdFirstPreview(preview));
  const alternate = page.getByRole("option", { name: CORPUS_ALTERNATE_EMBED_MODEL, exact: true });
  await expect(alternate).toBeVisible();
  await alternate.click();
  await preview.requested;
  await page.getByRole("option", { name: THIRD_EMBED_MODEL, exact: true }).click();
  preview.release();

  const confirm = rebuildConfirm(page);
  await expect(confirm).toContainText(modelChange(CORPUS_ALTERNATE_EMBED_MODEL));
  // The field shows the last pick while its edits wait.
  const picked = page.locator('[data-slot="model-picker-picked"]');
  await expect(picked).toContainText(THIRD_EMBED_MODEL);
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  // The second pick is judged against the row the cancel left, which still holds the corpus's own model.
  await expect(confirm).toContainText(modelChange(THIRD_EMBED_MODEL));
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  // Each pick asked once: with both cancelled nothing waits, no confirm asks again, and the row keeps its model.
  await expect(editsWaiting(page)).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect((await embedder.caller.connection.get({ connectionId: embedder.connectionId })).model).toBe(CORPUS_EMBED_MODEL);
  // Neither pick was written, so the field shows the saved model again, not a pick the user cancelled.
  await expect(picked).not.toContainText(THIRD_EMBED_MODEL);
  await expect(picked).not.toContainText(CORPUS_ALTERNATE_EMBED_MODEL);
  await expect(picked).toContainText(CORPUS_EMBED_MODEL);
});

test.describe("in the production shell", () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

  test("leaving the settings section while a switch's preview asks drops that edit with a notice, and the next edit still asks", async ({ mount, page }) => {
    await using stack = new AsyncDisposableStack();
    const preview = holdServed();
    const embedder = await embedderRoot(stack);
    await pauseThen(embedder, async (paused, connectionId) => {
      await paused.connection.update({ connectionId, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL } });
    });
    const { root, caller } = embedder;
    await routeTrpc(page, {
      ...createShellAmbientReads(root.corpus.wire, root.ownerId),
      ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...SERVED]),
      ...holdFirstPreview(preview)(caller),
    });
    await seedShellState(page, { activeSection: "config", panelOverrides: { config: { list: "docked", context: "docked" } } });
    await mount<typeof ShellAmbientStory>(SHELL_STORY, {});
    await page
      .getByRole("button", { name: new RegExp(`^${CONNECTIONS_GROUP_LABEL}`, "u") })
      .first()
      .click();
    const backgroundSwitch = await openEditor(page, embedder);
    await flip(backgroundSwitch);
    await preview.requested;

    // The section's body stays mounted but hidden while another section shows; the preview answers while it is hidden.
    const rail = page.locator(".shell-rail");
    await rail.getByRole("button", { name: SECTION_LABELS.chats, exact: true }).click();
    const answered = page.waitForResponse((response) => response.url().includes("connection.embedSpaceChangePreview"));
    preview.release();
    await answered;
    await expect(page.getByText(reindexDroppedNotice(1).title, { exact: true })).toBeVisible();
    await rail.getByRole("button", { name: SECTION_LABELS.settings, exact: true }).click();

    // The dropped edit wrote nothing, and the same edit made again asks its own preview.
    await expect(backgroundSwitch).not.toBeChecked();
    expect((await caller.connection.get({ connectionId: embedder.connectionId })).allowBackground).toBe(false);
    await flip(backgroundSwitch);
    const confirm = rebuildConfirm(page);
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
    await expect(backgroundSwitch).toBeChecked();
  });
});
