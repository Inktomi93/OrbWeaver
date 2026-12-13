// @subject packages/inference/src/capability/sources/curated/local-servers.ts
// An authored provider row has no curated row of its own, so an OpenAI-compatible one is an unknown server and takes
// the Custom endpoint's sampler set through the `origin` match member. A Messages-wire authored row is not an
// OpenAI-compatible server and takes none.
import type { ProviderId, RouteKey, SamplerKnob } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, leafAt, modelIdSchema, providerIdSchema, SAMPLER_KNOBS, WIRE, winnerOf } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { makeProviderRowInput, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { seedRecallRoom } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { curatedRows } from "#inference/capability/sources/curated/loader.ts";
import type { SseEvent } from "../conformance/transport.fixtures.ts";
import { eventResponse, scriptedResponses } from "../conformance/transport.fixtures.ts";
import { createRuntimeRoot, OPENROUTER_MESSAGES, wireConnection } from "../roles/runtime.fixtures.ts";

const AUTHORED = makeProviderRowInput("acme-box", { label: "Acme box" });
const AUTHORED_ID = providerIdSchema.parse(AUTHORED.id);
const CUSTOM_ID = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const PLAIN_MODEL = "vendor/plain-model";
const TEMPERATURE = 0.7;

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

function takenKnobs(resolved: Resolved<"chat">): readonly SamplerKnob[] {
  const sampling = resolved.capability.kind === "generation" ? resolved.capability.generation.sampling : {};
  return SAMPLER_KNOBS.filter((knob) => sampling[knob] !== undefined && sampling[knob] !== false);
}

/** The cite on the winning attempt of the connection's sampling fact: the row the fold took its set from. */
function samplingSource(resolved: Resolved<"chat">): string | undefined {
  const leaf = resolved.facts.kind === "generation" ? leafAt(resolved.facts.leaves, ["sampling"]) : undefined;
  return winnerOf(leaf)?.cite?.cite;
}

/** The cite the curated tier states for a plain model on `provider`'s chat-completions route. */
function curatedCite(provider: ProviderId): string | undefined {
  const route: RouteKey = { provider, wire: WIRE.openaiCompat, api: "chat-completions", path: null, nativeChat: null, samplerEnvelope: null };
  return curatedRows({ model: modelIdSchema.parse(PLAIN_MODEL), route }).findLast((row) => row.generation?.sampling !== undefined)?.evidence?.cite;
}

async function authoredConnection(root: Root): Promise<Resolved<"chat">> {
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: AUTHORED });
  return await wireConnection(root, { task: "chat", providerId: AUTHORED_ID, model: PLAIN_MODEL });
}

test("an authored OpenAI-compatible row takes the Custom endpoint's sampler set, from the authored-row source", async () => {
  await using root = await createRuntimeRoot();
  const authored = await authoredConnection(root);
  const custom = await wireConnection(root, { task: "chat", providerId: CUSTOM_ID, model: PLAIN_MODEL });

  // The OpenAI chat standard: what an unknown OpenAI-compatible server is offered, with none of one server's extras.
  const stock = ["temperature", "topP", "frequencyPenalty", "presencePenalty", "seed", "logitBias", "stop"];
  expect(takenKnobs(authored)).toEqual(stock);
  expect(takenKnobs(custom)).toEqual(stock);
  // The set is named by the row written for authored servers, not by the Custom endpoint's own row.
  const authoredCite = present(curatedCite(AUTHORED_ID));
  expect(samplingSource(authored)).toBe(authoredCite);
  expect(authoredCite).not.toBe(curatedCite(CUSTOM_ID));
});

test("an authored Messages-wire row is not an OpenAI-compatible server and takes no sampler", async () => {
  await using root = await createRuntimeRoot();
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: OPENROUTER_MESSAGES });
  const messages = await wireConnection(root, { task: "chat", providerId: OPENROUTER_MESSAGES.id, model: PLAIN_MODEL });
  expect(takenKnobs(messages)).toEqual([]);
});

function chunk(delta: Record<string, unknown>, finish: string | null): SseEvent {
  return {
    event: "",
    data: {
      id: "chatcmpl-fixture",
      object: "chat.completion.chunk",
      created: 1,
      model: PLAIN_MODEL,
      choices: [{ index: 0, delta, ["finish_reason"]: finish }],
    },
  };
}

test("a temperature set on an authored OpenAI-compatible row reaches the request body", async () => {
  const recorded: RecordedRequest[] = [];
  using server = scriptedResponses([(): Response => eventResponse([chunk({ role: "assistant", content: "Hi." }, null), chunk({}, "stop")])], recorded);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await authoredConnection(root);
  await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    chatId: await seedRecallRoom(await root.internalCallerFor(root.ownerId)),
    params: { temperature: TEMPERATURE },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  expect(recorded.map((request) => request.body["temperature"])).toEqual([TEMPERATURE]);
});
