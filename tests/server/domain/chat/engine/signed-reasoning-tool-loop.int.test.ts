// On a route whose model replays only signed thinking, a tool loop's next step sends step one's thinking back with its
// signature, and never as bare text: thinking that streamed unsigned stays out of the request. Google's native route
// and Anthropic's are the two such routes.
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/inference/src/backends/language-model/stream.ts
import { spawn } from "node:child_process";
import type { ProviderId } from "@orb/contracts/inference";
import { providerIdSchema } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema, pluginToolWireName } from "@orb/contracts/plugin";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, makePluginBundle, SECRET_BOX_TEST_KEY, seedInstalledPlugin, seedPluginGrant } from "@orb/testkit/node/composed";
import type { AnthropicStreamEvent } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, messageEnd, messageStart, thinkingBlock, toolUseBlock } from "@orb/testkit/node/helpers";
import { z } from "zod";

const PLUGIN = "signed-lookup";
const TOOL = pluginToolWireName(PLUGIN, "lookup");
const THOUGHT = "The keeper asked for the ledger; the lookup tool holds it.";
const ANSWER = "The ledger is kept.";
const THOUGHT_SIGNATURE = "sig-thought-1";
const CALL_SIGNATURE = "sig-call-1";
const CALL_ID = "toolu_ledger_1";

const GOOGLE: ProviderId = providerIdSchema.parse("google");
const ANTHROPIC: ProviderId = providerIdSchema.parse("anthropic");
const GEMINI = "gemini-3.8-flash";
const SONNET = "claude-sonnet-5-5";

/** Whether step one's thinking streamed with its own signature. */
const SIGNINGS = ["signed", "unsigned"] as const;
type Signing = (typeof SIGNINGS)[number];

// Google: the thought part, signed or not, then the call, which Gemini signs on its own part.
function geminiStepOne(signing: Signing): Response {
  const thought = { text: THOUGHT, thought: true, ...(signing === "signed" ? { thoughtSignature: THOUGHT_SIGNATURE } : {}) };
  const call = { functionCall: { name: TOOL, args: {} }, thoughtSignature: CALL_SIGNATURE };
  return geminiSse([thought, call]);
}

function geminiSse(parts: readonly object[]): Response {
  const frame = {
    candidates: [{ content: { role: "model", parts }, finishReason: "STOP", index: 0 }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
  };
  return new Response(`data: ${JSON.stringify(frame)}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

// Anthropic: a thinking block whose signature delta arrives, or never does, then the call.
function sonnetStepOne(signing: Signing): Response {
  const unsigned: AnthropicStreamEvent[] = [
    { type: "content_block_start", index: 0, ["content_block"]: { type: "thinking", thinking: "", signature: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: THOUGHT } },
    { type: "content_block_stop", index: 0 },
  ];
  return anthropicSse([
    messageStart(SONNET),
    ...(signing === "signed" ? thinkingBlock(0, THOUGHT, THOUGHT_SIGNATURE) : unsigned),
    ...toolUseBlock(1, { id: CALL_ID, name: TOOL, inputJson: "{}" }),
    ...messageEnd({ stopReason: "tool_use" }),
  ]);
}

const part = z.looseObject({ text: z.string().optional(), thought: z.boolean().optional(), thoughtSignature: z.string().optional() });
const geminiBody = z.looseObject({ contents: z.array(z.looseObject({ role: z.string(), parts: z.array(part) })) });
const block = z.looseObject({ type: z.string(), thinking: z.string().optional(), signature: z.string().optional() });
const sonnetBody = z.looseObject({ messages: z.array(z.looseObject({ role: z.string(), content: z.union([z.string(), z.array(block)]) })) });

/** What step two sent back of step one's thinking: each carried copy and the signature it rode with. */
type Carried = readonly { readonly signature: string | undefined }[];

interface Route {
  readonly provider: ProviderId;
  readonly model: string;
  /** The router's answer to a step: step one thinks and calls, step two answers. */
  readonly answer: (step: number, signing: Signing) => Response;
  /** The thinking step two's request carried back. */
  readonly carried: (body: unknown) => Carried;
}

const ROUTES = {
  google: {
    provider: GOOGLE,
    model: GEMINI,
    answer: (step, signing) => (step === 1 ? geminiStepOne(signing) : geminiSse([{ text: ANSWER }])),
    carried: (body) =>
      geminiBody
        .parse(body)
        .contents.flatMap((row) => row.parts)
        .filter((candidate) => candidate.text === THOUGHT)
        .map((candidate) => ({ signature: candidate.thoughtSignature })),
  },
  anthropic: {
    provider: ANTHROPIC,
    model: SONNET,
    answer: (step, signing) => (step === 1 ? sonnetStepOne(signing) : anthropicSse(anthropicTextReply(SONNET, ANSWER))),
    carried: (body) =>
      sonnetBody
        .parse(body)
        .messages.flatMap((row) => (typeof row.content === "string" ? [] : row.content))
        .filter((candidate) => candidate.type === "thinking" && candidate.thinking === THOUGHT)
        .map((candidate) => ({ signature: candidate.signature })),
  },
} as const satisfies Readonly<Record<string, Route>>;

const CASES = [
  { route: "google", signing: "signed", carried: [{ signature: THOUGHT_SIGNATURE }] },
  { route: "google", signing: "unsigned", carried: [] },
  { route: "anthropic", signing: "signed", carried: [{ signature: THOUGHT_SIGNATURE }] },
  { route: "anthropic", signing: "unsigned", carried: [] },
] as const satisfies readonly { route: keyof typeof ROUTES; signing: Signing; carried: Carried }[];

test.for(CASES)("a $route tool loop carries $signing thinking back as $carried", { tags: ["slow"] }, async ({ route, signing, carried }) => {
  const { provider, model, answer, carried: carriedOf } = ROUTES[route];
  const bodies: unknown[] = [];
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "low", carryReasoning: "tool-chain" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, pluginSpawn: spawn, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [], data: [] });
      }
      bodies.push(await request.json());
      return answer(bodies.length, signing);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider, key: "controlled-vendor-key" });
  const connection = await h.root.services.connection.create({ principal: h.owner, providerId: provider, credentialId: credential.id, baseUrl: null, model });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const manifest = pluginManifestSchema.parse({
    id: PLUGIN,
    name: "Ledger lookup",
    description: "Look up the ledger.",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities: ["tools.register"],
  });
  const source =
    'orb.host(1).tools.register({name:"lookup",description:"Look up the ledger.",parameters:{type:"object",properties:{},additionalProperties:false},handler:()=>"kept"});';
  const installed = await seedInstalledPlugin(h.root, { caller: h.owner, bundle: makePluginBundle(manifest, source, h.root.clock.now()), grant: [] });
  await seedPluginGrant(h.root, { caller: h.owner, pluginId: installed.outcome.id, grant: manifest.capabilities, acknowledgedNetHosts: [], enable: true });

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Is the ledger kept?" })).aborted).toBe(false);

  const [, second] = bodies;
  if (second === undefined || bodies.length !== 2) {
    throw new Error(`expected two requests, got ${String(bodies.length)}`);
  }
  expect(carriedOf(second)).toEqual(carried);
});
