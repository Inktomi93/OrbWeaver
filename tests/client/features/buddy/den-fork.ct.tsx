// A session forked from a plugin, its upstream merge and a drawn familiar (D365), through the composed Den section over a real
// root. Fork starts a session from one of the caller's installs or a shipped example and opens it in the Den; a fork's Merge
// says the session is current, shows a clean merge's result, or waits on each conflicted file's choice and applies it. A
// familiar is drawn on the caller's own image model, scripted at its HTTP edge: a hatched familiar wears it at once, the
// hatch holds it as a pick, and a user with no image model sees why and where to bind one.
// @subject packages/client/src/features/buddy/surfaces/den-content-surface.tsx
// @subject packages/client/src/features/buddy/components/den-fork.tsx
// @subject packages/client/src/features/buddy/components/den-merge.tsx
// @subject packages/client/src/features/buddy/components/den-draw-pet.tsx

import { spawn } from "node:child_process";
import { MODEL_ROLES_DOOR } from "@orb/client/lib";
import { blobUrl } from "@orb/contracts/assets";
import { BUDDY_DRAWN_PETS_MAX, BUDDY_OWN_PET_PACK, BUDDY_PET_DEFAULT, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import { modelIdSchema } from "@orb/contracts/inference";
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
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { DEN_DEFAULT_PET_NAME, DEN_HATCH_ACTION, DEN_NO_SESSION_TITLE, HATCH_MODEL_LABEL, HATCH_PET_TABS_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import {
  CHANGE_PET_ACTION,
  CHANGE_PET_SUBMIT,
  DEN_FORK_ACTION,
  DEN_MERGE_ACTION,
  DRAW_PET_ACTION,
  DRAW_PET_FIELD,
  DRAW_PET_LIST_LABEL,
  DRAW_PET_NO_ROLE,
  DRAW_PET_OPEN_ROLES,
  DRAW_PET_OWN_TAB,
  DRAW_PET_WORN,
  denForkedFrom,
  denMergeCurrent,
  denMergeMerged,
  drawnPetLabel,
  FORK_DIALOG_TITLE,
  FORK_NAME_LABEL,
  FORK_SUBMIT,
  MERGE_BINARY_LINE,
  MERGE_CHOICE_WORDS,
  MERGE_CLOSE,
  MERGE_CONFLICTS_TITLE,
  MERGE_CURRENT_TITLE,
  MERGE_HANDED_HEADING,
  MERGE_MERGED_TITLE,
  MERGE_SUBMIT,
  mergeFileGroupName,
} from "#client/features/buddy/lib/fork-copy.ts";
import type { CorpusPlayback } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, serveDenDoors, sessionRow } from "./_buddy-world.ts";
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
const DESCRIPTION = "a moss-green owl with a lantern";
const DRAW_GAP_MS = 1000;
const PROCEDURES = [
  ...DEN_PROCEDURES,
  "buddy.hatch",
  "buddy.hatchModels",
  "buddy.feed",
  "buddy.forkPlugin",
  "buddy.examples",
  "buddy.mergeUpstream",
  "buddy.drawPet",
  "buddy.drawnPets",
  "buddy.setPet",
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
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: MODEL_LABEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  return connection.id;
}

/** The caller's own image connection at the scripted endpoint, bound to the Image generation role. */
async function bindImageRole(caller: Caller): Promise<void> {
  const image = await caller.connection.create({
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: IMAGE_MODEL,
    label: "Painter",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { context: { window: 32_000 }, output: { modalities: ["image"] } },
      features: { detectServer: false, images: "images-api" },
    },
  });
  await caller.connection.setBinding({ task: "generateImage", connectionId: image.id });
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

/** A second user of the root, not the one the page shows: what they make is never the viewer's. */
async function stranger(root: Harness): Promise<Buddy> {
  const { id } = await root.actor();
  return { caller: await root.internalCallerFor(id), principal: await root.principalFor(id) };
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
  await page.getByRole("button", { name: CHANGE_PET_ACTION, exact: true }).click();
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
  await current.getByRole("button", { name: MERGE_CLOSE, exact: true }).click();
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

/** The blob the pet's sheet is served under: the hash of the asset the companion names. */
async function sheetHash(caller: Caller, sheet: AssetId): Promise<string> {
  const [ref] = await caller.assets.resolveBlobRefs({ assetIds: [sheet] });
  if (ref === undefined) {
    throw new Error("the drawn sheet is not the caller's asset");
  }
  return ref.hash;
}

test("a hatched familiar wears the familiar its owner draws, and the Den plays the drawing", async ({ corpus, mount, page }) => {
  const images: Uint8Array[] = [];
  await using root = await forkHarness(images);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  await bindImageRole(buddy.caller);
  images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const dialog = await openDrawTab(page);
  await expect(dialog.getByRole("button", { name: DRAW_PET_ACTION, exact: true })).toBeDisabled();
  await dialog.getByRole("textbox", { name: DRAW_PET_FIELD, exact: true }).fill(DESCRIPTION);
  await dialog.getByRole("button", { name: DRAW_PET_ACTION, exact: true }).click();
  await expect(dialog.getByText(DRAW_PET_WORN, { exact: true })).toBeVisible();

  const { pet } = await buddy.caller.buddy.companion();
  if (pet.pack !== "own") {
    throw new Error("the familiar does not wear the drawing");
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toHaveCSS(
    "background-image",
    new RegExp(blobUrl(await sheetHash(buddy.caller, pet.sheetAssetId)).replaceAll("/", "\\/")),
  );
});

test("the hatch holds a drawn familiar as one more pick, and hatches with it when it is picked", async ({ corpus, mount, page }) => {
  const images: Uint8Array[] = [];
  await using root = await forkHarness(images);
  const buddy = await user(root, false);
  await buddyModel(buddy.caller);
  await bindImageRole(buddy.caller);
  images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("tablist", { name: HATCH_PET_TABS_NAME, exact: true }).getByRole("tab", { name: DRAW_PET_OWN_TAB, exact: true }).click();
  await page.getByRole("textbox", { name: DRAW_PET_FIELD, exact: true }).fill(DESCRIPTION);
  await page.getByRole("button", { name: DRAW_PET_ACTION, exact: true }).click();
  const drawing = page.getByRole("radio", { name: drawnPetLabel(1), exact: true });
  await expect(drawing).toBeVisible();
  await page.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: MODEL_LABEL }).click();
  await drawing.click();
  await expect(drawing).toBeChecked();
  await page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();

  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  const { pet } = await buddy.caller.buddy.companion();
  if (pet.pack !== "own") {
    throw new Error("the familiar hatched without the drawing");
  }
  // The drawing is the user's own asset, the one the hatch form named.
  expect(await sheetHash(buddy.caller, pet.sheetAssetId)).toMatch(/^[0-9a-f]+$/);
});

test("a drawn familiar left unpicked hatches the default creature", async ({ corpus, mount, page }) => {
  const images: Uint8Array[] = [];
  await using root = await forkHarness(images);
  const buddy = await user(root, false);
  await buddyModel(buddy.caller);
  await bindImageRole(buddy.caller);
  images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("tablist", { name: HATCH_PET_TABS_NAME, exact: true }).getByRole("tab", { name: DRAW_PET_OWN_TAB, exact: true }).click();
  await page.getByRole("textbox", { name: DRAW_PET_FIELD, exact: true }).fill(DESCRIPTION);
  await page.getByRole("button", { name: DRAW_PET_ACTION, exact: true }).click();
  await expect(page.getByRole("radio", { name: drawnPetLabel(1), exact: true })).not.toBeChecked();
  await page.getByRole("combobox", { name: HATCH_MODEL_LABEL, exact: true }).click();
  await page.getByRole("option", { name: MODEL_LABEL }).click();
  await page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();

  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  expect((await buddy.caller.buddy.companion()).pet).toMatchObject({ pack: BUDDY_PET_DEFAULT.pack, creature: BUDDY_PET_DEFAULT.creature });
});

test("Change your familiar saves a creature pick, and a drawing worn before it is replaced", async ({ corpus, mount, page }) => {
  const images: Uint8Array[] = [];
  await using root = await forkHarness(images);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  await bindImageRole(buddy.caller);
  images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const [pickedId, picked] = Object.entries(PACK.creatures).find(([id]) => id !== BUDDY_PET_DEFAULT.creature) ?? [];
  if (pickedId === undefined || picked === undefined) {
    throw new Error("the pack holds only the default creature");
  }
  await buddy.caller.buddy.drawPet({ description: DESCRIPTION });
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: CHANGE_PET_ACTION, exact: true }).click();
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

test("Change your familiar lists the user's own drawings and wears an earlier one again", async ({ corpus, mount, page }) => {
  const images: Uint8Array[] = [];
  await using root = await forkHarness(images);
  const buddy = await user(root, true);
  const other = await stranger(root);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  await bindImageRole(buddy.caller);
  await bindImageRole(other.caller);
  for (let draws = 0; draws < 3; draws += 1) {
    images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  }
  const earlier = await buddy.caller.buddy.drawPet({ description: DESCRIPTION });
  root.clock.advance(DRAW_GAP_MS);
  await buddy.caller.buddy.drawPet({ description: DESCRIPTION });
  await other.caller.buddy.drawPet({ description: DESCRIPTION });
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const dialog = await openDrawTab(page);
  const drawings = dialog.getByRole("radiogroup", { name: DRAW_PET_LIST_LABEL, exact: true });
  // Two drawings are the user's own; the third is another user's and never lists. The newest is worn.
  await expect(drawings.getByRole("radio")).toHaveCount(2);
  await expect(drawings.getByRole("radio", { name: drawnPetLabel(2), exact: true })).toBeChecked();
  await drawings.getByRole("radio", { name: drawnPetLabel(1), exact: true }).click();
  await dialog.getByRole("button", { name: CHANGE_PET_SUBMIT, exact: true }).click();

  await expect(dialog).toHaveCount(0);
  expect((await buddy.caller.buddy.companion()).pet).toStrictEqual(earlier);
});

test("a drawing keeps its number when older drawings have fallen off the list", async ({ corpus, mount, page }) => {
  const images: Uint8Array[] = [];
  await using root = await forkHarness(images);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  await bindImageRole(buddy.caller);
  const drawings = BUDDY_DRAWN_PETS_MAX + 1;
  for (let draws = 0; draws < drawings; draws += 1) {
    images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  }
  for (let draws = 0; draws < drawings; draws += 1) {
    await buddy.caller.buddy.drawPet({ description: DESCRIPTION });
    root.clock.advance(DRAW_GAP_MS);
  }
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const list = (await openDrawTab(page)).getByRole("radiogroup", { name: DRAW_PET_LIST_LABEL, exact: true });
  // The first drawing has fallen off, so the oldest tile is the second, and the newest is the last one drawn.
  await expect(list.getByRole("radio")).toHaveCount(BUDDY_DRAWN_PETS_MAX);
  await expect(list.getByRole("radio", { name: drawnPetLabel(drawings), exact: true })).toBeChecked();
  await expect(list.getByRole("radio", { name: drawnPetLabel(2), exact: true })).toBeVisible();
  await expect(list.getByRole("radio", { name: drawnPetLabel(1), exact: true })).toHaveCount(0);
});

test("with no Image generation model the draw waits, says why, and opens Model roles", async ({ corpus, mount, page }) => {
  await using root = await forkHarness([]);
  const buddy = await user(root, true);
  await buddy.caller.buddy.startSession({ name: SESSION_NAME });
  // The corpus owner draws on a model the corpus binds; the case is a user with none.
  await buddy.caller.connection.setBinding({ task: "generateImage", connectionId: null });
  expect((await buddy.caller.connection.listBindings()).find((view) => view.task === "generateImage")?.resolved ?? null).toBeNull();
  await serveDen(page, corpus, buddy.caller);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const dialog = await openDrawTab(page);
  const field = dialog.getByRole("textbox", { name: DRAW_PET_FIELD, exact: true });
  await field.fill(DESCRIPTION);
  const draw = dialog.getByRole("button", { name: DRAW_PET_ACTION, exact: true });
  await expect(draw).toBeDisabled();
  await expect(draw).toHaveAccessibleDescription(DRAW_PET_NO_ROLE);
  // The reason leads the form, so the user learns the draw cannot run before typing a description for it.
  const [reasonBox, fieldBox] = await Promise.all([dialog.getByText(DRAW_PET_NO_ROLE, { exact: true }).boundingBox(), field.boundingBox()]);
  expect(reasonBox?.y ?? Number.POSITIVE_INFINITY).toBeLessThan(fieldBox?.y ?? Number.NEGATIVE_INFINITY);
  await dialog.getByRole("button", { name: DRAW_PET_OPEN_ROLES, exact: true }).click();
  await expect(page.locator('[data-slot="config-target-readout"]')).toHaveAttribute(
    "data-config-target",
    [MODEL_ROLES_DOOR.group, MODEL_ROLES_DOOR.sub, ""].join("/"),
  );
  expect((await buddy.caller.buddy.companion()).pet).toMatchObject({ pack: BUDDY_PET_DEFAULT.pack });
});
