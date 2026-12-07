// Raw external process bytes only: a stand-in for the SDK's runtime that runs scripted tool rounds itself, as the
// runtime does, calling each of a round's calls through the in-process MCP server one after another and asking the
// host's PostToolBatch hooks once after the whole round. A hook that answers `continue: false` ends the turn there with
// the frames the real runtime sends: `terminal_reason: hook_stopped`, an empty result, and never the hook's stop reason,
// which the runtime shows to no output. A case that needs the reason the host's hook answered with names a file for the
// child to write it to.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { readSdkProcessInput } from "@orb/testkit/node/helpers";
import { parseSdkStdinMessage, writeSdkControlReply } from "@orb/testkit/sdk";
import { z } from "zod";

/** The scripted rounds: each round's calls by tool name, and an optional pause after the script's nth call (counted
 *  across rounds from 1) until the case says go. */
export const sdkRoundsScriptSchema = z.object({
  rounds: z.array(z.array(z.object({ name: z.string(), args: z.record(z.string(), z.unknown()) }))),
  hold: z.object({ afterCall: z.int(), dir: z.string() }).optional(),
  /** Write the stop reason a host hook answered with to this file, when a hook ends the turn. */
  stopReasonFile: z.string().optional(),
  /** End the turn's stream after this round, writing no result frame, as the runtime's cut turn does. */
  truncateAfterRound: z.int().optional(),
  /** Repeat `call` once a round, asking the host's hooks after each, until the runtime's own turn ceiling
   *  (`--max-turns`) is spent — then close the turn as the runtime does on a loop that never stopped: an error result
   *  naming `error_max_turns`, never a reply. */
  untilMaxTurns: z.object({ name: z.string(), args: z.record(z.string(), z.unknown()) }).optional(),
  usage: z.object({ input: z.int(), output: z.int() }),
});
export type SdkRoundsScript = z.infer<typeof sdkRoundsScriptSchema>;

/** The file the child writes when it pauses, and the one it waits for. */
export const SDK_ROUNDS_HOLD_FILES = { ready: "ready", go: "go" } as const;
/** The model's text on a turn a hook stopped, then the round it stopped after: the runtime adds no stop reason. */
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

// A turn's closing frames. A hook stop ends as the real runtime's does: the result frame says `hook_stopped` after a
// round of tool use, and its result text is empty.
function finish(wire: Wire, reply: string, hookStopped: boolean): void {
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
    result: hookStopped ? "" : reply,
    ["stop_reason"]: hookStopped ? "tool_use" : "end_turn",
    ...(hookStopped ? { ["terminal_reason"]: "hook_stopped" } : {}),
    ["total_cost_usd"]: 0,
    usage: { ["input_tokens"]: script.usage.input, ["output_tokens"]: script.usage.output, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 },
    modelUsage: { [model]: { ...tokens, costUSD: 0, webSearchRequests: 0, contextWindow: 200_000, maxOutputTokens: 8192 } },
    ["permission_denials"]: [],
  });
}

const mcp = (wire: Wire, method: string, params: object): Promise<unknown> =>
  wire.request({ subtype: "mcp_message", ["server_name"]: wire.servers[0], message: { jsonrpc: "2.0", id: method, method, params } });

/** The runtime's own turn ceiling, as the SDK writes it: one argv, `--max-turns=<n>`. */
function maxTurnsOf(argv: readonly string[]): number {
  const flag = argv.find((argument) => argument.startsWith("--max-turns="));
  if (flag === undefined) {
    throw new Error("sdk-rounds-child: the untilMaxTurns mode needs the runtime's own --max-turns");
  }
  return z.int().parse(Number(flag.slice("--max-turns=".length)));
}

// The runtime's ceiling stop: a result ERROR, never a reply. `errors` stays empty on purpose, so the application's
// fallback label names the subtype (`error_max_turns`) — the name a case can assert without inventing upstream prose.
function finishMaxTurns(wire: Wire, rounds: number): void {
  const { script, model } = wire;
  const common = { ["session_id"]: wire.sessionId };
  write({ ...common, uuid: wire.frameId("init"), type: "system", subtype: "init", apiKeySource: "none", model });
  const tokens = { inputTokens: script.usage.input, outputTokens: script.usage.output, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
  write({
    ...common,
    uuid: wire.frameId("result"),
    type: "result",
    subtype: "error_max_turns",
    ["duration_ms"]: 1,
    ["duration_api_ms"]: 1,
    ["is_error"]: true,
    ["num_turns"]: rounds,
    ["stop_reason"]: "tool_use",
    errors: [],
    ["total_cost_usd"]: 0,
    usage: { ["input_tokens"]: script.usage.input, ["output_tokens"]: script.usage.output, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 },
    modelUsage: { [model]: { ...tokens, costUSD: 0, webSearchRequests: 0, contextWindow: 200_000, maxOutputTokens: 8192 } },
    ["permission_denials"]: [],
  });
}

// Pause after the scripted call until the case writes its go file, so the case can change the host between two calls,
// in one round or across two.
async function holdAfter(script: SdkRoundsScript, call: number): Promise<void> {
  if (script.hold?.afterCall !== call) {
    return;
  }
  writeFileSync(join(script.hold.dir, SDK_ROUNDS_HOLD_FILES.ready), "");
  while (!existsSync(join(script.hold.dir, SDK_ROUNDS_HOLD_FILES.go))) {
    await sleep(HOLD_POLL_MS);
  }
}

// Every PostToolBatch hook the host registered, asked in turn: whether one stopped the turn. Its stop reason reaches no
// output, as in the real runtime; it is written to the script's file only for the case that reads it.
async function askHooks(wire: Wire, round: number, calls: SdkRoundsScript["rounds"][number]): Promise<boolean> {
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
      if (wire.script.stopReasonFile !== undefined) {
        writeFileSync(wire.script.stopReasonFile, output.stopReason ?? "");
      }
      return true;
    }
  }
  return false;
}

async function turn(wire: Wire): Promise<void> {
  await mcp(wire, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "sdk-rounds-child", version: "0" } });
  await mcp(wire, "tools/list", {});
  if (wire.script.untilMaxTurns !== undefined) {
    await untilMaxTurns(wire, wire.script.untilMaxTurns);
    return;
  }
  let made = 0;
  for (const [index, calls] of wire.script.rounds.entries()) {
    for (const call of calls) {
      await mcp(wire, "tools/call", { name: call.name, arguments: call.args });
      made += 1;
      await holdAfter(wire.script, made);
    }
    if (await askHooks(wire, index + 1, calls)) {
      finish(wire, `${SDK_ROUNDS_STOPPED}${String(index + 1)}`, true);
      return;
    }
    // The runtime's stream dies here: the calls above ran, and no result frame ever names the turn's end.
    if (wire.script.truncateAfterRound === index + 1) {
      process.exit(0);
    }
  }
  finish(wire, `ran ${String(wire.script.rounds.length)} rounds`, false);
}

// A model that never stops calling: one round of `call` per assistant turn, hooks asked after each as the runtime asks
// them, until the runtime's own ceiling is spent. The runtime counts assistant turns, so the ceiling admits one round
// per turn; the call after the last admitted turn is never made.
async function untilMaxTurns(wire: Wire, call: NonNullable<SdkRoundsScript["untilMaxTurns"]>): Promise<void> {
  const cap = maxTurnsOf(process.argv);
  for (let round = 1; round <= cap; round += 1) {
    await mcp(wire, "tools/call", { name: call.name, arguments: call.args });
    if (await askHooks(wire, round, [call])) {
      finish(wire, `${SDK_ROUNDS_STOPPED}${String(round)}`, true);
      return;
    }
  }
  finishMaxTurns(wire, cap);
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
