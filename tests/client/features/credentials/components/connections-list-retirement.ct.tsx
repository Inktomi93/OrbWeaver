// @subject packages/client/src/features/credentials/components/connections-list-section.tsx
// @subject packages/client/src/features/credentials/lib/model-retirement.ts
// A saved connection whose model's list announces a shutdown says so on its row, in the viewer's locale, so a user who
// never opens the picker sees it. A day already reached reads as retired, and a connection whose model stays shows nothing.
// The announcement is the vendor's own model list, read through the production connection list.

import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import { MODEL_RETIRED_LABEL, MODEL_RETIRES_LABEL } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsPaneStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsPaneStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "credentials.storageStatus",
  "connection.providersAvailable",
  "connection.catalogModels",
  "search.spaceStatus",
] as const;
// Days far from any run date, so the case reads future and past whatever day it runs. The CT browser renders en-US.
const FUTURE_DAY = "2099-12-31";
const FUTURE_DAY_SHOWN = "Dec 31, 2099";
const PAST_DAY = "2001-01-01";
const PAST_DAY_SHOWN = "Jan 1, 2001";
// The subject is a model list that announces shutdowns, so SOON and GONE name earlier-generation ids a vendor retires.
const SOON = { model: "gpt-5-mini", label: "Retiring soon" };
const GONE = { model: "gpt-5-nano", label: "Already retired" };
const STAYING = { model: "gpt-6.1-terra", label: "Staying put" };

/** OpenAI's `/models`: each row states its own `shutdown_date`, `null` where none is announced. */
function openAiList(): typeof fetch {
  return () =>
    Promise.resolve(
      Response.json({
        object: "list",
        data: [
          { id: SOON.model, object: "model", ["owned_by"]: "system", ["shutdown_date"]: FUTURE_DAY },
          { id: GONE.model, object: "model", ["owned_by"]: "system", ["shutdown_date"]: PAST_DAY },
          { id: STAYING.model, object: "model", ["owned_by"]: "system", ["shutdown_date"]: null },
        ],
      }),
    );
}

test.use({ viewport: { width: 1440, height: 1400 } });

test("a saved connection's row names its model's announced shutdown, and says retired once the day has passed", async ({ mount, page }) => {
  await using root = await createServerHarness({
    startJobs: false,
    secretBoxKey: Buffer.alloc(32, 29),
    providerFetch: openAiList(),
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENAI_PROVIDER_ID, key: "sk-openai-fixture-key-0000000000" });
  for (const { model, label } of [SOON, GONE, STAYING]) {
    const created = await caller.connection.create({ providerId: OPENAI_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model, label });
    // The list dials nothing, so each model list is read once first, as a turn or the editor would.
    await root.services.connection.capabilities({ reach: "list", principal, connectionId: created.id, signal: new AbortController().signal });
  }
  // Positive control: the production list read carries the announcement the rows below must show.
  expect((await caller.connection.list()).find((view) => view.model === SOON.model)?.retirement).toEqual({ date: FUTURE_DAY });
  await routeTrpc(page, serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...READS]));
  await mount<typeof ConnectionsPaneStory>(STORY, {});

  const rowOf = (label: string): ReturnType<typeof page.locator> => page.locator('[data-slot="list-row-root"]').filter({ hasText: label }).locator("..");
  await expect(rowOf(SOON.label).getByText(`${MODEL_RETIRES_LABEL} ${FUTURE_DAY_SHOWN}`, { exact: true })).toBeVisible();
  await expect(rowOf(GONE.label).getByText(`${MODEL_RETIRED_LABEL} ${PAST_DAY_SHOWN}`, { exact: true })).toBeVisible();
  // A model that stays says nothing, and no row prints a raw ISO day.
  await expect(rowOf(STAYING.label)).toBeVisible();
  await expect(rowOf(STAYING.label).getByText(MODEL_RETIRES_LABEL)).toHaveCount(0);
  await expect(rowOf(STAYING.label).getByText(MODEL_RETIRED_LABEL)).toHaveCount(0);
  await expect(page.getByText(FUTURE_DAY)).toHaveCount(0);
  await expect(page.getByText(PAST_DAY)).toHaveCount(0);
});
