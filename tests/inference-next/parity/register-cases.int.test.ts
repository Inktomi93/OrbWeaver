// @subject tests/inference-next/parity/register.ts
// The register's executable half: the entries with a `still-differs` old package that a request can actually observe, 4666, 4668,
// 4688, 4722, 4756 and 4759.
// 4688's tool carries `inputExamples` into the V4 call and the old package's compatible wire drops them with no warning.
// The case drives the same tool through BOTH packages' real roots: the old column records the drop, and the new column
// is the register's expected value, so a port that re-inherits the silence fails here.
import type { GenerationCapability } from "@orb/contracts/inference";
import type { WireTool } from "@orb/inference-next";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { makeChatId, openAiServer } from "@orb/testkit/node/helpers";
import { mountedDescriptions as oldMountedDescriptions } from "../../inference/backends/agent-sdk/tool-input-examples.fixtures.ts";
import { driveChat as driveOld, chatCapability as oldChatCapability } from "../../inference/conformance/runtime.fixtures.ts";
import {
  createRuntimeRoot as createOldRoot,
  RUNTIME_KEY as OLD_KEY,
  generationCapability as oldGenerationCapability,
  wireConnection as wireOldConnection,
} from "../../inference/roles/runtime.fixtures.ts";
import {
  mountedDescriptions,
  OFFERED,
  OFFERED_EXAMPLE,
  TERMINAL_EXAMPLE,
  TERMINAL_PLAIN,
  TERMINAL_WITH_EXAMPLES,
} from "../backends/agent-sdk/tool-input-examples.fixtures.ts";
import { chatCapability, driveChat } from "../conformance/runtime.fixtures.ts";

const EXAMPLE = "lantern-under-the-stairs";

const TOOL: WireTool = {
  name: "lookup",
  description: "Look one thing up.",
  parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  inputExamples: [{ query: EXAMPLE }],
};

const SCRIPT = { deltas: ["done"], stop: "stop", tokensIn: 9, tokensOut: 2 } as const;

/** Every string anywhere in a captured body, so "the examples are not in it" cannot be fooled by where they land. */
function stringsOf(value: unknown): readonly string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(stringsOf);
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(stringsOf);
  }
  return [];
}

/** Where a captured body carries the example, whatever field the wire put it in. */
const carries = (body: unknown): boolean => JSON.stringify(body).includes(EXAMPLE);

test("4688, old column: a tool's input examples ride an Anthropic turn and are dropped, silently, on the compatible wire", async () => {
  const capability = oldChatCapability({ tools: { parallel: false } });
  const native = await driveOld("anthropic-messages", { script: SCRIPT, capability, tools: [TOOL] });
  const compatible = await driveOld({ wire: "openai-compat", api: "chat-completions" }, { script: SCRIPT, capability, tools: [TOOL] });

  // The control: the fixture really did put the examples on the tool, and a wire with a native channel forwards them.
  expect(native.captured.length).toBeGreaterThan(0);
  expect(carries(native.captured[0])).toBe(true);
  // The register's expected value says this wire carries them too. It does not: the tool goes out clean and no warning
  // names the loss, which is the "asked for and lost" shape the plan exists to delete.
  expect(compatible.captured.length).toBeGreaterThan(0);
  expect(carries(compatible.captured[0])).toBe(false);
  // And the drop is silence: nothing on the turn's event stream names what was lost. A warning added later would land
  // here and fail this line, which is the point.
  expect(compatible.turn.events.filter((event) => stringsOf(event).includes(EXAMPLE))).toEqual([]);
});

/** What became of the examples on one turn: on the wire, named in a warning, or nowhere. */
function outcomeOf(onWire: boolean, warned: boolean): "carried" | "warned" | "silent" {
  if (onWire) {
    return "carried";
  }
  return warned ? "warned" : "silent";
}

// The new column is the register's expected value: the examples ride the tool, or the turn names the tool it refused
// them for. Silence is the one outcome neither package may have.
const NEW_ROUTES = [
  { wire: "openai-compat", api: "chat-completions" },
  { wire: "openai-compat", api: "responses" },
] as const;

test.each(NEW_ROUTES)("4688, new column: the $api route carries a tool's input examples or warns by tool name", async (route) => {
  const capability = chatCapability({ tools: { parallel: false } });
  const native = await driveChat("anthropic-messages", { script: SCRIPT, capability, tools: [TOOL] });
  const compatible = await driveChat(route, { script: SCRIPT, capability, tools: [TOOL] });

  // The same control as the old column, so a green here cannot mean the fixture never stated the examples.
  expect(native.captured.length).toBeGreaterThan(0);
  expect(carries(native.captured[0])).toBe(true);
  expect(compatible.captured.length).toBeGreaterThan(0);
  const warnedByName = compatible.turn.events.some((event) => event.kind === "warning" && event.message.includes(TOOL.name));
  expect(["carried", "warned"]).toContain(outcomeOf(carries(compatible.captured[0]), warnedByName));
});

// 4722: the agent-sdk wire mounts its tools as in-process MCP servers, which have no examples slot. The old column records
// that both mounts hand the SDK the bare description; the new column is the register's expected value.
test("4722, old column: an offered and a terminal tool's input examples are dropped, silently, on the agent-sdk wire", async () => {
  const described = await oldMountedDescriptions();
  // The control: the probe lists the mounted tools, so the missing examples are the drop and not an empty listing.
  expect(described.get(TERMINAL_PLAIN.name)).toBe(TERMINAL_PLAIN.description);
  expect(described.get(OFFERED.name)).toBe(OFFERED.description);
  expect(described.get(TERMINAL_WITH_EXAMPLES.name)).toBe(TERMINAL_WITH_EXAMPLES.description);
});

test("4722, new column: an offered and a terminal tool's input examples ride the description on the agent-sdk wire", async () => {
  const described = await mountedDescriptions();
  expect(described.get(TERMINAL_PLAIN.name)).toBe(TERMINAL_PLAIN.description);
  expect(described.get(OFFERED.name)).toContain(OFFERED_EXAMPLE);
  expect(described.get(TERMINAL_WITH_EXAMPLES.name)).toContain(TERMINAL_EXAMPLE);
});

// 4666: the old package matches each curated row against the raw id. The new column is
// `tests/inference-next/capability/sources/model-key-cells.int.test.ts`, which drives the same ids through the rebuilt root.
test("4666, old column: a dated snapshot misses the explicit-cache cell and a dashed spelling misses the dotted cell", async () => {
  await using root = await createOldRoot({
    providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")),
  });
  const turnsOf = async (model: string): Promise<GenerationCapability["turns"]> => {
    const { capability } = await wireOldConnection(root, { task: "chat", providerId: "openai", model });
    if (capability.kind !== "generation") {
      throw new Error(`${model} resolved as ${capability.kind}`);
    }
    return capability.generation.turns;
  };
  // The controls: the spellings the rows name do state the cells, so the misses below are the raw-id match.
  expect(present(await turnsOf("gpt-6.2-sol")).explicitPromptCache).toBe(true);
  expect(present(await turnsOf("gpt-5.5")).promptCacheRetentions).toEqual(["24h"]);
  expect(present(await turnsOf("gpt-6.2-sol-2026-11-20")).explicitPromptCache).not.toBe(true);
  expect(present(await turnsOf("gpt-5-5")).promptCacheRetentions).not.toEqual(["24h"]);
});

// 4759: a sampler the capability states but the wire has no field for. The old package's V4 options builder reads only
// the modelled fields, so the sampler vanishes; the rebuilt sampling plan names it.
// Thinking off, because a thinking Claude turn withholds the temperature the cases use as their control.
const UNCARRIED_SAMPLER = { minP: 0.05 } as const;
const SAMPLER_WIRES = ["anthropic-messages", "google-generative-ai"] as const;

function namesMinP(events: readonly { readonly kind: string }[]): boolean {
  return events.some((event) => event.kind === "warning" && "message" in event && typeof event.message === "string" && event.message.includes("minP"));
}

test.each(SAMPLER_WIRES)("4759, old column: a stated min-p is lost on the %s wire with no warning", async (wire) => {
  const capability = oldChatCapability({ sampling: { temperature: { min: 0, max: 1 }, minP: { min: 0, max: 1 } } });
  const turn = await driveOld(wire, { script: SCRIPT, capability, params: { ...UNCARRIED_SAMPLER, temperature: 0.5, effort: "none" } });
  expect(turn.captured.length).toBeGreaterThan(0);
  // The control: the stated temperature reaches the body, so the sampling did resolve.
  expect(JSON.stringify(turn.captured[0])).toContain("0.5");
  expect(JSON.stringify(turn.captured[0])).not.toContain("0.05");
  expect(namesMinP(turn.turn.events)).toBe(false);
});

test.each(SAMPLER_WIRES)("4759, new column: a stated min-p on the %s wire is named in a drop warning", async (wire) => {
  const capability = chatCapability({ sampling: { temperature: { min: 0, max: 1 }, minP: { min: 0, max: 1 } } });
  const turn = await driveChat(wire, { script: SCRIPT, capability, params: { ...UNCARRIED_SAMPLER, temperature: 0.5, effort: "none" } });
  expect(turn.captured.length).toBeGreaterThan(0);
  expect(JSON.stringify(turn.captured[0])).toContain("0.5");
  expect(JSON.stringify(turn.captured[0])).not.toContain("0.05");
  expect(namesMinP(turn.turn.events)).toBe(true);
});

// 4668: the old package reads only the route's own tiers. The new column is
// `tests/inference-next/capability/sources/sibling-route/cross-route-restart.int.test.ts`, which drives the same rows
// through the rebuilt root after a restart.
test("4668, old column: a direct route keeps the floor's guessed window while the router's catalog states one", async () => {
  const routerWindow = 640_000;
  const model = "deepseek-v9-pro";
  await using root = await createOldRoot({
    providerFetch: (input, init): Promise<Response> => {
      const url = new URL(new Request(input, init).url);
      const rows = url.hostname === "openrouter.ai" && !url.searchParams.has("output_modalities");
      const routerRow = { id: `deepseek/${model}`, name: model, ["context_length"]: routerWindow, architecture: { ["input_modalities"]: ["text"] } };
      return Promise.resolve(Response.json({ object: "list", data: rows ? [routerRow] : [{ id: model, object: "model" }] }));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const windowOf = async (providerId: "openrouter" | "deepseek", id: string): Promise<GenerationCapability["context"]> => {
    const credential = await root.services.credentials.add({ principal, provider: providerId, key: OLD_KEY });
    const row = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model: id });
    const { capability } = await root.services.connection.capabilities({ principal, connectionId: row.id, signal: new AbortController().signal });
    if (capability.kind !== "generation") {
      throw new Error(`${id} resolved as ${capability.kind}`);
    }
    return capability.generation.context;
  };
  // The control: the router's own route reads the window, so the catalog the direct route could read is warm.
  expect((await windowOf("openrouter", `deepseek/${model}`)).window).toBe(routerWindow);
  const direct = await windowOf("deepseek", model);
  expect(direct.window).not.toBe(routerWindow);
  expect(direct.windowEstimated).toBe(true);
});

// 4756: `@ai-sdk/openai`'s chat model gates the request on its own side: it removes the samplers a reasoning model refuses and
// rewrites a schema OpenAI's grammar refuses, with a warning for each. The old package builds the OpenAI row's chat route with
// the compatible factory, which does neither. The new column is
// `tests/inference-next/backends/openai-compat/openai-native-gating.int.test.ts`, which drives the same turn through the rebuilt
// root, a cell for each model the SDK's capability table tells apart.
test("4756, old column: a reasoning model is sent all four samplers and a tool's schema as written, with no warning", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createOldRoot({ providerFetch: server.execute });
  const schema = {
    type: "object",
    properties: { labels: { type: "object", propertyNames: { type: "string" } }, slug: { type: "string", pattern: "^(?=.*[a-z])[a-z-]+$" } },
  } as const;
  const connection = await wireOldConnection(root, {
    task: "chat",
    providerId: "openai",
    model: "gpt-5.4",
    capability: oldGenerationCapability({
      sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, frequencyPenalty: { min: -2, max: 2 }, presencePenalty: { min: -2, max: 2 } },
    }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    api: "chat-completions",
    connection,
    chatId: makeChatId(),
    params: { temperature: 0.7, topP: 0.9, frequencyPenalty: 0.3, presencePenalty: 0.2, effort: "medium" },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
    tools: [{ name: "lookup", description: "Look one thing up.", parameters: schema }],
  });
  const [first] = recorded;
  // The control: the same body carries the request, so the absences below are the factory and not an empty fixture.
  expect(first?.body).toMatchObject({ model: "gpt-5.4", ["reasoning_effort"]: "medium" });
  expect(first?.body).toMatchObject({ temperature: 0.7, ["top_p"]: 0.9, ["frequency_penalty"]: 0.3, ["presence_penalty"]: 0.2 });
  expect(JSON.stringify(first?.body)).toContain("propertyNames");
  expect(JSON.stringify(first?.body)).toContain("(?=");
  expect(turn.events.filter((event) => event.kind === "warning")).toEqual([]);
});
