// @subject packages/client/src/components/reindex-confirm.tsx
// A role pick the preview refuses is never answered with the confirm; its line stands under the role's row, below the
// picker and as wide as the row's notes, at every width, and the picker keeps its shape. A pick the user cancels at the
// confirm hands focus back to the picker. The confirm names what moves, or says the earlier facts were never recorded.

import { connectionSummary, EMBED_REFUSAL_SLOTS, REINDEX_CONFIRM_COPY, ROLE_ROWS_ORDERED } from "@orb/client/lib";
import type { UserConnection } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, embedLeafLabel, embedLeafReason } from "@orb/contracts/inference";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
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
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import type { Locator, PlaywrightTestArgs } from "@playwright/test";
import { VECTOR_WIDTH_FACT_NAME } from "#client/features/credentials/lib/credentials-names.ts";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
import type { ModelRolesStory } from "./_model-roles-stories.tsx";

const WIDTHS = {
  desktop: { hasTouch: false, isMobile: false, viewport: { width: 1280, height: 800 } },
  phone: { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
} as const;

for (const [width, device] of Object.entries(WIDTHS)) {
  test.describe(`on a ${width}`, () => {
    test.use(device);
    test("a width the new embedder cannot make is refused before a destructive confirmation, under the picker's row", async ({ mount, page }) => {
      const { before, after, line } = await refusedWidthPick({ mount, page });
      // The line stands below the picker's row, and the picker keeps the shape it had before the pick.
      expect(line.y).toBeGreaterThanOrEqual(after.y + after.height);
      expect(after.height).toBe(before.height);
      expect(after.width).toBe(before.width);
    });
  });
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Pick an embedder whose stated width it cannot make, prove the refusal wrote nothing, and return where the picker sat
 *  before the pick and after, and where the refusal line stands. */
async function refusedWidthPick({ mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">): Promise<{
  readonly before: Box;
  readonly after: Box;
  readonly line: Box;
}> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    structuredReplies: new Map(),
    chatText: (): never => {
      throw new Error("The embedding width preview must not request a chat completion");
    },
    images: [],
  });
  let atWidthProbe: (() => Promise<void>) | undefined;
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (atWidthProbe !== undefined && new URL(request.url).pathname.endsWith("/embeddings")) {
      await atWidthProbe();
    }
    return await provider.execute(request);
  };
  await using root = await createCorpusHarness(undefined, { providerFetch, startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const next = await caller.connection.create({
    label: "Width probe target",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_ALTERNATE_EMBED_MODEL,
    allowBackground: true,
    declared: { kind: "embedding", embedding: { dims: CORPUS_EMBEDDING_VECTOR.length + 1, mrl: false }, server: { detectServer: false } },
  });
  const previous = await caller.connection.listBindings();
  const routes = await routeTrpc(page, {
    ...createShellAmbientReads(root.corpus.wire, root.ownerId),
    ...serveCorpusProcedures(caller, [
      "sessions.me",
      "search.spaceStatus",
      "workloads.list",
      "connection.list",
      "connection.listBindings",
      "connection.providersAvailable",
      "preset.list",
      "connection.embedSpaceChangePreview",
      "connection.setBinding",
    ]),
  });
  await mount<typeof ModelRolesStory>("tests/client/features/credentials/components/_model-roles-stories/ModelRolesStory", {});
  const role = ROLE_ROWS_ORDERED.find((row) => row.task === "embed");
  if (role === undefined) {
    throw new Error("The role picker has no text embedding role");
  }
  const picker = page.getByRole("group", { name: role.heading, exact: true }).getByRole("combobox");
  const shape = await picker.boundingBox();
  await picker.click();
  await page.getByRole("option", { name: connectionSummary(next), exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: REINDEX_CONFIRM_COPY.title });
  // The one embedder refusal line, marked with its kind, names the pick it refused and the fact that refused it.
  const refusal = page.locator(`[role="alert"][data-refusal="${EMBED_REFUSAL_SLOTS.width}"]`);
  await expect(confirm.or(refusal)).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(refusal).toContainText(next.label);
  await expect(refusal).toContainText(VECTOR_WIDTH_FACT_NAME);
  const [line, pickerAfter] = await Promise.all([refusal.boundingBox(), picker.boundingBox()]);
  if (shape === null || line === null || pickerAfter === null) {
    throw new Error("The picker and the refusal line must be drawn");
  }
  expect(routes.count("connection.setBinding")).toBe(0);
  // A refusal leaves every binding and what it resolves to alone; the facts beside a capability may since have recorded
  // a catalog read, which moves no value.
  const boundTo = (rows: typeof previous): readonly unknown[] =>
    rows.map(({ task, binding, resolved, unavailableCause }) => ({ task, binding, capability: resolved?.capability ?? null, unavailableCause }));
  expect(boundTo(await caller.connection.listBindings())).toEqual(boundTo(previous));

  const boundId = previous.find((binding) => binding.task === "embed")?.binding?.connectionId;
  if (boundId === null || boundId === undefined) {
    throw new Error("The corpus has no bound text encoder to preview");
  }
  const stored = await caller.connection.get({ connectionId: boundId });
  const observed: (typeof stored.declared)[] = [];
  atWidthProbe = async (): Promise<void> => {
    observed.push((await caller.connection.get({ connectionId: boundId })).declared);
  };
  const update = await caller.connection.embedSpaceChangePreview({
    change: { kind: "update", connectionId: boundId, patch: { declared: next.declared } },
  });
  expect(update.refusal).toMatchObject({ kind: "width", stated: CORPUS_EMBEDDING_VECTOR.length + 1, measured: CORPUS_EMBEDDING_VECTOR.length });
  expect(observed.length).toBeGreaterThan(0);
  for (const declared of observed) {
    expect(declared).toEqual(stored.declared);
  }
  expect(await caller.connection.get({ connectionId: boundId })).toEqual(stored);
  return { before: shape, after: pickerAfter, line };
}

type CorpusRoot = Awaited<ReturnType<typeof createCorpusHarness>>;

/** Pick another embedder on the corpus and read the confirm that asks before it rebuilds the index. */
async function confirmAfterPicking(
  { mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">,
  choose: (root: CorpusRoot) => Promise<string>,
  check: (confirm: Locator) => Promise<void>,
): Promise<void> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    structuredReplies: new Map(),
    chatText: (): never => {
      throw new Error("The embedding preview must not request a chat completion");
    },
    images: [],
  });
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const picked = await choose(root);
  await routeTrpc(page, {
    ...createShellAmbientReads(root.corpus.wire, root.ownerId),
    ...serveCorpusProcedures(caller, [
      "sessions.me",
      "search.spaceStatus",
      "workloads.list",
      "connection.list",
      "connection.listBindings",
      "connection.providersAvailable",
      "preset.list",
      "connection.embedSpaceChangePreview",
      "connection.setBinding",
    ]),
  });
  await mount<typeof ModelRolesStory>("tests/client/features/credentials/components/_model-roles-stories/ModelRolesStory", {});
  const role = ROLE_ROWS_ORDERED.find((row) => row.task === "embed");
  if (role === undefined) {
    throw new Error("The role picker has no text embedding role");
  }
  await page.getByRole("group", { name: role.heading, exact: true }).getByRole("combobox").click();
  await page.getByRole("option", { name: picked, exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: REINDEX_CONFIRM_COPY.title });
  await expect(confirm).toBeVisible();
  await check(confirm);
}

/** A same-width embedder serving the corpus's other model. */
async function createOtherModel(root: CorpusRoot): Promise<UserConnection> {
  const caller = await root.internalCallerFor(root.ownerId);
  return await caller.connection.create({
    label: "Same width, other model",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_ALTERNATE_EMBED_MODEL,
    allowBackground: true,
    declared: { kind: "embedding", embedding: { dims: CORPUS_EMBEDDING_VECTOR.length, mrl: false }, server: { detectServer: false } },
  });
}

// A database from before migration 0062 holds generations that recorded no facts; the corpus's own records them.
test("an earlier generation that recorded no facts says so and names nothing", async ({ mount, page }) => {
  await confirmAfterPicking(
    { mount, page },
    async (root) => {
      await plantFactlessEmbedGenerations(root, root.ownerId);
      return connectionSummary(await createOtherModel(root));
    },
    async (confirm) => {
      await expect(confirm).toContainText(REINDEX_CONFIRM_COPY.notRecorded);
      // Neither model is named: the earlier one was never recorded, so nothing is compared.
      await expect(confirm.getByRole("paragraph")).not.toContainText(CORPUS_EMBED_MODEL);
    },
  );
});

// Moving the library once through the real verbs mints a generation that records its facts; moving back names the model.
test("a generation minted now records its facts, so moving off it names the model fact, what it was and why it matters", async ({ mount, page }) => {
  await confirmAfterPicking(
    { mount, page },
    async (root) => {
      const caller = await root.internalCallerFor(root.ownerId);
      const original = (await caller.connection.listBindings()).find((binding) => binding.task === "embed")?.binding?.connectionId;
      if (original === null || original === undefined) {
        throw new Error("The corpus has no bound text encoder");
      }
      const originalSummary = connectionSummary(await caller.connection.get({ connectionId: original }));
      const other = await createOtherModel(root);
      await caller.connection.setBinding({ task: "embed", connectionId: other.id });
      await root.app.embeddings.syncTargetGenerations(root.ownerId);
      // The move purged the old index; the rebuild it queued refills it, so the next change has something to rebuild.
      const admitted = await caller.workloads.start({ input: { kind: "index", params: { source: "text", force: true } }, mode: "singular" });
      await root.runAdmittedWorkload?.(admitted.id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
      return originalSummary;
    },
    async (confirm) => {
      await expect(confirm.getByRole("paragraph")).toContainText(
        new RegExp(`${RegExp.escape(CORPUS_ALTERNATE_EMBED_MODEL)} .*${RegExp.escape(CORPUS_EMBED_MODEL)}`, "u"),
      );
      await expect(confirm).not.toContainText(REINDEX_CONFIRM_COPY.notRecorded);
    },
  );
});

// The same model served at another precision: no model fact moves, and the confirm names the capability leaf that did.
test("a generation minted now names a moved capability leaf, not the model, with the reason it moves a vector", async ({ mount, page }) => {
  await confirmAfterPicking(
    { mount, page },
    async (root) => {
      const caller = await root.internalCallerFor(root.ownerId);
      await root.app.embeddings.syncTargetGenerations(root.ownerId);
      const original = (await caller.connection.listBindings()).find((binding) => binding.task === "embed")?.binding?.connectionId;
      if (original === null || original === undefined) {
        throw new Error("The corpus has no bound text encoder");
      }
      const bound = await caller.connection.get({ connectionId: original });
      const quantised = await caller.connection.create({
        label: "Same model, q8",
        providerId: CUSTOM_OPENAI_PROVIDER_ID,
        credentialId: null,
        baseUrl: CORPUS_PROVIDER_ENDPOINT,
        model: bound.model,
        allowBackground: true,
        declared: { kind: "embedding", embedding: { dims: CORPUS_EMBEDDING_VECTOR.length, mrl: false, dtype: "q8" }, server: { detectServer: false } },
      });
      return connectionSummary(quantised);
    },
    async (confirm) => {
      const description = confirm.getByRole("paragraph");
      await expect(description).toContainText(new RegExp(`${RegExp.escape(embedLeafLabel("dtype") ?? "")} .*q8`, "iu"));
      await expect(description).toContainText(new RegExp(RegExp.escape(embedLeafReason("dtype") ?? ""), "iu"));
      await expect(description).not.toContainText(CORPUS_EMBED_MODEL);
    },
  );
});

test("a refused pick's line goes once a later pick on the same role lands", async ({ mount, page }) => {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    structuredReplies: new Map(),
    chatText: (): never => {
      throw new Error("The embedding preview must not request a chat completion");
    },
    images: [],
  });
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const unmakeable = await caller.connection.create({
    label: "Width it cannot make",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_ALTERNATE_EMBED_MODEL,
    allowBackground: true,
    declared: { kind: "embedding", embedding: { dims: CORPUS_EMBEDDING_VECTOR.length + 1, mrl: false }, server: { detectServer: false } },
  });
  const other = await createOtherModel(root);
  await routeTrpc(page, {
    ...createShellAmbientReads(root.corpus.wire, root.ownerId),
    ...serveCorpusProcedures(caller, [
      "sessions.me",
      "search.spaceStatus",
      "workloads.list",
      "connection.list",
      "connection.listBindings",
      "connection.providersAvailable",
      "preset.list",
      "connection.embedSpaceChangePreview",
      "connection.setBinding",
    ]),
  });
  await mount<typeof ModelRolesStory>("tests/client/features/credentials/components/_model-roles-stories/ModelRolesStory", {});
  const role = ROLE_ROWS_ORDERED.find((row) => row.task === "embed");
  if (role === undefined) {
    throw new Error("The role picker has no text embedding role");
  }
  const picker = page.getByRole("group", { name: role.heading, exact: true }).getByRole("combobox");
  await picker.click();
  await page.getByRole("option", { name: connectionSummary(unmakeable), exact: true }).click();
  const refusal = page.locator(`[role="alert"][data-refusal="${EMBED_REFUSAL_SLOTS.width}"]`);
  await expect(refusal).toContainText(unmakeable.label);

  await picker.click();
  await page.getByRole("option", { name: connectionSummary(other), exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: REINDEX_CONFIRM_COPY.title });
  await confirm.getByRole("button", { name: REINDEX_CONFIRM_COPY.confirmLabel, exact: true }).click();
  // Control: the later pick landed, and the picker shows it.
  await expect(confirm).toHaveCount(0);
  await expect(picker).toHaveText(connectionSummary(other));
  await expect.poll(async () => (await caller.connection.listBindings()).find((binding) => binding.task === "embed")?.binding?.connectionId).toBe(other.id);
  await expect(refusal).toHaveCount(0);
});

test("cancelling a role pick's confirm hands focus back to the picker", async ({ mount, page }) => {
  await confirmAfterPicking(
    { mount, page },
    async (root) => connectionSummary(await createOtherModel(root)),
    async (confirm) => {
      await confirm.getByRole("button", { name: DIALOG_VERBS.cancel, exact: true }).click();
      await expect(confirm).toHaveCount(0);
      const role = ROLE_ROWS_ORDERED.find((row) => row.task === "embed");
      await expect(page.getByRole("group", { name: role?.heading ?? "", exact: true }).getByRole("combobox")).toBeFocused();
    },
  );
});
