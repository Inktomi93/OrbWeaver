// @subject packages/client/src/features/credentials/components/connection-explain.tsx
// The connection page's read-only block is the resolver's own answer: it names the value a turn would send for the
// selected task with the source that decided it, and states the size of a guess. A declared window and a catalog
// window therefore read different source words. Behind a disclosure it walks every fact of every kind, the winner with
// its evidence and every attempt it beat.

import { connectionSummary, tokens } from "@orb/client/lib";
import { builtinProvider, GENERATION_FLOOR, leafIdOf, providerIdSchema } from "@orb/contracts/inference";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { EXPLAIN_ROWS } from "#client/features/credentials/lib/connection-explain-model.ts";
import {
  CONNECTION_EXPLAIN_ASSUMED,
  CONNECTION_EXPLAIN_GUESSED_WINDOW,
  CONNECTION_EXPLAIN_LABEL,
  CONNECTION_EXPLAIN_LEAVES_NAME,
  CONNECTION_EXPLAIN_SOURCES,
  connectionExplainGuessedOutput,
} from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const GUESSED_OUTPUT = connectionExplainGuessedOutput(tokens(GENERATION_FLOOR.output.maxTokens.max));
const SERVED = [
  "sessions.me",
  "settings.getUserSettings",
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

const LOCAL_MODEL = "own-explain-model";
const DECLARED_WINDOW = 32_768;
const HOSTED_MODEL = "vendor/explain-model";
const HOSTED_WINDOW = 750_000;
// A model only the router's catalog describes, served on a direct route that states no window for it.
const SIBLING_MODEL = "deepseek-v9-pro";
const SIBLING_WINDOW = 640_000;

/** The local server's list states no window; the hosted catalog states one. Every other path is the local list. */
function wire(): typeof fetch {
  const hosted = builtinProvider(providerIdSchema.parse("openrouter"));
  if (hosted?.baseUrl === undefined) {
    throw new Error("the explain CT needs the hosted OpenRouter row");
  }
  const origin = new URL(hosted.baseUrl).origin;
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    if (url.origin === origin) {
      return Promise.resolve(
        Response.json({
          object: "list",
          data: url.searchParams.has("output_modalities")
            ? []
            : [
                {
                  id: HOSTED_MODEL,
                  name: "Explain witness",
                  ["context_length"]: HOSTED_WINDOW,
                  architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
                  pricing: { prompt: "0.000001", completion: "0.000002" },
                  ["supported_parameters"]: ["temperature"],
                },
                {
                  id: `deepseek/${SIBLING_MODEL}`,
                  name: "Sibling witness",
                  ["context_length"]: SIBLING_WINDOW,
                  architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
                  pricing: { prompt: "0.000001", completion: "0.000002" },
                  ["supported_parameters"]: ["temperature"],
                },
              ],
        }),
      );
    }
    return Promise.resolve(Response.json({ object: "list", data: [{ id: LOCAL_MODEL }] }));
  };
}

async function openConnection(page: Page, summary: string): Promise<void> {
  const row = page.getByRole("button", { name: summary, exact: true });
  await row.focus();
  await row.press("Enter");
  await expect(page.locator('[data-slot="connection-explain"]')).toBeVisible();
}

test("the block names the task and each fact's source, and a declared window reads differently from a catalog window", async ({ mount, page }) => {
  const providerFetch = wire();
  await using root = await createServerHarness({
    secretBoxKey: Buffer.alloc(32, 17),
    startJobs: false,
    providerFetch,
    networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  const declaredRow = await caller.connection.create({
    providerId: "vllm",
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: LOCAL_MODEL,
    label: "Own vLLM box",
    declared: { kind: "generation", features: { detectServer: false }, generation: { context: { window: DECLARED_WINDOW } } },
  });
  const hostedCredential = await caller.credentials.add({ provider: "openrouter", key: "synthetic-explain-key" });
  const hostedRow = await caller.connection.create({
    providerId: "openrouter",
    credentialId: hostedCredential.id,
    baseUrl: null,
    model: HOSTED_MODEL,
    label: "Hosted explain row",
  });
  await caller.connection.update({ connectionId: hostedRow.id, patch: { modelCheck: "listed" } });
  const declaredSummary = connectionSummary(await caller.connection.get({ connectionId: declaredRow.id }));
  const hostedSummary = connectionSummary(await caller.connection.get({ connectionId: hostedRow.id }));
  await routeTrpc(page, serveCorpusProcedures(caller, SERVED));

  // A window declared on the row: the block names the declaration, not the floor under it, and the guessed reply
  // cap states the size we assume.
  await mount<typeof ConnectionsListStory>(STORY, {});
  await openConnection(page, declaredSummary);
  const declaredBlock = page.locator('[data-slot="connection-explain"]');
  await expect(declaredBlock.getByText(CONNECTION_EXPLAIN_LABEL, { exact: true })).toBeVisible();
  const declaredWindow = declaredBlock.locator('[data-fact="window"]');
  await expect(declaredWindow.getByText("32,768 tokens", { exact: true })).toBeVisible();
  await expect(declaredWindow.locator('[data-slot="connection-explain-source"]')).toHaveText(CONNECTION_EXPLAIN_SOURCES.declared);
  await expect(declaredBlock.locator('[data-fact="maxOutput"]').getByText(GUESSED_OUTPUT, { exact: true })).toBeVisible();
  for (const fact of EXPLAIN_ROWS.filter((candidate) => candidate !== "window" && candidate !== "maxOutput")) {
    await expect(declaredBlock.locator(`[data-fact="${fact}"] [data-slot="connection-explain-source"]`)).not.toBeEmpty();
  }

  // The same block on a hosted row whose model list states the window: the source words differ.
  await mount<typeof ConnectionsListStory>(STORY, {});
  await openConnection(page, hostedSummary);
  const hostedWindow = page.locator('[data-fact="window"]');
  await expect(hostedWindow.getByText("750,000 tokens", { exact: true })).toBeVisible();
  await expect(hostedWindow.locator('[data-slot="connection-explain-source"]')).toHaveText(CONNECTION_EXPLAIN_SOURCES.advertised);
  expect(CONNECTION_EXPLAIN_SOURCES.declared).not.toBe(CONNECTION_EXPLAIN_SOURCES.advertised);
});

test("a window only the router's catalog states reads as the same model's listing on another route", async ({ mount, page }) => {
  const providerFetch = wire();
  await using root = await createServerHarness({
    secretBoxKey: Buffer.alloc(32, 17),
    startJobs: false,
    providerFetch,
    networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  // A router connection's read persists the router's catalog, which a direct route then reads as its sibling.
  const routerCredential = await caller.credentials.add({ provider: "openrouter", key: "synthetic-explain-key" });
  const routerRow = await caller.connection.create({ providerId: "openrouter", credentialId: routerCredential.id, baseUrl: null, model: HOSTED_MODEL });
  await caller.connection.capabilities({ reach: "full", connectionId: routerRow.id });
  const directCredential = await caller.credentials.add({ provider: "deepseek", key: "synthetic-sibling-key" });
  const directRow = await caller.connection.create({
    providerId: "deepseek",
    credentialId: directCredential.id,
    baseUrl: null,
    model: SIBLING_MODEL,
    label: "Direct sibling row",
  });
  const directSummary = connectionSummary(await caller.connection.get({ connectionId: directRow.id }));
  await routeTrpc(page, serveCorpusProcedures(caller, SERVED));

  await mount<typeof ConnectionsListStory>(STORY, {});
  await openConnection(page, directSummary);
  const window = page.locator('[data-slot="connection-explain"] [data-fact="window"]');
  await expect(window.getByText(tokens(SIBLING_WINDOW), { exact: true })).toBeVisible();
  await expect(window.locator('[data-slot="connection-explain-source"]')).toHaveText(CONNECTION_EXPLAIN_SOURCES["sibling-route"]);
});

const WIDTHS = [
  { label: "phone", viewport: { width: 390, height: 844 }, touch: true },
  { label: "desktop", viewport: { width: 1280, height: 1000 }, touch: false },
] as const;

for (const { label, viewport, touch } of WIDTHS) {
  test.describe(`at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    // The connection has no preset to read, so it says the window is a guess a chat's preset replaces, and names the
    // number only for a chat with none set. The control: a declared window carries no guess note.
    test("a guessed window says a chat preset's Max context replaces it", async ({ mount, page }) => {
      const providerFetch = wire();
      await using root = await createServerHarness({
        secretBoxKey: Buffer.alloc(32, 17),
        startJobs: false,
        providerFetch,
        networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      });
      const caller = await root.internalCallerFor(root.ownerId);
      const guessed = await caller.connection.create({
        providerId: "vllm",
        credentialId: null,
        baseUrl: "http://127.0.0.1:8000/v1",
        model: LOCAL_MODEL,
        label: "Unstated vLLM box",
        declared: { kind: "generation", features: { detectServer: false } },
      });
      const declared = await caller.connection.create({
        providerId: "vllm",
        credentialId: null,
        baseUrl: "http://127.0.0.1:8000/v1",
        model: LOCAL_MODEL,
        label: "Stated vLLM box",
        declared: { kind: "generation", features: { detectServer: false }, generation: { context: { window: DECLARED_WINDOW } } },
      });
      await routeTrpc(page, serveCorpusProcedures(caller, SERVED));

      await mount<typeof ConnectionsListStory>(STORY, {});
      await openConnection(page, connectionSummary(await caller.connection.get({ connectionId: guessed.id })));
      const note = page.locator('[data-slot="connection-explain"] [data-fact="window"]').getByText(CONNECTION_EXPLAIN_GUESSED_WINDOW, { exact: true });
      await expect(note).toBeVisible();
      // The thinking row of a guessed model says it is a guess too, beside its source.
      const thinking = page.locator('[data-slot="connection-explain"] [data-fact="reasoning"]');
      await expect(thinking.getByText(CONNECTION_EXPLAIN_ASSUMED, { exact: true })).toBeVisible();
      const box = await note.boundingBox();
      expect((box?.x ?? Number.POSITIVE_INFINITY) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);

      await mount<typeof ConnectionsListStory>(STORY, {});
      await openConnection(page, connectionSummary(await caller.connection.get({ connectionId: declared.id })));
      const stated = page.locator('[data-slot="connection-explain"] [data-fact="window"]');
      await expect(stated.getByText(tokens(DECLARED_WINDOW), { exact: true })).toBeVisible();
      await expect(stated.getByText(CONNECTION_EXPLAIN_GUESSED_WINDOW, { exact: true })).toHaveCount(0);
    });
  });
}

/** Open the walk. The editor scrolls inside its own pane, so the trigger is reached by keyboard, as a row is. */
async function openLeaves(block: Locator): Promise<void> {
  const trigger = block.getByRole("button", { name: CONNECTION_EXPLAIN_LEAVES_NAME, exact: true });
  await trigger.focus();
  await trigger.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
}

for (const { label, viewport, touch } of WIDTHS) {
  test.describe(`every fact at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    // The disclosure walks every fact: the winner with its evidence and the attempts it beat. A window only the router's
    // catalog states wins over the floor's guess, and the catalog snapshot names where it can be checked.
    test("a fact lists the source that decided it with its evidence, and the guess it beat", async ({ mount, page }) => {
      const providerFetch = wire();
      await using root = await createServerHarness({
        secretBoxKey: Buffer.alloc(32, 17),
        startJobs: false,
        providerFetch,
        networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      });
      const caller = await root.internalCallerFor(root.ownerId);
      const routerCredential = await caller.credentials.add({ provider: "openrouter", key: "synthetic-explain-key" });
      const routerRow = await caller.connection.create({ providerId: "openrouter", credentialId: routerCredential.id, baseUrl: null, model: HOSTED_MODEL });
      await caller.connection.capabilities({ reach: "full", connectionId: routerRow.id });
      const directCredential = await caller.credentials.add({ provider: "deepseek", key: "synthetic-sibling-key" });
      const directRow = await caller.connection.create({ providerId: "deepseek", credentialId: directCredential.id, baseUrl: null, model: SIBLING_MODEL });
      await routeTrpc(page, serveCorpusProcedures(caller, SERVED));

      await mount<typeof ConnectionsListStory>(STORY, {});
      await openConnection(page, connectionSummary(await caller.connection.get({ connectionId: directRow.id })));
      const block = page.locator('[data-slot="connection-explain"]');
      await openLeaves(block);
      const window = block.locator(`[data-slot="connection-explain-leaf"][data-fact="${leafIdOf({ keys: ["context", "window"] })}"]`);
      await expect(window).toBeVisible();
      const winner = window.locator('[data-slot="connection-explain-attempt"][data-won="true"]');
      await expect(winner).toHaveCount(1);
      await expect(winner).toContainText(CONNECTION_EXPLAIN_SOURCES["sibling-route"]);
      await expect(winner.locator('[data-slot="connection-explain-cite"]')).not.toBeEmpty();
      await expect(window.locator('[data-slot="connection-explain-attempt"][data-won="false"]').first()).toContainText(
        CONNECTION_EXPLAIN_SOURCES["kind-floor"],
      );
      const box = await window.boundingBox();
      expect((box?.x ?? Number.POSITIVE_INFINITY) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
    });

    // A connection that runs no turn still has facts: an embedder's and a reranker's are walked the same way.
    for (const kind of ["embedding", "rerank"] as const) {
      test(`a ${kind} connection explains every fact`, async ({ mount, page }) => {
        const providerFetch = wire();
        await using root = await createServerHarness({
          secretBoxKey: Buffer.alloc(32, 17),
          startJobs: false,
          providerFetch,
          networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
        });
        const caller = await root.internalCallerFor(root.ownerId);
        const row = await caller.connection.create({
          providerId: "vllm",
          credentialId: null,
          baseUrl: "http://127.0.0.1:8000/v1",
          model: LOCAL_MODEL,
          label: `Own ${kind} box`,
          allowBackground: true,
          declared: { kind, features: { detectServer: false } },
        });
        await routeTrpc(page, serveCorpusProcedures(caller, SERVED));

        await mount<typeof ConnectionsListStory>(STORY, {});
        await openConnection(page, connectionSummary(await caller.connection.get({ connectionId: row.id })));
        const block = page.locator('[data-slot="connection-explain"]');
        await openLeaves(block);
        const window = block.locator(`[data-slot="connection-explain-leaf"][data-fact="${leafIdOf({ keys: ["maxInputTokens"] })}"]`);
        await expect(window.locator('[data-slot="connection-explain-attempt"][data-won="true"]')).toHaveCount(1);
        // A turn's summary rows describe a generation turn only.
        await expect(block.locator('[data-slot="connection-explain-row"]')).toHaveCount(0);
      });
    }
  });
}
