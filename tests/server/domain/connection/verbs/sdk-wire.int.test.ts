// @subject packages/inference/src/backends/agent-sdk/wire-read.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/inference/src/backends/agent-sdk/catalog.ts
import type { ModelDelta } from "@orb/contracts/inference";
import { ANTHROPIC_API_KEY_ENV } from "@orb/contracts/preset";
import { FIRST_PARTY_API_PROVIDER } from "@orb/contracts/providers";
import type { ToolCallInput } from "@orb/inference";
import { ProviderError, toChatRequest } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { vi } from "vitest";
import { z } from "zod";
import { MCP_NAMESPACE, MCP_SERVER_VERSION } from "#inference/backends/agent-sdk/translate.ts";
import { MALFORMED_EXTERNAL_MESSAGE } from "#inference/backends/agent-sdk/wire-read-copy.ts";
import { MODEL, rootFor, SDK_TOKEN, savedConnection } from "./sdk-wire.fixtures.ts";

const PROBE_PARAMETERS = {
  type: "object",
  properties: { label: { type: "string" } },
  required: ["label"],
  additionalProperties: false,
};
const probeReportSchema = z.object({
  servers: z.array(z.string()),
  allowedTools: z.string(),
  replies: z.array(
    z.object({
      result: z
        .object({
          serverInfo: z.json().optional(),
          tools: z.array(z.object({ name: z.string() })).optional(),
          content: z.json().optional(),
        })
        .optional(),
    }),
  ),
});

test("native SDK numeric accounting preserves two real model costs without coercion", { tags: "slow" }, async () => {
  await using root = await rootFor("valid");
  const connection = await savedConnection(root);
  const observed: (number | null)[] = [];
  const result = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      signal: new AbortController().signal,
      connection,
      params: {},
      systemPrompt: { static: "", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "wire control" }] }],
      onObservedResult: (value) => {
        observed.push(value.usage.costUsd);
        return Promise.resolve();
      },
    }),
  );
  expect(result.reply).toBe("native wire reply");
  expect(result.usage.costUsd).toBe(3);
  expect(observed).toEqual([3]);
});

test("the mounted tool server keeps the namespace every tool name is prefixed with, and answers the runtime's handshake", { tags: "slow" }, async () => {
  await using root = await rootFor("mcp-probe");
  const connection = await savedConnection(root);
  const calls: ToolCallInput[] = [];
  const result = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      signal: new AbortController().signal,
      connection,
      params: {},
      systemPrompt: { static: "", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "wire control" }] }],
      tools: {
        offer: {
          definitions: [
            {
              type: "function",
              name: "probe",
              description: "Record the probe.",
              inputSchema: present(toolInputOf(PROBE_PARAMETERS)),
              inputShape: { label: z.string() },
            },
          ],
          execute: (call) => {
            calls.push(call);
            return Promise.resolve({ text: "probed", isError: false });
          },
          turnLimit: 1,
        },
      },
    }),
  );
  const wire = probeReportSchema.parse(JSON.parse(result.reply));
  expect(wire.allowedTools).toBe(`mcp__${MCP_NAMESPACE}__*`);
  expect(wire.servers).toEqual([MCP_NAMESPACE]);
  expect(wire.replies[0]?.result?.serverInfo).toEqual({ name: MCP_NAMESPACE, version: MCP_SERVER_VERSION });
  expect(wire.replies[1]?.result?.tools?.map((tool) => tool.name)).toEqual(["probe"]);
  expect(wire.replies[2]?.result?.content).toEqual([{ type: "text", text: "probed" }]);
  expect(calls).toEqual([{ toolCallId: "mcp_probe_1", name: "probe", arguments: '{"label":"wire"}' }]);
});

test.each(["bad-cost", "bad-tokens", "bad-text"])(
  "native SDK %s refuses before a malformed terminal can reach the observer",
  { tags: "slow" },
  async (mode) => {
    await using root = await rootFor(mode);
    const connection = await savedConnection(root);
    const observed: (number | null)[] = [];
    await expect(
      root.app.runtime.executor.runChatTurn(
        toChatRequest({
          signal: new AbortController().signal,
          connection,
          params: {},
          systemPrompt: { static: "", dynamic: "" },
          history: [{ role: "user", content: [{ type: "text", text: "wire control" }] }],
          onObservedResult: (value) => {
            observed.push(value.usage.costUsd);
            return Promise.resolve();
          },
        }),
      ),
    ).rejects.toThrow(MALFORMED_EXTERNAL_MESSAGE);
    expect(observed).toEqual([]);
  },
);

test("native SDK model discovery parses the actual valid control response", { tags: "slow" }, async () => {
  await using root = await rootFor("valid");
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  const listing = await root.services.connection.catalogModels({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });
  expect(listing).toMatchObject({ listed: true, models: [{ id: MODEL }] });
});

test.each(["valid", "bad-account"])("native SDK %s account diagnostics retain the existing best-effort policy", { tags: "slow" }, async (mode) => {
  await using root = await rootFor(mode);
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  const verified = await root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });
  expect(verified.ok).toBe(true);
  expect(verified.costUsd).toBe(3);
  expect(verified.account).toEqual(mode === "bad-account" ? undefined : { email: "native@example.test", apiProvider: FIRST_PARTY_API_PROVIDER });
});

// The runtime reports the variable it read its credential from; a row's own sign-in is healthy, the other sign-in's is the
// canary that a credential the connection does not carry reached the child.
test.each([
  { auth: "oauthToken", mode: "valid", warns: false },
  { auth: "oauthToken", mode: "api-key", warns: true },
  { auth: "apiKey", mode: "api-key", warns: false },
  { auth: "apiKey", mode: "valid", warns: true },
] as const)("native SDK verify warns when a $auth row's credential source is not its own: $mode", { tags: "slow" }, async ({ auth, mode, warns }) => {
  await using root = await rootFor(mode);
  const connection = await savedConnection(root, auth);
  const principal = await root.principalFor(root.ownerId);
  using warning = vi.spyOn(root.logger, "warn");
  const verified = await root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });
  expect(verified.apiKeySource).toBe(mode === "api-key" ? ANTHROPIC_API_KEY_ENV : "none");
  // Other warnings (a probe the runtime closes) are not this canary: select it by the credential source it names.
  expect(warning.mock.calls.map(([fields]) => fields).filter((fields) => typeof fields === "object" && fields !== null && "apiKeySource" in fields)).toEqual(
    warns ? [{ apiKeySource: verified.apiKeySource, apiProvider: FIRST_PARTY_API_PROVIDER }] : [],
  );
});

test("native SDK verify with no init frame states no credential source and still warns it cannot vouch for the credential", { tags: "slow" }, async () => {
  await using root = await rootFor("no-init");
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  using warning = vi.spyOn(root.logger, "warn");
  const verified = await root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });
  // Positive control: the turn itself ran and answered; only the source is absent, not a placeholder.
  expect(verified.ok).toBe(true);
  expect(verified).not.toHaveProperty("apiKeySource");
  expect(warning.mock.calls.some(([fields]) => typeof fields === "object" && fields !== null && "apiKeySource" in fields)).toBe(true);
});

test("native SDK metadata projects actual events and deltas without changing paid-result accounting", { tags: "slow" }, async () => {
  await using root = await rootFor("metadata");
  const connection = await savedConnection(root);
  const caller = await root.internalCallerFor(root.ownerId);
  const room = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat;
  const events: string[] = [];
  const deltas: ModelDelta[] = [];
  const result = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      signal: new AbortController().signal,
      connection,
      chatId: room.id,
      onDelta: (delta) => deltas.push(delta),
      onEvent: (event) => events.push(event.kind),
      params: {},
      systemPrompt: { static: "", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "wire control" }] }],
    }),
  );
  expect(result.usage.costUsd).toBe(3);
  // The runtime's `thinking_tokens` frame is its own guess, so the count is marked as an estimate.
  expect(result.usage).toMatchObject({ reasoningTokens: 1, reasoningTokenProvenance: "estimated" });
  expect([...new Set(events)].toSorted()).toEqual(["api_retry", "auth_status", "compaction", "model_downgrade", "rate_limit", "refusal", "status"]);
  expect(result.events).toContainEqual(expect.objectContaining({ kind: "compaction", trigger: "auto", preTokens: 3, postTokens: 2 }));
  expect(result.events).toContainEqual(expect.objectContaining({ kind: "refusal", retried: true, fallbackModel: `${MODEL}-fallback` }));
  expect(result.rateLimit).toMatchObject({ status: "allowed", utilization: 0.1, isUsingOverage: false });
  // The turn's callback sees the bare delta; the engine stamps the room key once, on the bus event it emits.
  expect(deltas).toEqual([{ kind: "text", text: "native delta" }]);
});

test.each([
  "bad-meta-compact",
  "bad-meta-retry",
  "bad-meta-status",
  "bad-meta-thinking",
  "bad-meta-refusal",
  "bad-meta-fallback",
  "bad-meta-limit",
  "bad-meta-auth",
  "bad-meta-delta",
])("native SDK %s refuses before its invalid event or terminal observation", { tags: "slow" }, async (mode) => {
  await using root = await rootFor(mode);
  const connection = await savedConnection(root);
  const caller = await root.internalCallerFor(root.ownerId);
  const room = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat;
  const events: string[] = [];
  const deltas: ModelDelta[] = [];
  const observed: (number | null)[] = [];
  await expect(
    root.app.runtime.executor.runChatTurn(
      toChatRequest({
        signal: new AbortController().signal,
        connection,
        chatId: room.id,
        onDelta: (delta) => deltas.push(delta),
        onEvent: (event) => events.push(event.kind),
        onObservedResult: (value) => {
          observed.push(value.usage.costUsd);
          return Promise.resolve();
        },
        params: {},
        systemPrompt: { static: "", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "wire control" }] }],
      }),
    ),
  ).rejects.toThrow(MALFORMED_EXTERNAL_MESSAGE);
  expect(events).toEqual([]);
  expect(deltas).toEqual([]);
  expect(observed).toEqual([]);
});

test("native SDK malformed property paths never survive in error serialization or the actual logger", { tags: "slow" }, async ({ ids }) => {
  await using root = await rootFor("bad-secret-path");
  const connection = await savedConnection(root);
  const observed: (number | null)[] = [];
  const failure = await root.app.runtime.executor
    .runChatTurn(
      toChatRequest({
        signal: new AbortController().signal,
        connection,
        params: {},
        systemPrompt: { static: "", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "wire error hygiene" }] }],
        onObservedResult: (value) => {
          observed.push(value.usage.costUsd);
          return Promise.resolve();
        },
      }),
    )
    .then(
      () => {
        throw new Error("malformed native SDK result unexpectedly succeeded");
      },
      (error: unknown) => {
        if (!(error instanceof ProviderError)) {
          throw new Error("native SDK returned a non-provider refusal", { cause: error });
        }
        return error;
      },
    );
  const caseId = ids.uuid();
  root.logger.error({ err: failure, caseId }, "native SDK malformed wire refusal");
  const logged = root.observability.logLines(100).filter((line) => line.includes(caseId));
  expect(logged).toHaveLength(1);
  expect(logged.join("\n")).not.toContain(SDK_TOKEN);
  expect(JSON.stringify(root.observability.serializeError(failure))).not.toContain(SDK_TOKEN);
  expect(failure.message).toBe(MALFORMED_EXTERNAL_MESSAGE);
  expect(failure.toLog()).toMatchObject({ kind: "invalid", retryable: false });
  expect(JSON.stringify(failure.toLog())).not.toContain(SDK_TOKEN);
  expect(failure.cause).toBeUndefined();
  expect(observed).toEqual([]);
});
