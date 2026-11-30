// Raw external process bytes for the buddy loop's Agent SDK case; the installed SDK still owns Query, control routing
// and decoding. A turn that mounts the loop's tool server answers short with a large reported prompt; a turn that
// mounts none (the compaction) answers with an oversize summary as its structured output.
import process from "node:process";
import { readSdkProcessInput } from "@orb/testkit/node/helpers";
import { z } from "zod";
import type { CompactionSummary } from "#server/domain/buddy/substrate/prompt.ts";

/** The prompt tokens a tool-mounted turn reports, past the compaction threshold of the case's context size. */
const STEP_INPUT_TOKENS = 19_000;
/** A summary longer than the case's whole context size. */
const OVERSIZE_SUMMARY: CompactionSummary = {
  decisions: [],
  ruledOut: [],
  rulings: [],
  provingState: [],
  acceptance: [],
  openQuestions: [],
  nextStep: "x ".repeat(60_000),
};

const { sdkSessionId: sessionId, frameId, lines } = await readSdkProcessInput();

const inputSchema = z.object({
  type: z.string(),
  ["request_id"]: z.string().optional(),
  request: z.object({ subtype: z.string(), sdkMcpServers: z.array(z.string()).optional() }).optional(),
});

function write(value: object): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function writeTurn(model: string, toolsMounted: boolean): void {
  const reply = toolsMounted ? "Looked." : "Summarized.";
  const inputTokens = toolsMounted ? STEP_INPUT_TOKENS : 10;
  const common = { ["session_id"]: sessionId };
  write({ ...common, uuid: frameId("init"), type: "system", subtype: "init", apiKeySource: "none", model });
  write({
    ...common,
    uuid: frameId("assistant"),
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: reply }], ["stop_reason"]: "end_turn" },
  });
  const usage = { ["input_tokens"]: inputTokens, ["output_tokens"]: 10, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 };
  write({
    ...common,
    uuid: frameId("result"),
    type: "result",
    subtype: "success",
    ["duration_ms"]: 1,
    ["duration_api_ms"]: 1,
    ["is_error"]: false,
    ["num_turns"]: 1,
    result: reply,
    ...(toolsMounted ? {} : { ["structured_output"]: OVERSIZE_SUMMARY }),
    ["stop_reason"]: "end_turn",
    ["total_cost_usd"]: 0,
    usage,
    modelUsage: {
      [model]: {
        inputTokens,
        outputTokens: 10,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        costUSD: 0,
        webSearchRequests: 0,
        contextWindow: 200_000,
        maxOutputTokens: 1024,
      },
    },
    ["permission_denials"]: [],
  });
}

function controlResponse(subtype: string | undefined, model: string): object {
  if (subtype === "initialize") {
    return {
      commands: [],
      agents: [],
      ["output_style"]: "default",
      ["available_output_styles"]: [],
      ["hooks_applied"]: true,
      models: [{ value: model, displayName: "Buddy stand-in model", description: "Scripted external model" }],
      account: {},
    };
  }
  if (subtype === "get_context_usage") {
    return { totalTokens: 2, maxTokens: 200_000, percentage: (2 / 200_000) * 100, model };
  }
  throw new Error(`unscripted buddy SDK control: ${String(subtype)}`);
}

async function run(): Promise<void> {
  const model = process.argv[2];
  if (model === undefined) {
    throw new Error("the buddy SDK child requires its model");
  }
  const servers: string[] = [];
  for await (const line of lines) {
    const message = inputSchema.parse(JSON.parse(line));
    if (message.type === "control_request") {
      servers.push(...(message.request?.sdkMcpServers ?? []));
      write({
        type: "control_response",
        response: { subtype: "success", ["request_id"]: message.request_id, response: controlResponse(message.request?.subtype, model) },
      });
      continue;
    }
    if (message.type !== "user") {
      throw new Error("unscripted buddy SDK input");
    }
    writeTurn(model, servers.length > 0);
  }
}

if (import.meta.main) {
  await run();
}
