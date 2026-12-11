// @subject packages/client/src/features/preset/components/params-limits.tsx
// The preset's token-logprobs depth: a connection whose route returns logprobs offers the row in Output, and a depth
// typed there is what the stored preset asks for. A route that returns none omits the row (D68), whatever the preset
// stores.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { PRESET_EDITOR_VIEW_LABELS } from "#client/features/preset/lib/preset-names.ts";
import { WORDS_ATTACH_NAME } from "#client/lib/word-lists-names.ts";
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
const LOCAL_ORIGIN = "http://127.0.0.1:8000";
const LOGPROBS_LABEL = ADJUSTED_KNOB_NAMES.logprobs.label;
const TYPED_DEPTH = 5;

/** A local server that lists no models: the connection states its own capability. */
const emptyHost: typeof fetch = () => Promise.resolve(Response.json({ object: "list", data: [] }));

async function freshRoot(): Promise<Awaited<ReturnType<typeof createServerHarness>>> {
  return await createServerHarness({
    startJobs: false,
    providerFetch: emptyHost,
    networkExecution: { fetch: emptyHost, resolver: () => Promise.reject(new Error("Unscripted address")) },
    secretBoxKey: Buffer.alloc(32, 23),
  });
}

type Caller = Awaited<ReturnType<Awaited<ReturnType<typeof freshRoot>>["internalCallerFor"]>>;

/** A local chat connection bound for chat; `scored` states that its route returns token logprobs. */
async function chatConnection(caller: Caller, scored: boolean): Promise<void> {
  const connection = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: `${LOCAL_ORIGIN}/v1`,
    model: "witness-model",
    label: scored ? "Scored local server" : "Plain local server",
    declared: { kind: "generation", server: { detectServer: false }, ...(scored ? { generation: { logprobs: { maxDepth: 20 } } } : {}) },
  });
  await caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

test("a route that returns logprobs offers the depth row, and a typed depth is what the stored preset asks for", async ({ mount, page }) => {
  await using root = await freshRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  await chatConnection(caller, true);
  const preset = await caller.preset.create({ name: "Scored", kind: "generation" });
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof GuessedLimitsPresetStory>(STORY, { presetId: preset.id });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();

  const depth = page.getByRole("textbox", { name: LOGPROBS_LABEL, exact: true });
  await depth.scrollIntoViewIfNeeded();
  await depth.fill(String(TYPED_DEPTH));
  await depth.blur();
  await expect(depth).toHaveValue(String(TYPED_DEPTH));
  await expect.poll(async () => (await caller.preset.get({ id: preset.id })).config.params.logprobs).toBe(TYPED_DEPTH);
  // Filling a blank field moves it from no value to a number; Base UI warns when that reads as uncontrolled turning controlled.
  expect(consoleErrors).toStrictEqual([]);
});

test("a route that returns no logprobs omits the row, though the preset stores a depth", async ({ mount, page }) => {
  await using root = await freshRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  await chatConnection(caller, false);
  const preset = await caller.preset.create({
    name: "Unscored",
    kind: "generation",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { ...DEFAULT_PROMPT_CONFIG.params, logprobs: TYPED_DEPTH } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof GuessedLimitsPresetStory>(STORY, { presetId: preset.id });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();

  // The positive control: the deck is up and offers this connection's word lists, so the missing row is the route's.
  await expect(page.getByRole("combobox", { name: WORDS_ATTACH_NAME, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: LOGPROBS_LABEL, exact: true })).toHaveCount(0);
});
