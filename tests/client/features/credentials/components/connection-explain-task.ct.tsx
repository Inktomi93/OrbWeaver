// @subject packages/client/src/features/credentials/components/connection-editor.tsx
// The explain block and the Advanced rows read one explanation: the one for the task the block's picker names. Switching
// the picker moves both, so a fact never names one source in the block and another in its row. The tier stays open across
// the switch: the picker names the pick at once, and the editor keeps the previous facts, marked busy, until the new
// answer lands. A task already read swaps with no skeleton and no change in the block's height.

import { factRowId, PROVIDER_TASK_LABELS, TOKEN_COUNT_WORDS } from "@orb/client/lib";
import type { CapabilityExplanation, Task } from "@orb/contracts/inference";
import { builtinProvider, capabilityFactsSchema, OPENROUTER_PROVIDER_ID, providerIdSchema, sameKeys } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { CONNECTION_EDITOR_TIER_TITLES, CONNECTION_EXPLAIN_SOURCES, CONNECTION_EXPLAIN_TASK_NAME } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
// The reply cap is an Advanced row and the samplers a block row; the per-task answer moves both, so the block and the rows are told apart from a read of the wrong task.
const PICKED_FACTS = [["output", "maxTokens"], ["sampling"]] as const;
const SERVED = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.update",
  "connection.embedSpaceChangePreview",
] as const;
const LABEL = "Hosted explain row";
const MODEL = "vendor/explain-task-model";
const OPENING_TASK: Task = "chat";
const PICKED_TASK: Task = "summarize";
const OUTPUT_ROW = factRowId(["generation", "output", "maxTokens", "max"]);

/** The router's list: one chat row that states its reply cap, so the opening explanation names the list as its source. */
function routerWire(): typeof fetch {
  const router = builtinProvider(providerIdSchema.parse(OPENROUTER_PROVIDER_ID));
  if (router?.baseUrl === undefined) {
    throw new Error("the explain-task CT needs the hosted OpenRouter row");
  }
  const origin = new URL(router.baseUrl).origin;
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    const rows = [
      {
        id: MODEL,
        name: "Explain task witness",
        ["context_length"]: 128_000,
        ["top_provider"]: { ["max_completion_tokens"]: 8192 },
        architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
        pricing: { prompt: "0.000001", completion: "0.000002" },
        ["supported_parameters"]: ["temperature"],
      },
    ];
    return Promise.resolve(Response.json({ object: "list", data: url.origin === origin && !url.searchParams.has("output_modalities") ? rows : [] }));
  };
}

/** The server's own explanation, except that a task other than the opening one reads its reply cap and samplers as declared. A real row
 *  explains every generation task from the same sources, so this is the one place a task's answer is made to differ: only
 *  then can a row that read the wrong task's answer be told from one that read the picked task's. */
function explainedPerTask(explanation: CapabilityExplanation, task: Task): CapabilityExplanation {
  if (task === OPENING_TASK) {
    return explanation;
  }
  const { facts } = explanation;
  if (facts.kind !== "generation") {
    return explanation;
  }
  const leaves = facts.leaves.map((leaf) => {
    if (!PICKED_FACTS.some((keys) => sameKeys(leaf.keys, keys))) {
      return leaf;
    }
    const decided = leaf.attempts.at(-1);
    return decided === undefined ? leaf : { ...leaf, attempts: [...leaf.attempts.slice(0, -1), { ...decided, source: "declared" as const }] };
  });
  return { ...explanation, facts: capabilityFactsSchema.parse({ kind: facts.kind, leaves }) };
}

async function openAdvanced(page: Page): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

test("switching the explain task moves the Advanced rows with the block, and the tier stays open", async ({ mount, page }) => {
  const providerFetch = routerWire();
  await using root = await createServerHarness({
    secretBoxKey: Buffer.alloc(32, 17),
    startJobs: false,
    providerFetch,
    networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENROUTER_PROVIDER_ID, key: "synthetic-explain-task-key" });
  const created = await caller.connection.create({
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    label: LABEL,
  });
  await caller.connection.update({ connectionId: created.id, patch: { modelCheck: "listed" } });
  const perTask = {
    connection: {
      resolveExplain: async (input: Parameters<typeof caller.connection.resolveExplain>[0]) =>
        explainedPerTask(await caller.connection.resolveExplain(input), input.task),
    },
  };
  await routeTrpc(page, { ...serveCorpusProcedures(caller, SERVED), ...serveCorpusProcedures(perTask, ["connection.resolveExplain"]) });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 1280, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);

  const block = page.locator('[data-slot="connection-explain"]');
  const blockSource: Locator = block.locator('[data-fact="samplers"] [data-slot="connection-explain-source"]');
  const outputRow = page.locator(`[data-fact="${OUTPUT_ROW}"]`);

  // The opening task: the list states the reply cap, and the row names the block's source.
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.advertised);
  await expect(outputRow).toContainText(CONNECTION_EXPLAIN_SOURCES.advertised);
  expect(CONNECTION_EXPLAIN_SOURCES.advertised).not.toBe(CONNECTION_EXPLAIN_SOURCES.declared);

  // Pick the other task: the block and the row both move to what that task's explanation says.
  await block.getByRole("combobox", { name: CONNECTION_EXPLAIN_TASK_NAME }).click();
  await page.getByRole("option", { name: PROVIDER_TASK_LABELS[PICKED_TASK], exact: true }).click();
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.declared);
  await expect(outputRow).toContainText(CONNECTION_EXPLAIN_SOURCES.declared);
  await expect(outputRow).not.toContainText(CONNECTION_EXPLAIN_SOURCES.advertised);
});

test("the explain block shows a pending state from the pick until the picked task's explanation lands", async ({ mount, page }) => {
  const providerFetch = routerWire();
  await using root = await createServerHarness({
    secretBoxKey: Buffer.alloc(32, 17),
    startJobs: false,
    providerFetch,
    networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENROUTER_PROVIDER_ID, key: "synthetic-explain-task-key" });
  const created = await caller.connection.create({
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    label: LABEL,
  });
  await caller.connection.update({ connectionId: created.id, patch: { modelCheck: "listed" } });
  // The picked task's answer is held until the test releases it, so the window between the pick and the answer is observable.
  const held = Promise.withResolvers<void>();
  const perTask = {
    connection: {
      resolveExplain: async (input: Parameters<typeof caller.connection.resolveExplain>[0]) => {
        if (input.task !== OPENING_TASK) {
          await held.promise;
        }
        return explainedPerTask(await caller.connection.resolveExplain(input), input.task);
      },
    },
  };
  await routeTrpc(page, { ...serveCorpusProcedures(caller, SERVED), ...serveCorpusProcedures(perTask, ["connection.resolveExplain"]) });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 1280, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);

  const block = page.locator('[data-slot="connection-explain"]');
  const blockSource: Locator = block.locator('[data-fact="samplers"] [data-slot="connection-explain-source"]');
  const pending = block.locator('[aria-busy="true"]');
  const trigger = block.getByRole("combobox", { name: CONNECTION_EXPLAIN_TASK_NAME });
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.advertised);
  await expect(pending).toHaveCount(0);

  await trigger.click();
  await page.getByRole("option", { name: PROVIDER_TASK_LABELS[PICKED_TASK], exact: true }).click();
  // The trigger names the pick at once, and the previous task's facts stay on screen, marked busy, with no skeleton.
  await expect(trigger).toHaveText(PROVIDER_TASK_LABELS[PICKED_TASK]);
  await expect(pending).toHaveCount(1);
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.advertised);
  await expect(block.locator('[data-slot="skeleton"]')).toHaveCount(0);

  held.resolve();
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.declared);
  await expect(pending).toHaveCount(0);
  await expect(trigger).toHaveText(PROVIDER_TASK_LABELS[PICKED_TASK]);
});

test("switching back to a task already read neither shows a skeleton nor moves the block", async ({ mount, page }) => {
  const providerFetch = routerWire();
  await using root = await createServerHarness({
    secretBoxKey: Buffer.alloc(32, 17),
    startJobs: false,
    providerFetch,
    networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENROUTER_PROVIDER_ID, key: "synthetic-explain-task-key" });
  const created = await caller.connection.create({
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    label: LABEL,
  });
  await caller.connection.update({ connectionId: created.id, patch: { modelCheck: "listed" } });
  const perTask = {
    connection: {
      resolveExplain: async (input: Parameters<typeof caller.connection.resolveExplain>[0]) =>
        explainedPerTask(await caller.connection.resolveExplain(input), input.task),
    },
  };
  await routeTrpc(page, { ...serveCorpusProcedures(caller, SERVED), ...serveCorpusProcedures(perTask, ["connection.resolveExplain"]) });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 1280, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);

  const block = page.locator('[data-slot="connection-explain"]');
  const blockSource: Locator = block.locator('[data-fact="samplers"] [data-slot="connection-explain-source"]');
  const trigger = block.getByRole("combobox", { name: CONNECTION_EXPLAIN_TASK_NAME });
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.advertised);
  await trigger.click();
  await page.getByRole("option", { name: PROVIDER_TASK_LABELS[PICKED_TASK], exact: true }).click();
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.declared);

  // Every frame from here records the block's height and whether a skeleton stood in for the facts.
  const recorder = await block.evaluateHandle((element) => {
    const seen = { heights: new Set<number>(), skeleton: false };
    let live = true;
    const sample = (): void => {
      seen.heights.add(element.getBoundingClientRect().height);
      seen.skeleton ||= element.querySelector('[data-slot="skeleton"]') !== null;
      if (live) {
        requestAnimationFrame(sample);
      }
    };
    sample();
    return {
      stop: (): { readonly heights: readonly number[]; readonly skeleton: boolean } => {
        live = false;
        return { heights: [...seen.heights], skeleton: seen.skeleton };
      },
    };
  });
  await trigger.click();
  await page.getByRole("option", { name: PROVIDER_TASK_LABELS[OPENING_TASK], exact: true }).click();
  await expect(blockSource).toHaveText(CONNECTION_EXPLAIN_SOURCES.advertised);
  await expect(trigger).toHaveText(PROVIDER_TASK_LABELS[OPENING_TASK]);
  const seen = await recorder.evaluate((handle) => handle.stop());
  expect(seen.skeleton).toBe(false);
  expect(seen.heights).toHaveLength(1);
});

// How a connection counts tokens is the route's own fact, so the block prints it beside the task's facts. The server's
// explanation is served with each mechanism in turn, at the narrowest phone and at a desktop width, so a row that read a
// fixed word instead of the explanation's own would show the same word for both.
const EXPLAIN_WIDTHS = [390, 1280] as const;
for (const width of EXPLAIN_WIDTHS) {
  for (const mechanism of TOKEN_COUNT_MECHANISMS) {
    test(`the explain block says the connection's token counts are ${TOKEN_COUNT_WORDS[mechanism].label}, at ${String(width)} wide`, async ({
      mount,
      page,
    }) => {
      const providerFetch = routerWire();
      await using root = await createServerHarness({
        secretBoxKey: Buffer.alloc(32, 17),
        startJobs: false,
        providerFetch,
        networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      });
      const caller = await root.internalCallerFor(root.ownerId);
      const credential = await caller.credentials.add({ provider: OPENROUTER_PROVIDER_ID, key: "synthetic-explain-task-key" });
      const created = await caller.connection.create({
        providerId: OPENROUTER_PROVIDER_ID,
        credentialId: credential.id,
        baseUrl: null,
        model: MODEL,
        label: LABEL,
      });
      await caller.connection.update({ connectionId: created.id, patch: { modelCheck: "listed" } });
      const counted = {
        connection: {
          resolveExplain: async (input: Parameters<typeof caller.connection.resolveExplain>[0]): Promise<CapabilityExplanation> => ({
            ...(await caller.connection.resolveExplain(input)),
            countMechanism: mechanism,
          }),
        },
      };
      await routeTrpc(page, { ...serveCorpusProcedures(caller, SERVED), ...serveCorpusProcedures(counted, ["connection.resolveExplain"]) });
      await mount<typeof ConnectionActionGroupsStory>(STORY, { width, appearance: appearanceSettingsSchema.parse({}) });
      await openAdvanced(page);

      const row = page.locator('[data-slot="connection-explain"] [data-fact="countMechanism"]');
      await expect(row).toContainText(TOKEN_COUNT_WORDS[mechanism].label);
      await expect(row).toContainText(TOKEN_COUNT_WORDS[mechanism].note);
      const other = TOKEN_COUNT_MECHANISMS.find((candidate) => candidate !== mechanism);
      if (other === undefined) {
        throw new Error("the count mechanisms are a single one");
      }
      await expect(row).not.toContainText(TOKEN_COUNT_WORDS[other].note);
    });
  }
}
