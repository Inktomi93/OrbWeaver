// Controlled executable bytes only; native Query owns the SDK protocol and process lifecycle.
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { readSdkProcessInput, writeSdkControlReply } from "../../../support/node/sdk-process-control.ts";

const scenario = JSON.parse(process.argv[2]);
const { sdkSessionId, frameId, lines } = await readSdkProcessInput();
const streamUuid = frameId("stream");
let streamIndex = 0;
const servers = [];
let probe = null;

function write(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

// The runtime's half of the in-process MCP handshake, for a scenario that reads what each mounted server offers: the
// SDK-owned server answers these exactly as it answers the runtime. The report names every tool with its description.
function mcpProbe(names) {
  const steps = names.flatMap((server) => [
    { server, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "regression-edge", version: "0" } } },
    { server, method: "tools/list", params: {} },
  ]);
  const replies = [];
  const send = () => {
    const { server, method, params } = steps[replies.length];
    write({
      type: "control_request",
      ["request_id"]: `mcp-${String(replies.length)}`,
      request: { subtype: "mcp_message", ["server_name"]: server, message: { jsonrpc: "2.0", id: replies.length, method, params } },
    });
  };
  return {
    begin: send,
    answer: (message) => {
      replies.push(message.response.response["mcp_response"]);
      if (replies.length < steps.length) {
        send();
        return;
      }
      const offered = steps.flatMap((step, index) =>
        step.method === "tools/list"
          ? [{ server: step.server, tools: replies[index].result.tools.map(({ name, description }) => ({ name, description })) }]
          : [],
      );
      return JSON.stringify(offered);
    },
  };
}

// The scenario's frames, written once the turn may answer. A probing scenario states what the servers offered as the
// assistant's text, so the turn's reply carries it.
async function answer(report) {
  await sleep(scenario.delayMs ?? 0);
  for (const frame of scenario.frames ?? []) {
    const identity = frame.type === "system" ? "init" : frame.type;
    const stated =
      report !== undefined && frame.type === "assistant" ? { ...frame, message: { ...frame.message, content: [{ type: "text", text: report }] } } : frame;
    write({
      ...(frame.type === "result" ? { ["duration_ms"]: 1, result: "controlled reply" } : {}),
      ...stated,
      ["session_id"]: sdkSessionId,
      uuid: frame.type === "stream_event" ? `${streamUuid.slice(0, -12)}${streamIndex.toString(16).padStart(12, "0")}` : frameId(identity),
    });
    streamIndex += 1;
  }
  if (scenario.hang !== true) {
    process.stdout.end();
    process.stdin.destroy();
    return true;
  }
  return false;
}

for await (const line of lines) {
  const message = JSON.parse(line);
  if (message.type === "control_request" && message.request.subtype === "initialize") {
    servers.push(...(message.request.sdkMcpServers ?? []));
    write({
      type: "control_response",
      response:
        scenario.catalogError === undefined
          ? {
              subtype: "success",
              ["request_id"]: message.request_id,
              response: { commands: [], agents: [], models: scenario.models ?? [], account: {}, ["hooks_applied"]: true },
            }
          : { subtype: "error", ["request_id"]: message.request_id, error: scenario.catalogError },
    });
    continue;
  }
  if (writeSdkControlReply(message)) {
    continue;
  }
  if (message.type === "control_response" && probe !== null) {
    const report = probe.answer(message);
    if (report !== undefined && (await answer(report))) {
      break;
    }
    continue;
  }
  if (message.type !== "user") {
    throw new Error("unscripted physical regression input");
  }
  if (scenario.probeMcp === true) {
    probe = mcpProbe(servers);
    probe.begin();
    continue;
  }
  if (await answer(undefined)) {
    break;
  }
}
