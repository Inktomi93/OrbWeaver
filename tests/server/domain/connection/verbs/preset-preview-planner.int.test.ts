// @subject packages/server/src/domain/connection/verbs/resolve.ts
// The preset preview carries what the turn's planners say about a preset on a route. An axis the planner refuses reaches
// the readout as a code alone, so its reasons go to the operator's log; a warning the turn would raise rides the carriage
// to the readout.
import type { OpenAiCompatApi, ProviderDefInput } from "@orb/contracts/inference";
import { DIALECT, providerDefSchema, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { z } from "zod";
import { PRESET_AXIS_REFUSED_EVENT } from "#server/domain/connection/verbs/resolve.ts";

const LOCAL_BASE = "http://127.0.0.1:9999/v1";
const LOG_SCAN_LIMIT = 200;
const logRecordSchema = z.looseObject({
  event: z.string().optional(),
  axis: z.string().optional(),
  codes: z.array(z.string()).optional(),
  reasons: z.array(z.string()).optional(),
});

/** A server with one route of the given api whose reasoning channel the row states. */
function serverOf(id: string, api: OpenAiCompatApi): ProviderDefInput {
  return {
    id,
    label: id,
    auth: "endpoint",
    catalog: "url",
    metered: false,
    routes: [{ wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: [api], features: { reasoningChannel: "openrouter-block" } }],
  };
}

async function previewOn(
  root: ServerTestHarness,
  server: ProviderDefInput,
  params: UserIntent,
): ReturnType<ServerTestHarness["services"]["connection"]["resolvePresetPreview"]> {
  const principal = await root.principalFor(root.ownerId);
  await root.services.connection.createAdminProvider({ principal, provider: providerDefSchema.parse(server) });
  const connection = await root.services.connection.create({
    principal,
    providerId: server.id,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: `${server.id}-model`,
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: { reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high", "max"] } },
    },
  });
  return await root.services.connection.resolvePresetPreview({
    principal,
    signal: new AbortController().signal,
    params,
    target: { kind: "connection", connectionId: connection.id },
  });
}

function refusalLogs(root: ServerTestHarness): readonly z.infer<typeof logRecordSchema>[] {
  return root.observability
    .logLines(LOG_SCAN_LIMIT)
    .map((line) => logRecordSchema.parse(JSON.parse(line)))
    .filter((record) => record.event === PRESET_AXIS_REFUSED_EVENT);
}

test("an axis the planner refuses on the previewed route is logged with the planner's reasons, and a route it carries logs none", async () => {
  await using root = await createServerHarness({ logLevel: "info" });
  // The OpenRouter reasoning block is a chat-completions body field, so a Responses route cannot spell it.
  const refused = await previewOn(root, serverOf("block-on-responses", "responses"), { effort: "high" });
  expect(refused.carriage.axes.reasoning).toEqual({ status: "refused", codes: ["planner-refused"] });
  expect(refusalLogs(root)).toEqual([
    expect.objectContaining({ axis: "reasoning", codes: ["planner-refused"], reasons: [expect.stringContaining("openrouter-block")] }),
  ]);
  // Control: the same channel on its own api carries the axis, and the preview logs nothing more.
  const carried = await previewOn(root, serverOf("block-on-chat", "chat-completions"), { effort: "high" });
  expect(carried.carriage.axes.reasoning).toMatchObject({ status: "carried" });
  expect(refusalLogs(root)).toHaveLength(1);
});

test("a warning the previewed turn raises rides the carriage, and a turn with room raises none", async () => {
  await using root = await createServerHarness();
  const server = serverOf("deep-thinker", "chat-completions");
  const cramped = await previewOn(root, server, { effort: "max", maxOutputTokens: 256 });
  expect(cramped.carriage.warnings).toEqual([expect.objectContaining({ code: WARNING_CODE.effortMayFillOutputCap })]);
  const roomy = await previewOn(root, { ...server, id: "deep-thinker-roomy" }, { effort: "high" });
  expect(roomy.carriage.warnings).toEqual([]);
});

test("a connection addressed by a session route previews that route, even where a history route beside it carries more", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const server = providerDefSchema.parse({
    id: "session-first",
    label: "Session first",
    auth: "endpoint",
    catalog: "url",
    metered: false,
    features: { catalogReader: "anthropic", diagnostics: "anthropic" },
    routes: [
      { wire: WIRE.agentSdk, apis: ["agent-sdk"] },
      { wire: WIRE.anthropicMessages, apis: ["anthropic-messages"] },
    ],
  } satisfies ProviderDefInput);
  await root.services.connection.createAdminProvider({ principal, provider: server });
  const connection = await root.services.connection.create({
    principal,
    providerId: server.id,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "session-model",
    declared: { kind: "generation", server: { detectServer: false } },
  });
  const preview = await root.services.connection.resolvePresetPreview({
    principal,
    signal: new AbortController().signal,
    params: {},
    target: { kind: "connection", connectionId: connection.id },
  });
  // The session protocol's turn never moves to a history route, so the preview stays on the route the turn is sent on.
  expect(preview.route.route.api).toBe("agent-sdk");
});
