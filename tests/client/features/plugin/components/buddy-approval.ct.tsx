// The buddy's approval screen (D364) over a real build: the composed root runs the buddy with its model scripted at the
// HTTP edge, and the screen renders from the bytes the build left. A reply carrying markup renders as inert text, the
// host the manifest reaches shows though the reply leaves it out, and the approval installs into the list with no reload.
import { spawn } from "node:child_process";
import { BUDDY_TASK } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import { BUDDY_APPROVE_NAME, BUDDY_PROPOSALS_EMPTY, BUDDY_SAYS_HEADING, buddyProposalTitle } from "#client/features/plugin/lib/buddy-approval-copy.ts";
import type { BuddyApprovalStory } from "./_buddy-approval-stories.tsx";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const STORY = "tests/client/features/plugin/components/_buddy-approval-stories/BuddyApprovalStory";
const HOST = "api.weather.example";
const USAGE = { promptTokens: 100, completionTokens: 10 };
const MARKUP_REPLY = 'All offline. <b>No server</b>, [see the notes](https://notes.example) <img src="x" alt="pixel">';
const WIDTHS = [
  { name: "desktop", width: 720, viewport: { width: 1280, height: 900 } },
  { name: "phone", width: 342, viewport: { width: 390, height: 844 } },
] as const;

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});

function manifest(extra: Partial<PluginManifest>): string {
  return JSON.stringify(
    pluginManifestSchema.parse({
      id: "weather-note",
      name: "Weather note",
      version: "1.0.0",
      hostVersion: PLUGIN_HOST_VERSIONS[0],
      entry: PLUGIN_MAIN_ENTRY,
      description: "Shows the weather.",
      capabilities: [],
      ...extra,
    }),
  );
}

for (const regime of WIDTHS) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport });
    test("the approval screen shows the bundle's host beside an inert reply, and approving installs it live", async ({ mount, page }, testInfo) => {
      using replies = finiteReplies("approval", [
        step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: manifest({ capabilities: ["net.fetch"], netHosts: [HOST] }) } }]),
        step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// weather\n" } }]),
        step([], MARKUP_REPLY),
      ]);
      const provider = createCorpusProviderExecution({
        modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
        embedding: CORPUS_EMBEDDING_VECTOR,
        chatText: "",
        structuredReplies: CORPUS_STRUCTURED_REPLIES,
        images: [],
        completion: () => replies.take(),
      });
      await using root = await createServerHarness({
        pluginSpawn: spawn,
        providerFetch: provider.execute,
        startJobs: false,
        secretBoxKey: SECRET_BOX_TEST_KEY,
        networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      });
      const admin = await root.internalCallerFor(root.ownerId);
      await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
      const user = await root.actor();
      const caller = await root.internalCallerFor(user.id);
      const principal = await root.principalFor(user.id);
      await caller.buddy.hatch();
      await caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run"] });
      const connection = await root.services.connection.create({
        principal,
        providerId: "custom-openai",
        credentialId: null,
        baseUrl: CORPUS_PROVIDER_ENDPOINT,
        model: CORPUS_TEXT_MODEL,
        allowBackground: true,
        declared: {
          kind: "generation",
          generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
          features: { detectServer: false },
        },
      });
      await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
      const session = await caller.buddy.startSession({ name: "weather" });
      const queued = await caller.buddy.send({ sessionId: session.id, text: "Make me a weather note." });
      if (root.runAdmittedWorkload === undefined) {
        throw new Error("the harness owns workload execution only with startJobs: false");
      }
      await root.runAdmittedWorkload(queued.id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));

      const calls = await routeTrpc(
        page,
        serveCorpusProcedures(caller, [
          "sessions.me",
          "settings.getUserSettings",
          "plugin.list",
          "plugin.listSurfaces",
          "plugin.getLog",
          "plugin.listCommands",
          "plugin.listMacros",
          "plugin.listBundleAssets",
          "connection.listBindings",
          "buddy.listProposals",
          "buddy.reviewSession",
          "buddy.installSession",
        ]),
      );
      await mount<typeof BuddyApprovalStory>(STORY, { width: regime.width });

      const proposal = page.getByRole("group", { name: buddyProposalTitle("Weather note", "1.0.0", null), exact: true });
      await expect(proposal).toBeVisible();
      // The host is a row of the permission list, from the manifest bytes; the reply beside it never names it.
      await expect(proposal.getByRole("listitem").filter({ hasText: HOST })).toHaveCount(1);
      const says = proposal.locator('[data-slot="buddy-says"]');
      await expect(proposal.getByText(BUDDY_SAYS_HEADING, { exact: true })).toBeVisible();
      await expect(says).toHaveText(MARKUP_REPLY);
      await expect(says.locator("b, a, img")).toHaveCount(0);
      await testInfo.attach(`buddy-approval-${regime.name}`, { body: await page.screenshot(), contentType: "image/png" });

      await proposal.getByRole("button", { name: BUDDY_APPROVE_NAME, exact: true }).click();
      await expect.poll(() => calls.count("buddy.installSession")).toBe(1);
      await expect(page.getByText(BUDDY_PROPOSALS_EMPTY, { exact: true })).toBeVisible();
      await expect(page.locator('[data-slot="buddy-approval-subject"]')).toContainText("Weather note");
      expect(await caller.plugin.list()).toMatchObject([{ slug: "weather-note", status: "disabled", netHosts: [HOST], grantedCapabilities: ["net.fetch"] }]);
    });
  });
}
