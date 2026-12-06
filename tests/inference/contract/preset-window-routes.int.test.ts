// The preset's Max context is the window a chat turn sends on every route its connection offers, not only the first:
// the selector may send the turn on any of them, and a route left at its estimate would fit the history to one window
// and send another. A pin's unpinned routes are windowed too, so its refusal answers for the turn auto would send.
// @subject packages/inference/src/contract/resolved.ts
import { declaredCapabilitySchema, providerIdSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { generationOf, withPresetWindow } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const PRESET_WINDOW = 12_288;

test("a preset window lands on every offered route of an auto connection", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(VLLM_PROVIDER_ID),
    model: "unlisted-model",
    api: "auto",
    // No stated window: the server's window is an estimate, which is what a preset window replaces.
    declared: declaredCapabilitySchema.parse({ kind: "generation", server: { detectServer: false } }),
  });
  const routes = connection.routes ?? [];
  expect(routes.map((route) => route.api)).toEqual(["chat-completions", "responses", "anthropic-messages"]);
  // Positive control: the estimate is not already the preset's number on any route.
  expect(routes.map((route) => (route.capability.kind === "generation" ? route.capability.generation.context.window : null))).not.toContain(PRESET_WINDOW);

  const windowed = withPresetWindow(connection, PRESET_WINDOW);
  expect(generationOf(windowed).context.window).toBe(PRESET_WINDOW);
  expect(windowed.routes?.map((route) => (route.capability.kind === "generation" ? route.capability.generation.context.window : null))).toEqual([
    PRESET_WINDOW,
    PRESET_WINDOW,
    PRESET_WINDOW,
  ]);
});

test("a preset window lands on the unpinned routes of a pinned connection, which the selector composes its refusals on", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(VLLM_PROVIDER_ID),
    model: "unlisted-model",
    api: "chat-completions",
    declared: declaredCapabilitySchema.parse({ kind: "generation", server: { detectServer: false } }),
  });
  const unpinned = connection.unpinnedRoutes ?? [];
  expect(unpinned.map((route) => route.api)).toEqual(["responses", "anthropic-messages"]);
  // Positive control: the estimate is not already the preset's number.
  expect(unpinned.map((route) => (route.capability.kind === "generation" ? route.capability.generation.context.window : null))).not.toContain(PRESET_WINDOW);

  const windowed = withPresetWindow(connection, PRESET_WINDOW);
  expect(windowed.unpinnedRoutes?.map((route) => (route.capability.kind === "generation" ? route.capability.generation.context.window : null))).toEqual([
    PRESET_WINDOW,
    PRESET_WINDOW,
  ]);
});
