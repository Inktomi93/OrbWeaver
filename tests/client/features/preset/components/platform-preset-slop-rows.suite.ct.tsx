// @subject packages/client/src/features/preset/components/params-limits.tsx
// The Words section's slop list picker and strength, on an antislop connection, fit a phone width in every engine: neither
// control leaves the viewport, and the page never scrolls sideways. The picker's hint is the proxy's, without Orbweaver's
// names rule, which applies only to its own push-down.

import { VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { PRESET_EDITOR_VIEW_LABELS, PRESET_SLOP_STRENGTH_LABEL } from "#client/features/preset/lib/preset-names.ts";
import { WORDS_SLOP_ANTISLOP_HINT, WORDS_SLOP_NAME } from "#client/lib/word-lists-names.ts";
import { hintTriggerName } from "#ui/primitives/hint-trigger/hint-trigger-names.ts";
import type { GuessedLimitsPresetStory } from "./_guessed-limits-stories.tsx";

const STORY = "tests/client/features/preset/components/_guessed-limits-stories/GuessedLimitsPresetStory";
const PROCEDURES = [
  "settings.getUserSettings",
  "sessions.me",
  "preset.get",
  "preset.update",
  "preset.list",
  "preset.resolveEffective",
  "connection.resolveChatCapability",
  "connection.providersAvailable",
  "connection.list",
  "wordLists.list",
  "wordLists.status",
] as const;
const PHONE = { width: 390, height: 844 } as const;
const LOCAL_ORIGIN = "http://127.0.0.1:8000";

/** A local server that lists no models: the connection states its own capability. */
const emptyHost: typeof fetch = () => Promise.resolve(Response.json({ object: "list", data: [] }));

test.use({ viewport: PHONE });

test("the slop list and strength stay inside a phone width, and the list's hint is the proxy's", async ({ mount, page }) => {
  await using root = await createServerHarness({
    startJobs: false,
    providerFetch: emptyHost,
    networkExecution: { fetch: emptyHost, resolver: () => Promise.reject(new Error("Unscripted address")) },
    secretBoxKey: Buffer.alloc(32, 23),
  });
  const caller = await root.internalCallerFor(root.ownerId);
  const connection = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: `${LOCAL_ORIGIN}/v1`,
    model: "witness-model",
    label: "Witness antislop proxy",
    declared: {
      kind: "generation",
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { antislop: true } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { antislop: true } },
      ],
    },
  });
  await caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const preset = await caller.preset.create({ name: "Slop phone", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof GuessedLimitsPresetStory>(STORY, { presetId: preset.id });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();

  const list = page.getByRole("combobox", { name: WORDS_SLOP_NAME, exact: true });
  const strength = page.getByRole("textbox", { name: PRESET_SLOP_STRENGTH_LABEL, exact: true });
  await list.scrollIntoViewIfNeeded();
  await expect(strength).toBeVisible();
  for (const box of [list, strength]) {
    const edges = await box.evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right, viewport: document.documentElement.clientWidth };
    });
    expect(edges.left).toBeGreaterThanOrEqual(0);
    expect(edges.right).toBeLessThanOrEqual(edges.viewport);
  }
  await expect(page.getByRole("button", { name: hintTriggerName(WORDS_SLOP_NAME), exact: true })).toHaveAccessibleDescription(WORDS_SLOP_ANTISLOP_HINT);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
