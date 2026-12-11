// @subject packages/client/src/features/credentials/components/connection-fact-rows.tsx
// The editor's fact rows in two states the review's stage never held: a sleep check path declared with no sleeping reply key
// (the key's row says what the unset key reads) and a route that states a flat per-request fee (the row names what the fee is
// charged for).

import type { QuirkLeaf } from "@orb/client/lib";
import { factRowId } from "@orb/client/lib";
import { DEFAULT_SLEEPING_KEY, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { CONNECTION_EDITOR_TIER_TITLES } from "#client/features/credentials/lib/credentials-names.ts";
import { CREDITS_REPLY_LABELS, ENDPOINT_FEATURE_LEAVES_BY_FIELD } from "#client/lib/endpoint-feature-leaves.ts";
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
] as const;
const LABEL = "Staged box";
const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const SLEEP_KEY_ROW = factRowId(["features", "sleep", "sleepingKey"]);
const FLAT_FEE_USD = 0.01;
const FLAT_FEE_ROW = factRowId(["features", "pricing", "perRequestUsd"]);

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function openAdvanced(page: Page): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

function leafOf(field: "sleep" | "pricing", name: string): QuirkLeaf {
  const leaf = ENDPOINT_FEATURE_LEAVES_BY_FIELD[field].find((candidate) => candidate.name === name);
  if (leaf === undefined) {
    throw new Error(`No ${field} leaf named ${name}`);
  }
  return leaf;
}

test("a sleep check path with no sleeping key says what the unset key reads, and the fee row names what a flat fee is charged for", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: {
      kind: "generation",
      server: { detectServer: false, sleep: { isSleepingPath: "/is_sleeping", wakePath: "/wake_up" } },
      routes: [{ route: CHAT_ROUTE, features: { pricing: { inputPerMTok: 1, outputPerMTok: 2, perRequestUsd: FLAT_FEE_USD } } }],
    },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);
  const fee = leafOf("pricing", "flat fee").format?.(FLAT_FEE_USD);
  if (fee === undefined) {
    throw new Error("The flat-fee leaf states no format");
  }
  // The unset key's row names the key the server's reply is read for, not a bare "not set".
  await expect(page.locator(`[data-fact="${SLEEP_KEY_ROW}"]`)).toContainText(DEFAULT_SLEEPING_KEY);
  await expect(page.locator(`[data-fact="${FLAT_FEE_ROW}"]`)).toContainText(fee);
});

const CREDITS_REPLY_ROW = factRowId(["features", "creditsReply"]);

test("a credits reply row says it is read only when a credits path is also set", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false, creditsReply: "openrouter" } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);
  const [leaf] = ENDPOINT_FEATURE_LEAVES_BY_FIELD.creditsReply;
  if (leaf?.needs === undefined) {
    throw new Error("The credits-reply leaf states no needs copy");
  }
  const row = page.locator(`[data-fact="${CREDITS_REPLY_ROW}"]`);
  await expect(row).toContainText(leaf.needs);
  // The value reads as its label, never as the raw provider id the connection stores.
  await expect(row).toContainText(CREDITS_REPLY_LABELS.openrouter);
});
