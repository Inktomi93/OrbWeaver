// @subject packages/client/src/features/credentials/components/connection-editor.tsx
// Switching background work back on for the bound embedder funds it again, so when its model changed while it was paused
// the switch moves the owner's vector space: the editor's autosave asks for the rebuild preview and holds the write until
// the user confirms. The same switch on an embedder whose space did not change writes with no confirm, even when the model
// list answers while its preview asks: the list's check correction must not take the switch's place. A model picked while
// the switch's preview asks waits its turn, then asks its own: both edits land.
//
// While an edit waits, the editor says so in a band on screen and through a standing announcer, and the control that made
// it stays busy until its write lands. The confirm hands focus back to that control, and names the edit even when the
// server cannot name what it moves, with the same words until it has closed. The switch stays where it was pressed when its
// write lands, and the warning its write brings or clears under it is its description, said from a standing live region.
// A refused edit's line is the one embedder refusal line, set above the gloss around it, names the edit with a capital,
// stands under the row that made it, beside the next confirm, and goes once a later edit of the field lands; a refused or
// cancelled edit puts back only its own field. Leaving the settings section saves an edit whose preview moves nothing, as any autosave does; only an edit
// whose rebuild is not yet confirmed is dropped, with a notice that names it and reopens the connection.
import {
  allowBackgroundSwitchName,
  connectionSummary,
  droppedEditsNotice,
  EMBED_REFUSAL_SLOTS,
  factRowId,
  openConnectionName,
  REINDEX_CONFIRM_COPY,
  refusedEditText,
  reindexWaitingText,
  sectionBackName,
} from "@orb/client/lib";
import type { ChatApi, Task } from "@orb/contracts/inference";
import { CONNECTION_API_AUTO, CUSTOM_OPENAI_PROVIDER_ID, EMBEDDING_FLOOR, modelIdSchema } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { groupThousands } from "@orb/kit/strings";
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
  plantFactlessEmbedGenerations,
} from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import { backgroundStateLabel } from "#client/features/credentials/lib/connections-copy.ts";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  CONNECTION_NAME_FIELD_NAME,
  CONNECTIONS_GROUP_LABEL,
  FACT_RESET_VERB,
  factResetName,
  guardedEditName,
  VECTOR_WIDTH_FACT_NAME,
} from "#client/features/credentials/lib/credentials-names.ts";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
// The protocol a second writer pins while the editor's saves wait.
const OTHER_WRITER_API = "chat-completions" satisfies ChatApi;
const SHELL_STORY = "tests/support/browser/ct-shell-reads-stories/ShellAmbientStory";
const THIRD_EMBED_MODEL = modelIdSchema.parse(`${CORPUS_EMBED_MODEL}-third`);
const SECOND_TEXT_MODEL = modelIdSchema.parse(`${CORPUS_TEXT_MODEL}-second`);
const EMBEDDINGS_URL = `${CORPUS_PROVIDER_ENDPOINT}/embeddings`;
// What the name test types into the Name field while a refusal arrives.
const TYPED = " draft";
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
  return await boundRoot(stack, "embed", refused);
}

/** The corpus as {@link embedderRoot} builds it, and the connection bound to `task`, its model checked against the list. */
async function boundRoot(stack: AsyncDisposableStack, task: Task, refused?: ModelId): Promise<EmbedderRoot> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, THIRD_EMBED_MODEL, CORPUS_TEXT_MODEL, SECOND_TEXT_MODEL],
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
  const connectionId = (await caller.connection.listBindings()).find((binding) => binding.task === task)?.binding?.connectionId;
  if (connectionId === null || connectionId === undefined) {
    throw new Error(`The corpus binds no connection to ${task}`);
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

/** Mount the production shell on the settings section over `embedder`, `held` as in {@link mountEditor}, open Connections
 *  and then the embedder's editor. The shell's content pane is the editor's real scrollport. */
async function mountShellEditor(
  { mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">,
  embedder: EmbedderRoot,
  held: (caller: Caller) => Partial<TrpcRoutes<Served>> = () => ({}),
): Promise<Locator> {
  const { root, caller } = embedder;
  await routeTrpc(page, {
    ...createShellAmbientReads(root.corpus.wire, root.ownerId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...SERVED]),
    ...held(caller),
  });
  await seedShellState(page, { activeSection: "config", panelOverrides: { config: { list: "docked", context: "docked" } } });
  await mount<typeof ShellAmbientStory>(SHELL_STORY, {});
  await page
    .getByRole("button", { name: new RegExp(`^${CONNECTIONS_GROUP_LABEL}`, "u") })
    .first()
    .click();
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

/** While the embedder is paused its model moves to the alternate, checked against the list, so switching background work
 *  back on moves the owner's vector space and asks the confirm. */
async function changeModelWhilePaused(caller: Caller, connectionId: ConnectionId): Promise<void> {
  await caller.connection.update({ connectionId, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL, modelCheck: "listed" } });
}

/** The confirm names the embedder's model moving from the corpus's own to `to`: both models, in that order. */
async function expectModelMove(confirm: Locator, to: ModelId): Promise<void> {
  await expect(confirm.getByRole("paragraph")).toContainText(new RegExp(`${RegExp.escape(CORPUS_EMBED_MODEL)} .*${RegExp.escape(to)}`, "u"));
}

/** Every text the confirm's description shows from now until the confirm leaves the page. */
function descriptionsUntilClosed(page: Page): Promise<readonly string[]> {
  return page.evaluate(
    () =>
      new Promise<readonly string[]>((resolve) => {
        const seen = new Set<string>();
        const observer = new MutationObserver(read);
        function read(): void {
          const description = document.querySelector('[role="alertdialog"] p');
          if (description === null) {
            observer.disconnect();
            resolve([...seen]);
            return;
          }
          seen.add(description.textContent);
        }
        observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        read();
      }),
  );
}

test("switching background work back on after the paused embedder's model changed previews the rebuild before it writes", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const embedder = await embedderRoot(stack);
  await pauseThen(embedder, changeModelWhilePaused);
  const backgroundSwitch = await mountEditor({ mount, page }, embedder);
  await flip(backgroundSwitch);
  const confirm = rebuildConfirm(page);
  await expect(confirm).toBeVisible();
  await expectModelMove(confirm, CORPUS_ALTERNATE_EMBED_MODEL);
  // The write waits for the answer: background work stays off while the confirm asks, though the switch shows the edit.
  expect((await embedder.caller.connection.get({ connectionId: embedder.connectionId })).allowBackground).toBe(false);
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
  await expectModelMove(confirm, CORPUS_ALTERNATE_EMBED_MODEL);
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  const landed = page.getByRole("switch", { name: allowBackgroundSwitchName({ label, model: CORPUS_ALTERNATE_EMBED_MODEL }), exact: true });
  await expect(landed).toBeChecked();
  await expect(editsWaiting(page)).toHaveCount(0);
});

/** Pause the embedder after a model change, mount its editor with the switch's preview and its write both held, and press
 *  the switch: its edit is now waiting on its preview. */
async function switchEditWaiting(
  args: Pick<PlaywrightTestArgs, "mount" | "page">,
  stack: AsyncDisposableStack,
): Promise<{
  readonly embedder: EmbedderRoot;
  readonly backgroundSwitch: Locator;
  readonly preview: ReturnType<typeof holdServed>;
  readonly write: ReturnType<typeof holdServed>;
}> {
  const preview = holdServed();
  const write = holdServed();
  const embedder = await embedderRoot(stack);
  await pauseThen(embedder, changeModelWhilePaused);
  const backgroundSwitch = await mountShellEditor(args, embedder, (caller) => ({
    ...holdFirstPreview(preview)(caller),
    ...serveCorpusProcedures(caller, ["connection.update"], () => write),
  }));
  await flip(backgroundSwitch);
  await preview.requested;
  return { embedder, backgroundSwitch, preview, write };
}

/** Confirm the switch's rebuild once its preview answers, and wait for its write to be asked. */
async function confirmInto(
  page: Page,
  { preview, write }: { readonly preview: ReturnType<typeof holdServed>; readonly write: ReturnType<typeof holdServed> },
): Promise<void> {
  preview.release();
  await rebuildConfirm(page).getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  await write.requested;
}

test.describe("while the switch's edit waits, in the production shell", () => {
  // The desktop the review measured on: the switch sits below the fold of the editor's head.
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1280, height: 800 } });

  test("the waiting band is on screen and on top beside the switch, from its preview until its write lands", async ({ mount, page }) => {
    await using stack = new AsyncDisposableStack();
    const held = await switchEditWaiting({ mount, page }, stack);
    const band = editsWaiting(page);
    await expect(band).toHaveText(reindexWaitingText(1));
    // Where the user is when they press it: the switch on screen, a screen below the editor's head.
    await held.backgroundSwitch.scrollIntoViewIfNeeded();
    await expect(held.backgroundSwitch).toBeInViewport();
    await expect(page.locator('[data-slot="config-drill-header"]')).not.toBeInViewport();
    await expect(band).toBeInViewport();
    const drawnOnTop = await band.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    });
    expect(drawnOnTop).toBe(true);
    await confirmInto(page, held);
    // The write is in flight: the band stays until it lands.
    await expect(band).toHaveText(reindexWaitingText(1));
    await expect(band).toBeInViewport();
    held.write.release();
    await expect(held.backgroundSwitch).toBeChecked();
    await expect(band).toHaveCount(0);
  });

  test("the switch is marked busy from its preview until its write lands", async ({ mount, page }) => {
    await using stack = new AsyncDisposableStack();
    const held = await switchEditWaiting({ mount, page }, stack);
    await expect(held.backgroundSwitch).toHaveAttribute("aria-busy", "true");
    await confirmInto(page, held);
    await expect(held.backgroundSwitch).toHaveAttribute("aria-busy", "true");
    expect((await held.embedder.caller.connection.get({ connectionId: held.embedder.connectionId })).allowBackground).toBe(false);
    held.write.release();
    await expect(held.backgroundSwitch).toBeChecked();
    await expect(held.backgroundSwitch).toHaveAttribute("aria-busy", "false");
  });

  test("the waiting words are said by a standing announcer outside the busy subtree", async ({ mount, page }) => {
    await using stack = new AsyncDisposableStack();
    const held = await switchEditWaiting({ mount, page }, stack);
    const announced = page.getByRole("status").filter({ hasText: reindexWaitingText(1) });
    await expect(announced).toHaveCount(1);
    // A busy ancestor holds back what is said inside it, and a region that mounts holding its words is not reliably read.
    expect(await announced.evaluate((node) => node.closest('[aria-busy="true"]') === null)).toBe(true);
    const region = await announced.elementHandle();
    await confirmInto(page, held);
    held.write.release();
    await expect(held.backgroundSwitch).toBeChecked();
    expect(await region.evaluate((node) => node.isConnected && node.textContent === "")).toBe(true);
  });
});

test("the confirm hands focus back to the switch that opened it, not to the vector-width row", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const embedder = await embedderRoot(stack);
  await pauseThen(embedder, changeModelWhilePaused);
  const backgroundSwitch = await mountEditor({ mount, page }, embedder);
  const advanced = page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") });
  await advanced.focus();
  await advanced.press("Enter");
  // The width row is on the page, where a confirm used to send focus whichever control opened it.
  await expect(page.locator('[data-slot="connection-fact-row"]').filter({ hasText: VECTOR_WIDTH_FACT_NAME })).toHaveCount(1);

  const confirm = rebuildConfirm(page);
  await flip(backgroundSwitch);
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(backgroundSwitch).toBeFocused();

  await flip(backgroundSwitch);
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(backgroundSwitch).toBeFocused();
  await expect(backgroundSwitch).toBeChecked();
});

// A database from before migration 0062 holds generations that recorded no facts, so the server cannot name what moves.
test("the confirm over an unrecorded generation names the switch's edit first, and keeps its words until it has closed", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const embedder = await embedderRoot(stack);
  await pauseThen(embedder, async (caller, connectionId) => {
    await changeModelWhilePaused(caller, connectionId);
    await plantFactlessEmbedGenerations(embedder.root, embedder.root.ownerId);
  });
  const backgroundSwitch = await mountEditor({ mount, page }, embedder);
  await flip(backgroundSwitch);
  const confirm = rebuildConfirm(page);
  const description = confirm.getByRole("paragraph");
  await expect(description).toBeVisible();
  const [lead] = (await description.textContent())?.split(". ") ?? [];
  expect(lead).toContain(guardedEditName("allowBackground", { allowBackground: true }));
  const shown = descriptionsUntilClosed(page);
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  expect(await shown).toHaveLength(1);
  await expect(backgroundSwitch).toBeChecked();
});

const SWITCH_WIDTHS = {
  desktop: { hasTouch: false, isMobile: false, viewport: { width: 1280, height: 800 } },
  phone: { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
} as const;

for (const [width, device] of Object.entries(SWITCH_WIDTHS)) {
  test.describe(`on a ${width}`, () => {
    test.use(device);

    test("the background switch stays where it was pressed when its write lands", async ({ mount, page }) => {
      await using stack = new AsyncDisposableStack();
      const embedder = await embedderRoot(stack);
      await pauseThen(embedder, () => Promise.resolve());
      const backgroundSwitch = await mountEditor({ mount, page }, embedder);
      const purpose = page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.purpose)}`, "u") });
      // The switch's place in its tier, so a scroll of the editor's pane does not read as a move.
      const offset = async (): Promise<number> => {
        const [control, tier] = await Promise.all([backgroundSwitch.boundingBox(), purpose.boundingBox()]);
        if (control === null || tier === null) {
          throw new Error("The Purpose tier and its background switch must be drawn");
        }
        return control.y - tier.y;
      };
      await expect(backgroundSwitch).toBeVisible();
      // Off, the resolver warns that background work is refused; the switch is described by that warning, said from a
      // live region that stands whether or not it holds one.
      await expect(backgroundSwitch).toHaveAccessibleDescription(/\S/u);
      const region = page.getByRole("status").filter({ has: page.locator('[data-slot="connection-purpose-notes"]') });
      await expect(region).toHaveCount(1);
      const standing = await region.elementHandle();
      const before = await offset();
      // The editor reads the connection's capabilities again once the write lands; what it draws from them is settled after.
      const reread = page.waitForResponse((response) => response.url().includes("connection.capabilities"));
      await flip(backgroundSwitch);
      await expect(backgroundSwitch).toBeChecked();
      await expect(backgroundSwitch).toHaveAttribute("aria-busy", "false");
      await reread;
      await expect.poll(async () => (await embedder.caller.connection.get({ connectionId: embedder.connectionId })).allowBackground).toBe(true);
      await expect.poll(offset).toBe(before);
      await expect(backgroundSwitch).toHaveAccessibleDescription("");
      expect(await standing.evaluate((node) => node.isConnected && node.getAttribute("role") === "status")).toBe(true);
    });
  });
}

const WIDTH_ROW = factRowId(["embedding", "dims"]);

test("a fact row's refused edit is said under that row, capitalized and set above the row's gloss", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const embedder = await embedderRoot(stack);
  await mountEditor({ mount, page }, embedder);
  const advanced = page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") });
  await advanced.focus();
  await advanced.press("Enter");
  const row = page.locator(`[data-fact="${WIDTH_ROW}"]`);
  // The corpus embedder states its width; without it the width falls back to one the embedder does not make, so the
  // preview refuses the reset before any rebuild confirm.
  // The editor is taller than the story's column, so the row is worked from the keyboard.
  const reset = row.getByRole("button", { name: factResetName(VECTOR_WIDTH_FACT_NAME), exact: true });
  await reset.focus();
  await reset.press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: FACT_RESET_VERB, exact: true }).click();

  const refusal = row.locator(`[role="alert"][data-refusal="${EMBED_REFUSAL_SLOTS.width}"]`);
  await expect(refusal).toBeVisible();
  // The one line, under the row: nothing at the head of the editor says it again.
  await expect(page.locator(`[data-refusal="${EMBED_REFUSAL_SLOTS.width}"]`)).toHaveCount(1);
  const said = (await refusal.textContent()) ?? "";
  expect(said.charAt(0)).not.toBe(said.charAt(0).toLowerCase());
  const sizeOf = (node: Element): number => Number.parseFloat(getComputedStyle(node).fontSize);
  const gloss = row.locator('[data-voice="gloss"]').first();
  await expect(gloss).toBeVisible();
  expect(await refusal.evaluate(sizeOf)).toBeGreaterThan(await gloss.evaluate(sizeOf));
  await expect(rebuildConfirm(page)).toHaveCount(0);
});

test("a refused pick's line names the pick, stands beside the next pick's confirm, and goes once that pick lands", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const embedder = await embedderRoot(stack, CORPUS_ALTERNATE_EMBED_MODEL);
  const { label } = await embedder.caller.connection.get({ connectionId: embedder.connectionId });
  await mountEditor({ mount, page }, embedder);
  const alternate = page.getByRole("option", { name: CORPUS_ALTERNATE_EMBED_MODEL, exact: true });
  await expect(alternate).toBeVisible();
  await alternate.click();

  // The provider refuses the pick, so its preview says so by name and writes nothing.
  const refusedLine = page
    .getByRole("alert", { includeHidden: true })
    .filter({ hasText: refusedEditText(guardedEditName("model", { model: CORPUS_ALTERNATE_EMBED_MODEL }), { kind: "auth" }) });
  await expect(refusedLine).toHaveCount(1);
  // It is the one embedder refusal line every surface renders, marked with its kind.
  await expect(refusedLine).toHaveAttribute("data-refusal", EMBED_REFUSAL_SLOTS.auth);
  await page.getByRole("option", { name: THIRD_EMBED_MODEL, exact: true }).click();
  const confirm = rebuildConfirm(page);
  await expect(confirm).toBeVisible();
  await expectModelMove(confirm, THIRD_EMBED_MODEL);
  // The confirm is modal, so the line behind it is read with the hidden part of the tree: it is still there and true.
  await expect(refusedLine).toHaveCount(1);
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  const landed = page.getByRole("switch", { name: allowBackgroundSwitchName({ label, model: THIRD_EMBED_MODEL }), exact: true });
  await expect(landed).toBeChecked();
  // A later pick landed on the same field, so the line about the refused one is gone.
  await expect(refusedLine).toHaveCount(0);
});

test("the switch's refused edit is said under the switch, not at the head of the editor", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  // The paused embedder's model moves to one whose key the provider refuses, so switching background work back on is refused.
  const embedder = await embedderRoot(stack, CORPUS_ALTERNATE_EMBED_MODEL);
  await pauseThen(embedder, changeModelWhilePaused);
  const backgroundSwitch = await mountEditor({ mount, page }, embedder);
  await flip(backgroundSwitch);
  // The preview cannot tell what the embedder makes, so the confirm asks; the write's own check is what refuses.
  const confirm = rebuildConfirm(page);
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  const refusal = page.locator(`[role="alert"][data-refusal="${EMBED_REFUSAL_SLOTS.auth}"]`);
  await expect(refusal).toHaveCount(1);
  await expect(confirm).toHaveCount(0);
  const purpose = page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.purpose)}`, "u") });
  const advanced = page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") });
  const [line, control, tierTop, nextTier] = await Promise.all([
    refusal.boundingBox(),
    backgroundSwitch.boundingBox(),
    purpose.boundingBox(),
    advanced.boundingBox(),
  ]);
  if (line === null || control === null || tierTop === null || nextTier === null) {
    throw new Error("The switch, its refusal and the tiers around them must be drawn");
  }
  // Inside the Purpose tier, below the switch it names.
  expect(line.y).toBeGreaterThan(tierTop.y);
  expect(line.y).toBeGreaterThanOrEqual(control.y + control.height);
  expect(line.y).toBeLessThan(nextTier.y);
  expect((await embedder.caller.connection.get({ connectionId: embedder.connectionId })).allowBackground).toBe(false);
});

const WIDE_VECTOR = 1536;

test("the width row and its refusal group a wide width the same way", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const embedder = await embedderRoot(stack);
  // An embedder nothing binds states a wide width; its row is read without any probe.
  const wide = await embedder.caller.connection.create({
    label: "Wide embedder",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: THIRD_EMBED_MODEL,
    allowBackground: true,
    declared: { kind: "embedding", embedding: { dims: WIDE_VECTOR, mrl: false }, server: { detectServer: false } },
  });
  // Control: grouping changes how each of these widths reads.
  for (const width of [WIDE_VECTOR, EMBEDDING_FLOOR.dims]) {
    expect(groupThousands(width)).not.toBe(String(width));
  }
  await mountEditor({ mount, page }, embedder);
  const advanced = page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") });
  await advanced.focus();
  await advanced.press("Enter");
  // Without the bound embedder's stated width it falls back to one it does not make, so the reset is refused under the row.
  const row = page.locator(`[data-fact="${WIDTH_ROW}"]`);
  const reset = row.getByRole("button", { name: factResetName(VECTOR_WIDTH_FACT_NAME), exact: true });
  await reset.focus();
  await reset.press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: FACT_RESET_VERB, exact: true }).click();
  await expect(row.locator(`[role="alert"][data-refusal="${EMBED_REFUSAL_SLOTS.width}"]`)).toContainText(groupThousands(EMBEDDING_FLOOR.dims));

  const back = page.getByRole("button", { name: sectionBackName(CONNECTIONS_GROUP_LABEL), exact: true });
  await back.focus();
  await back.press("Enter");
  await openEditor(page, { ...embedder, connectionId: wide.id });
  await advanced.focus();
  await advanced.press("Enter");
  await expect(row).toContainText(groupThousands(WIDE_VECTOR));
});

test("a refused pick puts only the model field back: a name being typed keeps its text and its focus", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const preview = holdServed();
  const embedder = await embedderRoot(stack, CORPUS_ALTERNATE_EMBED_MODEL);
  const { label } = await embedder.caller.connection.get({ connectionId: embedder.connectionId });
  await mountEditor({ mount, page }, embedder, holdFirstPreview(preview));
  const alternate = page.getByRole("option", { name: CORPUS_ALTERNATE_EMBED_MODEL, exact: true });
  await expect(alternate).toBeVisible();
  await alternate.click();
  await preview.requested;
  const name = page.getByRole("textbox", { name: CONNECTION_NAME_FIELD_NAME, exact: true });
  await name.focus();
  await name.press("End");
  await page.keyboard.type(TYPED);
  preview.release();

  const picked = page.locator('[data-slot="model-picker-picked"]');
  await expect(picked).not.toContainText(CORPUS_ALTERNATE_EMBED_MODEL);
  await expect(picked).toContainText(CORPUS_EMBED_MODEL);
  await expect(name).toHaveValue(`${label}${TYPED}`);
  await expect(name).toBeFocused();
});

test("cancelling a pick's confirm writes nothing and puts the field back on the saved model", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const embedder = await embedderRoot(stack);
  await mountEditor({ mount, page }, embedder);
  const alternate = page.getByRole("option", { name: CORPUS_ALTERNATE_EMBED_MODEL, exact: true });
  await expect(alternate).toBeVisible();
  await alternate.click();
  const confirm = rebuildConfirm(page);
  await expectModelMove(confirm, CORPUS_ALTERNATE_EMBED_MODEL);
  // The field shows the pick while its confirm asks.
  const picked = page.locator('[data-slot="model-picker-picked"]');
  await expect(picked).toContainText(CORPUS_ALTERNATE_EMBED_MODEL);
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(picked).not.toContainText(CORPUS_ALTERNATE_EMBED_MODEL);
  await expect(picked).toContainText(CORPUS_EMBED_MODEL);
  expect((await embedder.caller.connection.get({ connectionId: embedder.connectionId })).model).toBe(CORPUS_EMBED_MODEL);
});

test("cancelling the switch's confirm hands the turn to the pick waiting behind it", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const preview = holdServed();
  const embedder = await embedderRoot(stack);
  await pauseThen(embedder, changeModelWhilePaused);
  const backgroundSwitch = await mountEditor({ mount, page }, embedder, holdFirstPreview(preview));
  const own = page.getByRole("option", { name: CORPUS_EMBED_MODEL, exact: true });
  await expect(own).toBeVisible();
  await flip(backgroundSwitch);
  await preview.requested;
  // A pick on another control waits behind the switch's preview.
  await own.click();
  await expect(editsWaiting(page)).toHaveText(reindexWaitingText(2));
  preview.release();

  const confirm = rebuildConfirm(page);
  await expectModelMove(confirm, CORPUS_ALTERNATE_EMBED_MODEL);
  await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
  // The switch was not written; the pick behind it took its turn and landed.
  await expect.poll(async () => (await embedder.caller.connection.get({ connectionId: embedder.connectionId })).model).toBe(CORPUS_EMBED_MODEL);
  await expect(editsWaiting(page)).toHaveCount(0);
  // The switch is named for the model it now runs, the one the pick put back.
  const { label } = await embedder.caller.connection.get({ connectionId: embedder.connectionId });
  await expect(page.getByRole("switch", { name: allowBackgroundSwitchName({ label, model: CORPUS_EMBED_MODEL }), exact: true })).not.toBeChecked();
  expect((await embedder.caller.connection.get({ connectionId: embedder.connectionId })).allowBackground).toBe(false);
});

test("a save waiting its turn sends only the fields the user changed, so a protocol another writer set stays", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  const preview = holdServed();
  // The corpus's own text row, whose model list is the corpus provider's, so the second text model is offered.
  const corpus = await embedderRoot(stack);
  const text = (await corpus.caller.connection.list()).find((row) => row.model === CORPUS_TEXT_MODEL);
  if (text === undefined) {
    throw new Error("The corpus holds no text row");
  }
  const chat = { ...corpus, connectionId: text.id };
  const { caller, connectionId } = chat;
  await caller.connection.update({ connectionId, patch: { modelCheck: "listed" } });
  const before = await caller.connection.get({ connectionId });
  expect(before.api).toBe(CONNECTION_API_AUTO);
  const backgroundSwitch = await mountEditor({ mount, page }, chat, holdFirstPreview(preview));
  const second = page.getByRole("option", { name: SECOND_TEXT_MODEL, exact: true });
  await expect(second).toBeVisible();
  await flip(backgroundSwitch);
  await preview.requested;
  // The pick's save waits behind the switch's preview.
  await second.click();
  await expect(editsWaiting(page)).toHaveText(reindexWaitingText(2));
  // Another writer (a second tab) sets the protocol while both saves wait; neither edit touched it.
  await caller.connection.update({ connectionId, patch: { api: OTHER_WRITER_API } });
  preview.release();

  await expect(editsWaiting(page)).toHaveCount(0);
  const after = await caller.connection.get({ connectionId });
  expect(after.model).toBe(SECOND_TEXT_MODEL);
  expect(after.allowBackground).toBe(!before.allowBackground);
  expect(after.api).toBe(OTHER_WRITER_API);
});

test.describe("in the production shell", () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

  test("leaving the settings section while a chat connection's switch is checked still saves the switch, with no notice", async ({ mount, page }) => {
    await using stack = new AsyncDisposableStack();
    const preview = holdServed();
    const chat = await boundRoot(stack, "chat");
    const { caller, connectionId } = chat;
    const connection = await caller.connection.get({ connectionId });
    const backgroundSwitch = await mountShellEditor({ mount, page }, chat, holdFirstPreview(preview));
    await flip(backgroundSwitch);
    await preview.requested;

    // The section's body stays mounted but hidden while another section shows; the preview answers while it is hidden.
    await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.chats, exact: true }).click();
    preview.release();
    // A chat row is not the owner's embedder, so its switch moves nothing: it is saved like any autosave field.
    await expect.poll(async () => (await caller.connection.get({ connectionId })).allowBackground).toBe(!connection.allowBackground);
    const notice = droppedEditsNotice([backgroundStateLabel(!connection.allowBackground)], connectionSummary(connection));
    await expect(page.getByText(notice.title, { exact: true })).toHaveCount(0);
  });

  test("leaving the settings section while a switch's preview asks drops that edit with a notice that names it and reopens the connection", async ({
    mount,
    page,
  }) => {
    await using stack = new AsyncDisposableStack();
    const preview = holdServed();
    const embedder = await embedderRoot(stack);
    await pauseThen(embedder, changeModelWhilePaused);
    const { caller } = embedder;
    const connection = await caller.connection.get({ connectionId: embedder.connectionId });
    const backgroundSwitch = await mountShellEditor({ mount, page }, embedder, holdFirstPreview(preview));
    await flip(backgroundSwitch);
    await preview.requested;

    // The section's body stays mounted but hidden while another section shows; the preview answers while it is hidden.
    const rail = page.locator(".shell-rail");
    await rail.getByRole("button", { name: SECTION_LABELS.chats, exact: true }).click();
    const answered = page.waitForResponse((response) => response.url().includes("connection.embedSpaceChangePreview"));
    preview.release();
    await answered;
    // The notice names the dropped change and its connection, and its action is the way back to it.
    const notice = droppedEditsNotice([backgroundStateLabel(true)], connectionSummary(connection));
    await expect(page.getByText(notice.title, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: openConnectionName(connection), exact: true }).click();

    // The dropped edit wrote nothing, and the same edit made again asks its own preview.
    await expect(backgroundSwitch).toBeVisible();
    await expect(backgroundSwitch).not.toBeChecked();
    expect((await caller.connection.get({ connectionId: embedder.connectionId })).allowBackground).toBe(false);
    await flip(backgroundSwitch);
    const confirm = rebuildConfirm(page);
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
    await expect(backgroundSwitch).toBeChecked();
  });
});
