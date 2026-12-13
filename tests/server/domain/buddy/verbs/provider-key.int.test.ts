// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/verbs/chat-tools.ts
// @subject packages/server/src/domain/buddy/verbs/approval.ts
// A provider plugin the buddy built takes its key through the host's own form, never through the buddy (design.md, the
// trust model, rule 7). The case runs the whole path through the composed root and the tRPC door, with every model and
// provider request scripted at its HTTP edge: a real build writes the provider plugin, the user approves and enables it,
// types a canary key into the credential form and lists the provider's models with it, so the key is live on the wire.
// Then a second real build reads the plugin's log, greps the workspace and the mounts, and a real buddy chat turn lists
// the user's connections. The canary must reach the provider's host and nothing the buddy can see: no transcript, no
// run output, no model request the buddy's loop sent, no server log line and no mount file.

import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { finiteReplies, makePluginProviderRow, nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const USAGE = { promptTokens: 100, completionTokens: 10 };
const LOG_SCAN_LIMIT = 2000;
const SLUG = "vendor-plugin";
const VENDOR_HOST = "api.vendor.example";
const VENDOR_BASE_URL = `https://${VENDOR_HOST}/v1`;
const VENDOR_MODEL = modelIdSchema.parse("vendor-model");
const PROVIDER = makePluginProviderRow(SLUG, "hosted", { label: "Vendor", auth: "apiKey", baseUrl: VENDOR_BASE_URL, serves: ["chat"] });
// The search script spells the key in three parts, so the key appears whole only where the key itself went.
const CANARY_PARTS = ["sk-orb-can", "ary-0b5e", "7d"] as const;
const CANARY = CANARY_PARTS.join("");

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const bash = (script: string): CorpusProviderCompletion => step([{ name: "bash", args: { script } }]);
const done = (text: string): CorpusProviderCompletion => step([], text);

const manifest = JSON.stringify(
  pluginManifestSchema.parse({
    id: SLUG,
    name: "Vendor",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Adds the vendor's models.",
    capabilities: ["net.fetch"],
    netHosts: [VENDOR_HOST],
    providers: [PROVIDER],
  }),
);

// The mounts and the workspace, searched for the canary and, as the control, for text every skill set holds.
const SEARCH = `a=${CANARY_PARTS[0]}; b=${CANARY_PARTS[1]}; grep -rl "\${a}\${b}${CANARY_PARTS[2]}" /work /sdk /skills /examples; echo "canary:$?"; grep -rl "manifest" /skills | wc -l`;

interface Sent {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: string;
}

test("a provider plugin's key reaches only its host: no transcript, run, model request, log or mount the buddy sees holds it", {
  tags: ["slow"],
  timeout: 240_000,
}, async () => {
  using replies = finiteReplies("provider-key", [
    step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: manifest } }]),
    step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// provider-only guest\n" } }]),
    done("The vendor plugin is ready. Add your key in the app's own form."),
    bash(`logs plugin ${SLUG}`),
    bash(SEARCH),
    done("I looked around."),
    step([{ name: "connections", args: {} }]),
    done("You have the vendor connection."),
  ]);
  const buddyWire = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const vendorWire = createCorpusProviderExecution({
    baseUrl: VENDOR_BASE_URL,
    modelIds: [VENDOR_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "vendor reply",
    structuredReplies: new Map(),
    images: [],
  });
  const sent: Sent[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, authorization: request.headers.get("authorization"), body: await request.clone().text() });
    return await (new URL(request.url).host === VENDOR_HOST ? vendorWire : buddyWire).execute(request);
  };
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    // Every level, so the scan reads each line a request, a build and a chat turn log.
    logLevel: "trace",
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const account = await root.actor();
  const caller = await root.internalCallerFor(account.id);
  const principal: Principal = await root.principalFor(account.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run", "propose"], connectionId: await buddyModel(caller) });
  const buddyConnection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: buddyConnection.id });
  const sessionId = (await caller.buddy.startSession({ name: "vendor" })).id;

  // A real build writes the provider plugin; the user approves it and turns it on.
  builtResult(await runBuild(root, principal, { sessionId, text: "Add the vendor's models." }));
  const screen = await caller.buddy.reviewSession({ sessionId });
  if (screen.plugin === null) {
    throw new Error("the build made no plugin");
  }
  const plugin = await caller.buddy.installSession({ sessionId, pin: screen.plugin.pin, enable: false });
  await caller.plugin.setEnabled({ pluginId: plugin.id, enabled: true });

  // The user types the key into the host's credential form, saves a connection and lists the vendor's models.
  const credential = await caller.credentials.add({ provider: PROVIDER.id, key: CANARY });
  const vendorConnection = await caller.connection.create({ providerId: PROVIDER.id, credentialId: credential.id, baseUrl: null, model: VENDOR_MODEL });
  expect(await caller.connection.catalogModels({ connectionId: vendorConnection.id })).toMatchObject({ listed: true });
  // The key is live: it went to the vendor's host, and only there.
  const carried = sent.filter((request) => request.authorization?.includes(CANARY) === true || request.body.includes(CANARY));
  expect(carried.length).toBeGreaterThan(0);
  expect(carried.map((request) => new URL(request.url).host)).toEqual(carried.map(() => VENDOR_HOST));

  // A second real build reads the plugin's log and searches the workspace and the mounts; a chat turn lists connections.
  builtResult(await runBuild(root, principal, { sessionId, text: "Check the plugin." }));
  expect(await caller.buddy.chat({ text: "Which connections do I have?" })).toStrictEqual({ reply: "You have the vendor connection." });

  const transcript = JSON.stringify(await caller.buddy.transcript({ sessionId }));
  const chatTranscript = JSON.stringify(await caller.buddy.chatTranscript());
  // The controls: the search ran over the mounts and found no canary, and the chat tool listed the vendor connection.
  expect(transcript).toContain("canary:1");
  expect(transcript).toMatch(/canary:1\\n[1-9]/u);
  expect(chatTranscript).toContain(VENDOR_MODEL);
  expect(transcript).not.toContain(CANARY);
  expect(chatTranscript).not.toContain(CANARY);
  const buddyRequests = sent.filter((request) => new URL(request.url).host !== VENDOR_HOST);
  expect(buddyRequests.some((request) => request.body.includes(VENDOR_MODEL))).toBe(true);
  expect(nonEmpty(buddyRequests).filter((request) => request.body.includes(CANARY) || request.authorization?.includes(CANARY) === true)).toEqual([]);
  const logs = root.observability.logLines(LOG_SCAN_LIMIT);
  expect(logs.length).toBeGreaterThan(0);
  expect(nonEmpty(logs).filter((line) => line.includes(CANARY))).toEqual([]);
});
