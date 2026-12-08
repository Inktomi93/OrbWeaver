// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// A capability row reads its source from the winning attempt of its leaf's fact, at a phone width and at a desktop
// width alike: a floor guess reads as assumed and names the source that guessed it, a derivation's winner names its
// arithmetic, and a declared value is the user's override with its Reset in view.

import { factRowId } from "@orb/client/lib";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  CONNECTION_EXPLAIN_SOURCES,
  FACT_ASSUMED_GLOSS,
  FACT_INPUT_LIMIT_SOURCE,
  FACT_NAMES,
  factAssumedSource,
  factResetName,
} from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
  "connection.embedSpaceChangePreview",
  "connection.update",
] as const;
const PROXY_URL = "http://127.0.0.1:8703/v1";
const GUESSED_LABEL = "Guessed proxy row";
const DECLARED_LABEL = "Declared proxy row";
const DERIVED_LABEL = "Derived vendor row";
// The curated GPT-6 row states only the window and max output, so the resolver derives the input cap.
const DERIVED_MODEL = "gpt-6.2-sol";
const DECLARED_WINDOW = 65_536;
const WINDOW_ROW = factRowId(["generation", "context", "window"]);
const MAX_INPUT_ROW = factRowId(["generation", "context", "maxInputTokens"]);

/** A proxy that lists one model and states nothing about it, and a vendor nobody dials. */
const offline: typeof fetch = () => Promise.resolve(Response.json({ object: "list", data: [{ id: "proxy-model", object: "model" }] }));

const rowAt = (page: Page, id: string): Locator => page.locator(`[data-fact="${id}"]`);

async function openAdvanced(page: Page, label: string): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: label }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

const LAYOUTS = [
  { name: "phone at 390", width: 390, viewport: { width: 390, height: 844 }, touch: true },
  { name: "desktop", width: 1280, viewport: { width: 1280, height: 800 }, touch: false },
] as const;

for (const layout of LAYOUTS) {
  test.describe(layout.name, () => {
    test.use({ viewport: layout.viewport, isMobile: layout.touch, hasTouch: layout.touch });

    test("an assumed, a derived and an overridden row each read their source from their fact", async ({ mount, page }) => {
      await using root = await createServerHarness({ secretBoxKey: Buffer.alloc(32, 17), startJobs: false, providerFetch: offline });
      const caller = await root.internalCallerFor(root.ownerId);
      const proxy = { providerId: CUSTOM_OPENAI_PROVIDER_ID, credentialId: null, baseUrl: PROXY_URL, model: "proxy-model" } as const;
      await caller.connection.create({ ...proxy, label: GUESSED_LABEL, declared: { kind: "generation", server: { detectServer: false } } });
      await caller.connection.create({
        ...proxy,
        label: DECLARED_LABEL,
        declared: { kind: "generation", server: { detectServer: false }, generation: { context: { window: DECLARED_WINDOW } } },
      });
      await caller.connection.create({
        providerId: OPENAI_PROVIDER_ID,
        credentialId: null,
        baseUrl: null,
        model: DERIVED_MODEL,
        label: DERIVED_LABEL,
        declared: { kind: "generation", server: { detectServer: false } },
      });
      await routeTrpc(page, serveCorpusProcedures(caller, READS));

      // The guess: nothing states the proxy's window, so the floor's guess wins and the row says who guessed it.
      await mount<typeof ConnectionActionGroupsStory>(STORY, { width: layout.width, appearance: appearanceSettingsSchema.parse({}) });
      await openAdvanced(page, GUESSED_LABEL);
      const guessed = rowAt(page, WINDOW_ROW);
      await guessed.scrollIntoViewIfNeeded();
      await expect(guessed.getByText(factAssumedSource({ decidedBy: CONNECTION_EXPLAIN_SOURCES["kind-floor"] }), { exact: true })).toBeInViewport();
      await expect(guessed.getByRole("button", { name: factResetName(FACT_NAMES.contextWindow), exact: true })).toHaveCount(0);
      // What to do about any assumed row is said once for the list, so no row repeats it.
      await expect(page.getByText(FACT_ASSUMED_GLOSS, { exact: true })).toHaveCount(1);
      await expect(page.getByText(FACT_ASSUMED_GLOSS, { exact: true })).toBeVisible();

      // The override: the same proxy with a declared window reads as the user's, with its Reset, and no guess.
      await mount<typeof ConnectionActionGroupsStory>(STORY, { width: layout.width, appearance: appearanceSettingsSchema.parse({}) });
      await openAdvanced(page, DECLARED_LABEL);
      const declared = rowAt(page, WINDOW_ROW);
      await declared.scrollIntoViewIfNeeded();
      await expect(declared).toHaveAttribute("data-overridden", "true");
      await expect(declared.getByRole("button", { name: factResetName(FACT_NAMES.contextWindow), exact: true })).toBeVisible();
      await expect(declared).not.toContainText(factAssumedSource({ decidedBy: CONNECTION_EXPLAIN_SOURCES["kind-floor"] }));

      // The derivation: the vendor's input cap is window less output, and the row names that arithmetic.
      await mount<typeof ConnectionActionGroupsStory>(STORY, { width: layout.width, appearance: appearanceSettingsSchema.parse({}) });
      await openAdvanced(page, DERIVED_LABEL);
      const derived = rowAt(page, MAX_INPUT_ROW);
      await derived.scrollIntoViewIfNeeded();
      await expect(derived.getByText(FACT_INPUT_LIMIT_SOURCE, { exact: true })).toBeInViewport();
      // The control: the window beside it is the curated row's statement, not a derivation.
      await expect(rowAt(page, WINDOW_ROW)).not.toContainText(FACT_INPUT_LIMIT_SOURCE);
    });
  });
}
