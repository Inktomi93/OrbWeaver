// Raw external process bytes only: a stand-in for the SDK's runtime that runs scripted tool rounds itself, as the
// runtime does, calling each tool through the in-process MCP server and asking the host's PostToolBatch hooks after
// every round. A hook that answers `continue: false` ends the turn there, and the reply names its stop reason.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { readSdkProcessInput } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { parseSdkStdinMessage, writeSdkControlReply } from "../../../../support/node/sdk-process-control.ts";

/** The scripted rounds: each round's calls by tool name, and an optional pause after one round until the case says go. */
export const sdkRoundsScriptSchema = z.object({
  rounds: z.array(z.array(z.object({ name: z.string(), args: z.record(z.string(), z.unknown()) }))),
  hold: z.object({ afterRound: z.int(), dir: z.string() }).optional(),
  usage: z.object({ input: z.int(), output: z.int() }),
});
export type SdkRoundsScript = z.infer<typeof sdkRoundsScriptSchema>;

/** The file the child writes when it pauses, and the one it waits for. */
export const SDK_ROUNDS_HOLD_FILES = { ready: "ready", go: "go" } as const;
/** The reply's opening when a hook stopped the turn; the stop reason follows it. */
export const SDK_ROUNDS_STOPPED = "stopped after round ";
const HOLD_POLL_MS = 10;

const lineSchema = z.object({
  type: z.string(),
  ["request_id"]: z.string().optional(),
  request: z.looseObject({ subtype: z.string() }).optional(),
  response: z.looseObject({ ["request_id"]: z.string(), response: z.unknown().optional() }).optional(),
});
type Line = z.infer<typeof lineSchema>;
const hooksSchema = z.object({ ["PostToolBatch"]: z.array(z.object({ hookCallbackIds: z.array(z.string()) })).optional() });
const hookOutputSchema = z.looseObject({ continue: z.boolean().optional(), stopReason: z.string().optional() });

function write(value: object): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

interface Wire {
  readonly script: SdkRoundsScript;
  readonly model: string;
  readonly sessionId: string;
  readonly frameId: (name: "init" | "assistant" | "result") => string;
  readonly servers: string[];
  readonly hookIds: string[];
  readonly request: (body: object) => Promise<unknown>;
}

function finish(wire: Wire, reply: string): void {
  const { script, model } = wire;
  const common = { ["session_id"]: wire.sessionId };
  write({ ...common, uuid: wire.frameId("init"), type: "system", subtype: "init", apiKeySource: "none", model });
  write({
    ...common,
    uuid: wire.frameId("assistant"),
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: reply }], ["stop_reason"]: "end_turn" },
  });
  const tokens = { inputTokens: script.usage.input, outputTokens: script.usage.output, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
  write({
    ...common,
    uuid: wire.frameId("result"),
    type: "result",
    subtype: "success",
    ["duration_ms"]: 1,
    ["duration_api_ms"]: 1,
    ["is_error"]: false,
    // The real runtime sends a null status on a turn that met no API error.
    ["api_error_status"]: null,
    ["num_turns"]: 1,
    result: reply,
    ["stop_reason"]: "end_turn",
    ["total_cost_usd"]: 0,
    usage: { ["input_tokens"]: script.usage.input, ["output_tokens"]: script.usage.output, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 },
    modelUsage: { [model]: { ...tokens, costUSD: 0, webSearchRequests: 0, contextWindow: 200_000, maxOutputTokens: 8192 } },
    ["permission_denials"]: [],
  });
}

const mcp = (wire: Wire, method: string, params: object): Promise<unknown> =>
  wire.request({ subtype: "mcp_message", ["server_name"]: wire.servers[0], message: { jsonrpc: "2.0", id: method, method, params } });

// Pause after the scripted round until the case writes its go file, so the case can change the host between rounds.
async function holdAfter(script: SdkRoundsScript, round: number): Promise<void> {
  if (script.hold?.afterRound !== round) {
    return;
  }
  writeFileSync(join(script.hold.dir, SDK_ROUNDS_HOLD_FILES.ready), "");
  while (!existsSync(join(script.hold.dir, SDK_ROUNDS_HOLD_FILES.go))) {
    await sleep(HOLD_POLL_MS);
  }
}

// Every PostToolBatch hook the host registered, asked in turn: the first stop reason, or null to run another round.
async function askHooks(wire: Wire, round: number, calls: SdkRoundsScript["rounds"][number]): Promise<string | null> {
  const toolCalls = calls.map((call, at) => ({ ["tool_name"]: call.name, ["tool_input"]: call.args, ["tool_use_id"]: `round-${String(round)}-${String(at)}` }));
  for (const callbackId of wire.hookIds) {
    const output = hookOutputSchema.parse(
      await wire.request({
        subtype: "hook_callback",
        ["callback_id"]: callbackId,
        input: { ["session_id"]: wire.sessionId, ["transcript_path"]: "", cwd: process.cwd(), ["hook_event_name"]: "PostToolBatch", ["tool_calls"]: toolCalls },
      }),
    );
    if (output.continue === false) {
      return output.stopReason ?? "";
    }
  }
  return null;
}

async function turn(wire: Wire): Promise<void> {
  await mcp(wire, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "sdk-rounds-child", version: "0" } });
  await mcp(wire, "tools/list", {});
  for (const [index, calls] of wire.script.rounds.entries()) {
    for (const call of calls) {
      await mcp(wire, "tools/call", { name: call.name, arguments: call.args });
    }
    await holdAfter(wire.script, index + 1);
    const stopped = await askHooks(wire, index + 1, calls);
    if (stopped !== null) {
      finish(wire, `${SDK_ROUNDS_STOPPED}${String(index + 1)}: ${stopped}`);
      return;
    }
  }
  finish(wire, `ran ${String(wire.script.rounds.length)} rounds`);
}

// The initialize request names the tool servers and the hook callbacks the host registered.
function initialize(wire: Wire, message: Line): void {
  const request = message.request ?? { subtype: "initialize" };
  wire.servers.push(...z.array(z.string()).parse(request["sdkMcpServers"] ?? []));
  wire.hookIds.push(...(hooksSchema.parse(request["hooks"] ?? {}).PostToolBatch?.flatMap((matcher) => matcher.hookCallbackIds) ?? []));
  const models = [{ value: wire.model, displayName: wire.model, description: "Scripted rounds model" }];
  write({
    type: "control_response",
    response: { subtype: "success", ["request_id"]: message.request_id, response: { commands: [], agents: [], models, account: {}, ["hooks_applied"]: true } },
  });
}

async function run(): Promise<void> {
  const { sdkSessionId, frameId, lines } = await readSdkProcessInput();
  const pending = new Map<string, (response: unknown) => void>();
  let sent = 0;
  const wire: Wire = {
    script: sdkRoundsScriptSchema.parse(JSON.parse(process.argv[2] ?? "null")),
    model: process.argv[3] ?? "",
    sessionId: sdkSessionId,
    frameId,
    servers: [],
    hookIds: [],
    request: (body) => {
      sent += 1;
      const id = `rounds-${String(sent)}`;
      write({ type: "control_request", ["request_id"]: id, request: body });
      return new Promise((resolve) => pending.set(id, resolve));
    },
  };
  for await (const line of lines) {
    const message = lineSchema.parse(JSON.parse(line));
    if (message.type === "control_response") {
      pending.get(message.response?.request_id ?? "")?.(message.response?.response);
    } else if (message.request?.subtype === "initialize") {
      initialize(wire, message);
    } else if (message.type === "user") {
      turn(wire).catch((error: unknown) => {
        process.stderr.write(`${String(error)}\n`);
        process.exit(1);
      });
    } else if (!writeSdkControlReply(parseSdkStdinMessage(line))) {
      throw new Error(`unscripted SDK input ${message.type} ${message.request?.subtype ?? ""}`);
    }
  }
}

if (import.meta.main) {
  await run();
}
