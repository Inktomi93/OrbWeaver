// A session forked from a plugin, its upstream merge and a drawn familiar (D365), through the composed Den section over a real
// root. Fork starts a session from one of the caller's installs or a shipped example and opens it in the Den; a fork's Merge
// says the session is current, shows a clean merge's result, or waits on each conflicted file's choice and applies it. A
// familiar is drawn on the caller's own image model, scripted at its HTTP edge: a hatched familiar wears it at once, the
// hatch holds it as a pick, and a user with no image model sees why and where to bind one.
// @subject packages/client/src/features/buddy/surfaces/den-content-surface.tsx
// @subject packages/client/src/features/buddy/components/den-fork.tsx
// @subject packages/client/src/features/buddy/components/den-merge.tsx
// @subject packages/client/src/features/buddy/components/den-hatch-run.tsx

import { spawn } from "node:child_process";
import { MODEL_ROLES_DOOR, MODEL_ROLES_OPEN_NAME } from "@orb/client/lib";
import { BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_GRID, BUDDY_PET_DEFAULT, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { AssetId, UserConnectionId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  makeAssetBytes,
  makePluginBundle,
  makeSizedImageBytes,
  SECRET_BOX_TEST_KEY,
  seedAsset,
} from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { HATCH_PET_TABS_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import {
  CHANGE_PET_ACTION,
  CHANGE_PET_SUBMIT,
  DEN_FORK_ACTION,
  DEN_MERGE_ACTION,
  DRAW_PET_OWN_TAB,
  denForkedFrom,
  denMergeCurrent,
  denMergeMerged,
  FORK_DIALOG_TITLE,
  FORK_NAME_LABEL,
  FORK_SUBMIT,
  MERGE_BINARY_LINE,
  MERGE_CHOICE_WORDS,
  MERGE_CONFLICTS_TITLE,
  MERGE_CURRENT_TITLE,
  MERGE_HANDED_HEADING,
  MERGE_MERGED_TITLE,
  MERGE_SUBMIT,
  mergeFileGroupName,
} from "#client/features/buddy/lib/fork-copy.ts";
import { HATCH_BRIEF_FIELD, HATCH_CANONICAL_DRAW, HATCH_IMAGE_NO_ROLE } from "#client/features/buddy/lib/hatch-run-copy.ts";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
import { LOCK } from "../../../server/domain/buddy/hatch-wire.ts";
import type { CorpusPlayback } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, openCareMenu, serveDenDoors, sessionRow } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const IMAGE_MODEL = modelIdSchema.parse("buddy-fork-image");
const PLUGIN_NAME = "Forked Charm";
const MODEL_LABEL = "Builder";
const SESSION_NAME = "scratch";
const PACK = BUDDY_PET_PACKS[BUDDY_PET_DEFAULT.pack];
const PLUGIN_SLUG = "forked-charm";
const UPSTREAM_V1 = "// v1\n";
const MINE = "// mine\n";
const THEIRS = "// theirs\n";
const ICON = "ui/assets/icon.png";
const PROCEDURES = [
  ...DEN_PROCEDURES,
  "buddy.hatch",
  "buddy.hatchModels",
  "buddy.feed",
  "buddy.forkPlugin",
  "buddy.examples",
  "buddy.mergeUpstream",
  "buddy.drawnPets",
  "buddy.setPet",
  // The own-drawing tab holds the hatch run beside the one-shot draw.
  "buddy.hatchRun",
  "assets.resolveBlobRefs",
  // Model roles, where a draw with no image model points.
  "credentials.list",
  "connection.providersAvailable",
] as const;

test.use({ viewport: { width: 1280, height: 900 } });

/** A root with the familiar switched on and the image model scripted at its HTTP edge: each picture it draws is the next of `images`. */
async function forkHarness(images: Uint8Array[]): Promise<Harness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, IMAGE_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images,
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createCorpusHarness(undefined, {
      pluginSpawn: spawn,
      providerFetch: provider.execute,
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

async function buddyModel(caller: Caller): Promise<UserConnectionId> {
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: MODEL_LABEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  return connection.id;
}

interface Buddy {
  readonly caller: Caller;
  readonly principal: Awaited<ReturnType<Harness["principalFor"]>>;
}

// The grant a run needs to keep the /work changes the cases make in a session.
const RUN_WRITE = "workspace-write" as const satisfies AgentAction;

/** One user of the root, hatched or not. */
async function user(root: Harness, hatched: boolean): Promise<Buddy> {
  const caller = await root.internalCallerFor(root.ownerId);
  if (hatched) {
    await caller.buddy.hatch({ grants: [RUN_WRITE], connectionId: await buddyModel(caller) });
  }
  return { caller, principal: await root.principalFor(root.ownerId) };
}

function charm(root: Harness, version: string, main: string, entries: Readonly<Record<string, Uint8Array>> = {}): Uint8Array {
  const manifest = pluginManifestSchema.parse({
    id: PLUGIN_SLUG,
    name: PLUGIN_NAME,
    version,
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "A plugin the familiar forks.",
    capabilities: [],
  });
  return makePluginBundle(manifest, main, root.clock.now(), entries);
}

async function installCharm(root: Harness, buddy: Buddy, main = UPSTREAM_V1): Promise<Awaited<ReturnType<Harness["services"]["plugin"]["install"]>>["id"]> {
  return (await root.services.plugin.install({ caller: buddy.principal, bundle: charm(root, "1.0.0", main), grant: [] })).id;
}

async function mainOf(root: Harness, buddy: Buddy, sessionId: Parameters<Caller["buddy"]["sessionFiles"]>[0]["sessionId"]): Promise<string> {
  const run = await root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId, script: `cat ${PLUGIN_MAIN_ENTRY}` });
  if (run.kind !== "finished") {
    throw new Error(`the run stopped: ${run.limit}: ${run.detail}`);
  }
  return run.stdout;
}

async function serveDen(page: Page, corpus: CorpusPlayback, caller: Caller, overrides: TrpcRoutes = {}): Promise<void> {
  await serveDenDoors({ page, corpus }, caller, PROCEDURES, overrides);
}

/** Change your familiar's dialog, on the tab where a familiar is drawn. */
async function openDrawTab(page: Page): Promise<ReturnType<Page["getByRole"]>> {
  await openCareMenu(page);
  await page.getByRole("menuitem", { name: CHANGE_PET_ACTION, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: CHANGE_PET_ACTION, exact: true });
  await dialog.getByRole("tablist", { name: HATCH_PET_TABS_NAME, exact: true }).getByRole("tab", { name: DRAW_PET_OWN_TAB, exact: true }).click();
  return dialog;
}

test("Fork a plugin from an install names the session, records the source, and opens the fork in the Den", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  await installCharm(root, buddy);
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: DEN_FORK_ACTION, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: FORK_DIALOG_TITLE, exact: true });
  // Nothing is picked, so Fork waits; picking the install names the session after it until the user types their own.
  await expect(dialog.getByRole("button", { name: FORK_SUBMIT, exact: true })).toBeDisabled();
  await dialog.getByRole("radio", { name: PLUGIN_NAME, exact: true }).click();
  const name = dialog.getByRole("textbox", { name: FORK_NAME_LABEL, exact: true });
  await expect(name).toHaveValue(PLUGIN_NAME);
  await name.fill("my charm");
  await dialog.getByRole("button", { name: FORK_SUBMIT, exact: true }).click();

  await expect(sessionRow(page, "my charm")).toHaveAttribute("aria-current", "true");
  await expect(page.getByText(denForkedFrom(PLUGIN_NAME, "1.0.0"), { exact: true })).toBeVisible();
  const forked = (await buddy.caller.buddy.listSessions()).find((session) => session.name === "my charm");
  expect(forked?.fork).toEqual({ sourceKind: "install", sourceName: PLUGIN_NAME, version: "1.0.0" });
  expect(forked === undefined ? null : await mainOf(root, buddy, forked.id)).toBe(UPSTREAM_V1);
});

test("Fork a plugin from a shipped example forks the example's source, and a session that is no fork offers no Merge", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  const [example] = await buddy.caller.buddy.examples();
  if (example === undefined) {
    throw new Error("the build ships no example");
  }
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  // The plain session has no upstream, so there is nothing to merge.
  await expect(sessionRow(page, SESSION_NAME)).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("button", { name: DEN_MERGE_ACTION, exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: DEN_FORK_ACTION, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: FORK_DIALOG_TITLE, exact: true });
  const shipped = dialog.getByRole("radio", { name: example.name, exact: true });
  // Every example is source code, so no row says it again: a row's note is for what tells it from the others.
  await expect(shipped).toHaveAccessibleDescription("");
  await shipped.click();
  await dialog.getByRole("button", { name: FORK_SUBMIT, exact: true }).click();

  await expect(sessionRow(page, example.name)).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("button", { name: DEN_MERGE_ACTION, exact: true })).toBeVisible();
  const forked = (await buddy.caller.buddy.listSessions()).find((session) => session.name === example.name);
  expect(forked?.fork).toMatchObject({ sourceKind: "showcase", sourceName: example.name });
});

test("Merge upstream says a current session is current, and shows the result of a clean merge", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  const pluginId = await installCharm(root, buddy);
  const session = await buddy.caller.buddy.forkPlugin({ name: "charm", source: { kind: "install", pluginId } });
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: DEN_MERGE_ACTION, exact: true }).click();
  const current = page.getByRole("dialog", { name: MERGE_CURRENT_TITLE, exact: true });
  await expect(current.getByText(denMergeCurrent(PLUGIN_NAME, "1.0.0"), { exact: true })).toBeVisible();
  await current.getByRole("button", { name: DIALOG_VERBS.done, exact: true }).click();
  await expect(current).toHaveCount(0);

  // Upstream moves on a file the fork never touched, so the merge needs no choice.
  await root.services.plugin.upgrade({ caller: buddy.principal, pluginId, bundle: charm(root, "1.1.0", THEIRS) });
  await page.getByRole("button", { name: DEN_MERGE_ACTION, exact: true }).click();
  const merged = page.getByRole("dialog", { name: MERGE_MERGED_TITLE, exact: true });
  await expect(merged.getByText(denMergeMerged(PLUGIN_NAME, "1.0.0", "1.1.0"), { exact: true })).toBeVisible();
  expect(await mainOf(root, buddy, session.id)).toBe(THEIRS);
});

async function conflictedFork(root: Harness, buddy: Buddy): Promise<Awaited<ReturnType<Caller["buddy"]["forkPlugin"]>>> {
  const pluginId = await installCharm(root, buddy);
  const session = await buddy.caller.buddy.forkPlugin({ name: "charm", source: { kind: "install", pluginId } });
  // The fork and upstream both change main.js.
  await root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: session.id, script: `printf '%s' '${MINE}' > ${PLUGIN_MAIN_ENTRY}` });
  await root.services.plugin.upgrade({ caller: buddy.principal, pluginId, bundle: charm(root, "1.1.0", THEIRS) });
  return session;
}

test("Merge upstream lists the files changed on both sides and applies the choice made for each", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  const session = await conflictedFork(root, buddy);
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: DEN_MERGE_ACTION, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: MERGE_CONFLICTS_TITLE, exact: true });
  await expect(dialog.getByRole("heading", { name: PLUGIN_MAIN_ENTRY, exact: true })).toBeVisible();
  // Each side's change is shown against the version both came from.
  await expect(dialog.locator('[data-diff="added"]', { hasText: MINE.trim() })).toBeVisible();
  await expect(dialog.locator('[data-diff="added"]', { hasText: THEIRS.trim() })).toBeVisible();
  await expect(dialog.locator('[data-diff="removed"]', { hasText: UPSTREAM_V1.trim() })).toHaveCount(2);
  const choices = dialog.getByRole("radiogroup", { name: mergeFileGroupName(PLUGIN_MAIN_ENTRY), exact: true });
  // Nothing is written until the user merges, and the file starts on keeping their own copy.
  await expect(choices.getByRole("radio", { name: MERGE_CHOICE_WORDS["keep-theirs"].label, exact: true })).toBeChecked();
  expect(await mainOf(root, buddy, session.id)).toBe(MINE);

  await choices.getByRole("radio", { name: MERGE_CHOICE_WORDS["take-upstream"].label, exact: true }).click();
  await dialog.getByRole("button", { name: MERGE_SUBMIT, exact: true }).click();

  await expect(
    page.getByRole("dialog", { name: MERGE_MERGED_TITLE, exact: true }).getByText(denMergeMerged(PLUGIN_NAME, "1.0.0", "1.1.0"), { exact: true }),
  ).toBeVisible();
  expect(await mainOf(root, buddy, session.id)).toBe(THEIRS);
});

test("a conflicted image shows no diff and cannot be handed to the familiar, but can be kept or taken", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  const icon = (): Uint8Array => makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset));
  const installed = await root.services.plugin.install({ caller: buddy.principal, bundle: charm(root, "1.0.0", UPSTREAM_V1, { [ICON]: icon() }), grant: [] });
  const session = await buddy.caller.buddy.forkPlugin({ name: SESSION_NAME, source: { kind: "install", pluginId: installed.id } });
  // The fork removes the image while upstream replaces it.
  await root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: session.id, script: `rm ${ICON}` });
  await root.services.plugin.upgrade({ caller: buddy.principal, pluginId: installed.id, bundle: charm(root, "1.1.0", UPSTREAM_V1, { [ICON]: icon() }) });
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: DEN_MERGE_ACTION, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: MERGE_CONFLICTS_TITLE, exact: true });
  await expect(dialog.getByRole("heading", { name: ICON, exact: true })).toBeVisible();
  await expect(dialog.getByText(MERGE_BINARY_LINE, { exact: true })).toBeVisible();
  const choices = dialog.getByRole("radiogroup", { name: mergeFileGroupName(ICON), exact: true });
  await expect(choices.getByRole("radio", { name: MERGE_CHOICE_WORDS["hand-to-buddy"].label, exact: true })).toBeDisabled();
  await expect(choices.getByRole("radio", { name: MERGE_CHOICE_WORDS["take-upstream"].label, exact: true })).toBeEnabled();
  await choices.getByRole("radio", { name: MERGE_CHOICE_WORDS["take-upstream"].label, exact: true }).click();
  await dialog.getByRole("button", { name: MERGE_SUBMIT, exact: true }).click();

  await expect(page.getByRole("dialog", { name: MERGE_MERGED_TITLE, exact: true })).toBeVisible();
  const listing = await root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: session.id, script: `ls ${ICON}` });
  expect(listing.kind === "finished" ? listing.stdout : "").toBe(`${ICON}\n`);
});

test("a conflicted file handed to the familiar is named, and lands in the session with both copies", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  const session = await conflictedFork(root, buddy);
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: DEN_MERGE_ACTION, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: MERGE_CONFLICTS_TITLE, exact: true });
  await dialog
    .getByRole("radiogroup", { name: mergeFileGroupName(PLUGIN_MAIN_ENTRY), exact: true })
    .getByRole("radio", { name: MERGE_CHOICE_WORDS["hand-to-buddy"].label, exact: true })
    .click();
  await dialog.getByRole("button", { name: MERGE_SUBMIT, exact: true }).click();

  const merged = page.getByRole("dialog", { name: MERGE_MERGED_TITLE, exact: true });
  await expect(merged.getByRole("heading", { name: MERGE_HANDED_HEADING, exact: true })).toBeVisible();
  await expect(merged.getByText(PLUGIN_MAIN_ENTRY, { exact: true })).toBeVisible();
  const file = await mainOf(root, buddy, session.id);
  expect(file).toContain(MINE.trim());
  expect(file).toContain(THEIRS.trim());
});

/** A picture of the user's own the size of the own-sheet pose grid, the one size a worn sheet may be. */
async function ownedSheet(root: Harness, buddy: Buddy): Promise<AssetId> {
  const grid = BUDDY_OWN_SHEET_GRID;
  const { stored } = await seedAsset(root, {
    automationDepth: 0,
    principal: buddy.principal,
    bytes: makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), grid.columns * grid.cellWidth, grid.rows * grid.cellHeight),
    kind: "generated",
    mime: "image/png",
  });
  return stored.assetId;
}

test("Change your familiar saves a creature pick, and a drawing worn before it is replaced", async ({ corpus, mount, page }) => {
  const images: Uint8Array[] = [];
  await using root = await forkHarness(images);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  const [pickedId, picked] = Object.entries(PACK.creatures).find(([id]) => id !== BUDDY_PET_DEFAULT.creature) ?? [];
  if (pickedId === undefined || picked === undefined) {
    throw new Error("the pack holds only the default creature");
  }
  await buddy.caller.buddy.setPet({ pet: { pack: BUDDY_OWN_PET_PACK, sheetAssetId: await ownedSheet(root, buddy) } });
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await openCareMenu(page);
  await page.getByRole("menuitem", { name: CHANGE_PET_ACTION, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: CHANGE_PET_ACTION, exact: true });
  const save = dialog.getByRole("button", { name: CHANGE_PET_SUBMIT, exact: true });
  // Nothing is picked that the familiar does not already wear, so there is nothing to save.
  await expect(save).toBeDisabled();
  await dialog.getByRole("tab", { name: picked.category, exact: true }).click();
  await dialog.getByRole("radio", { name: picked.name, exact: true }).click();
  // Nothing changes until Save: the drawing is still what the familiar wears.
  expect((await buddy.caller.buddy.companion()).pet.pack).toBe(BUDDY_OWN_PET_PACK);
  await expect(save).toBeEnabled();
  await save.click();

  await expect(dialog).toHaveCount(0);
  expect((await buddy.caller.buddy.companion()).pet).toMatchObject({ pack: BUDDY_PET_DEFAULT.pack, creature: pickedId });
});

test("with no Image generation model the hatch run says why before its fields, holds its picture, and opens Model roles", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  // The corpus owner draws on a model the corpus binds; the case is a user with none.
  await buddy.caller.connection.setBinding({ task: "generateImage", connectionId: null });
  expect((await buddy.caller.connection.listBindings()).find((view) => view.task === "generateImage")?.resolved ?? null).toBeNull();
  // Keeping the four lines costs nothing, so a run waits at its first picture.
  await buddy.caller.buddy.startHatch({ lock: LOCK, symmetric: false });
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const dialog = await openDrawTab(page);
  const draw = dialog.getByRole("button", { name: HATCH_CANONICAL_DRAW, exact: true });
  await expect(draw).toBeDisabled();
  await expect(draw).toHaveAccessibleDescription(HATCH_IMAGE_NO_ROLE);
  // The reason leads the run, so the user learns it cannot draw before writing a description for it.
  const field = dialog.getByRole("textbox", { name: HATCH_BRIEF_FIELD, exact: true });
  const [reasonBox, fieldBox] = await Promise.all([dialog.getByText(HATCH_IMAGE_NO_ROLE, { exact: true }).boundingBox(), field.boundingBox()]);
  expect(reasonBox?.y ?? Number.POSITIVE_INFINITY).toBeLessThan(fieldBox?.y ?? Number.NEGATIVE_INFINITY);
  await dialog.getByRole("button", { name: MODEL_ROLES_OPEN_NAME, exact: true }).click();
  await expect(page.locator('[data-slot="config-target-readout"]')).toHaveAttribute(
    "data-config-target",
    [MODEL_ROLES_DOOR.group, MODEL_ROLES_DOOR.sub, ""].join("/"),
  );
  expect((await buddy.caller.buddy.hatchRun())?.canonical ?? null).toBeNull();
});

test("with no Image generation model and no run begun, the hatch run is only the reason and the way to Model roles", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  await buddy.caller.connection.setBinding({ task: "generateImage", connectionId: null });
  expect(await buddy.caller.buddy.hatchRun()).toBeNull();
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const dialog = await openDrawTab(page);
  await expect(dialog.getByText(HATCH_IMAGE_NO_ROLE, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: MODEL_ROLES_OPEN_NAME, exact: true })).toBeVisible();
  // Nothing in the form can be used, so none of it is drawn.
  await expect(dialog.getByRole("textbox", { name: HATCH_BRIEF_FIELD, exact: true })).toHaveCount(0);
});
