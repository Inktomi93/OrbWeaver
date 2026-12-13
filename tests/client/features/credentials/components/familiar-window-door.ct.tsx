// @subject packages/client/src/components/connection-role-slot.tsx
// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The familiar refused on an Ollama model no Modelfile pins says why on its Model roles row and carries the door to the
// fix: that connection's context window row. The route sends the window, so a chat preset sets it, yet nothing states
// it for the familiar, and the row offers Override. Overriding it states the window, and the same pick then binds. The
// whole loop runs on a composed server at the narrowest phone width and at a desktop width.

import { connectionSummary, factRowId, ROLE_ROWS_ORDERED, SET_CONTEXT_WINDOW_NAME } from "@orb/client/lib";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { connectionRolePickerName } from "#client/components/shared-control-names.ts";
import { FACT_NAMES, factOverrideName, factSaveName, factYourValueName } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsPaneStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsPaneStory";
const WINDOW_ROW = factRowId(["generation", "context", "window"]);
const TRAINED_WINDOW = 32_768;
const STATED_WINDOW = 20_000;
const NATIVE_LABEL = "Ollama native";
const WIDTHS = [
  { label: "phone", viewport: { width: 390, height: 844 }, touch: true },
  { label: "desktop", viewport: { width: 1280, height: 900 }, touch: false },
] as const;
const FAMILIAR = ROLE_ROWS_ORDERED.find((row) => row.task === BUDDY_TASK);

/** The native server's model card: a trained maximum and no Modelfile `num_ctx` pin, so the window it runs is a guess. */
function nativeCardReply(path: string): Response | undefined {
  if (path.endsWith("/api/version")) {
    return Response.json({ version: "0.15.5" });
  }
  if (path.endsWith("/api/ps")) {
    return Response.json({ models: [] });
  }
  if (path.endsWith("/api/show")) {
    return Response.json({
      ["model_info"]: { ["general.architecture"]: "orb_fixture", ["orb_fixture.context_length"]: TRAINED_WINDOW },
      capabilities: ["completion", "tools"],
    });
  }
  return undefined;
}

for (const { label, viewport, touch } of WIDTHS) {
  test.describe(`the familiar's guessed-window refusal at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    test("names the reason, opens the connection's window row, and the override there admits the pick", async ({ corpus, mount, page }) => {
      if (FAMILIAR === undefined) {
        throw new Error("Model roles carries no Familiar row");
      }
      const corpusEdge = createCorpusProviderExecution({
        modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
        embedding: CORPUS_EMBEDDING_VECTOR,
        chatText: "unused",
        structuredReplies: CORPUS_STRUCTURED_REPLIES,
        images: [],
      });
      await using root = await createCorpusHarness(undefined, {
        providerFetch: async (input, init): Promise<Response> => {
          const request = new Request(input, init);
          return nativeCardReply(new URL(request.url).pathname) ?? (await corpusEdge.execute(request));
        },
      });
      const caller = await root.internalCallerFor(root.ownerId);
      // The familiar hatches on a connection that states its window, so its Model roles row is there to re-pick.
      const stated = await caller.connection.create({
        providerId: CUSTOM_OPENAI_PROVIDER_ID,
        credentialId: null,
        baseUrl: CORPUS_PROVIDER_ENDPOINT,
        model: CORPUS_TEXT_MODEL,
        label: "Stated proxy",
        allowBackground: true,
        declared: {
          kind: "generation",
          generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: true, silencesProse: false, requiredChoice: true } },
          server: { detectServer: false },
        },
      });
      await caller.settings.updateAppSettings({ partial: { buddyEnabled: true } });
      await caller.buddy.hatch({ grants: [], connectionId: stated.id });
      const native = await caller.connection.create({
        providerId: "ollama",
        credentialId: null,
        baseUrl: CORPUS_PROVIDER_ENDPOINT,
        model: CORPUS_TEXT_MODEL,
        label: NATIVE_LABEL,
        allowBackground: true,
        declared: {
          kind: "generation",
          generation: { tools: { parallel: false } },
          server: { detectServer: false },
          routes: [
            { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { nativeChat: "ollama" } },
            { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { nativeChat: "ollama" } },
          ],
        },
      });
      await routeTrpc(page, {
        ...createShellAmbientReads(corpus, root.ownerId),
        ...serveCorpusProcedures(caller, [
          "sessions.me",
          "search.spaceStatus",
          "workloads.list",
          "preset.list",
          "connection.list",
          "connection.listBindings",
          "connection.providersAvailable",
          "connection.setBinding",
          "connection.get",
          "connection.capabilities",
          "connection.resolveExplain",
          "connection.catalogModels",
          "connection.embedSpaceChangePreview",
          "connection.update",
          "credentials.list",
          "credentials.storageStatus",
        ]),
      });
      await mount<typeof ConnectionsPaneStory>(STORY, {});

      const familiar = page.getByRole("group", { name: FAMILIAR.heading, exact: true });
      const picker = familiar.getByRole("combobox", { name: connectionRolePickerName(FAMILIAR.label), exact: true });
      const pick = async (): Promise<void> => {
        await picker.click();
        await page.getByRole("option", { name: connectionSummary(native), exact: true }).click();
      };
      await pick();
      const refusal = familiar.getByRole("alert");
      await expect(refusal).toBeVisible();
      await expect(refusal).toContainText(NATIVE_LABEL);

      // The door lands on the picked connection's window row, focused, and that row offers Override.
      await refusal.getByRole("button", { name: SET_CONTEXT_WINDOW_NAME, exact: true }).click();
      const row = page.locator(`[data-fact="${WINDOW_ROW}"]`);
      await expect(row).toBeFocused();
      await expect(row).toBeInViewport();
      await row.getByRole("button", { name: factOverrideName(FACT_NAMES.contextWindow), exact: true }).click();
      await row.getByRole("textbox", { name: factYourValueName(FACT_NAMES.contextWindow), exact: true }).fill(String(STATED_WINDOW));
      await row.getByRole("button", { name: factSaveName(FACT_NAMES.contextWindow), exact: true }).click();
      await expect
        .poll(async () => capabilityReadOf(await caller.connection.capabilities({ reach: "full", connectionId: native.id })).capability)
        .toMatchObject({
          generation: { context: { window: STATED_WINDOW } },
        });

      // The same pick now binds: the window is stated.
      await familiar.scrollIntoViewIfNeeded();
      await pick();
      await expect.poll(async () => (await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)?.binding?.connectionId).toBe(native.id);
      await expect(familiar.getByRole("alert")).toHaveCount(0);
    });
  });
}
