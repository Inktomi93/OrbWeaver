// Raw external process bytes for the buddy loop's Agent SDK case; the installed SDK still owns Query, control routing
// and decoding. A turn that mounts the loop's tool server answers short with a large reported prompt; a turn that
// mounts none (the compaction) answers with an oversize summary as its structured output. Run with `overflow` and the
// prompt text a case refuses, it plays the too-long sequence instead: that prompt's tool-mounted turn is the runtime's
// `prompt_too_long` refusal, the compaction writes a summary naming a sentinel, and the resend carrying that summary
// answers success.
import process from "node:process";
import { readSdkProcessInput } from "@orb/testkit/node/helpers";
import { reloadPluginsResponse } from "@orb/testkit/sdk";
import { z } from "zod";
import type { CompactionSummary } from "#server/domain/buddy/substrate/prompt.ts";
import { COMPACTION_INSTRUCTION, CONTINUE_LINE } from "#server/domain/buddy/substrate/prompt.ts";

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

// The overflow stand-in: the runtime refuses the turn whose prompt carries the case's own text, with the terminal reason
// a provider gives for a prompt past the model's window. The summary it writes names a sentinel, so the resend's copy —
// the record with that summary in it — is the only tool-mounted turn that answers success.
const OVERFLOW = process.argv[3] === "overflow";
const REFUSED_PROMPT = process.argv[4] ?? "";
const OVERFLOW_NEXT_STEP = "settle the greeting.";
const OVERFLOW_SUMMARY: CompactionSummary = {
  decisions: [],
  ruledOut: [],
  rulings: [],
  provingState: [],
  acceptance: [],
  openQuestions: [],
  nextStep: OVERFLOW_NEXT_STEP,
};
const TOO_LONG = "prompt is too long: 208001 tokens > 200000 maximum";

const { sdkSessionId: sessionId, frameId, lines } = await readSdkProcessInput();

const inputSchema = z.object({
  type: z.string(),
  ["request_id"]: z.string().optional(),
  request: z.object({ subtype: z.string(), sdkMcpServers: z.array(z.string()).optional() }).optional(),
});

function write(value: object): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

const usage = (inputTokens: number): object => ({
  ["input_tokens"]: inputTokens,
  ["output_tokens"]: 10,
  ["cache_read_input_tokens"]: 0,
  ["cache_creation_input_tokens"]: 0,
});
// The modelUsage entry every result carries; the error result spends nothing.
const modelUsage = (model: string, inputTokens: number): object => ({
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
});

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
    usage: usage(inputTokens),
    modelUsage: modelUsage(model, inputTokens),
    ["permission_denials"]: [],
  });
}

/** The reply a tool-mounted overflow turn gives: the step after the restatement carries the loop's continue line, and
 *  every other tool-mounted turn is the first build's own step. A tool-less turn is the restatement ask. */
function overflowReply(toolsMounted: boolean, line: string): string {
  if (!toolsMounted) {
    return "Goal: greet. Next step: none.";
  }
  return line.includes(CONTINUE_LINE) ? "Made it." : "Looked.";
}

/** One overflow-case turn, read from the prompt the runtime sends: each turn's line is only the new user text, the
 *  session's history living in the runtime's own store. A tool-mounted prompt naming the refused text is the provider's
 *  too-long refusal; a tool-less one carrying the compaction ask writes the summary, and any other tool-less one is the
 *  restatement ask. The step after the restatement ends with the loop's continue line. */
function writeOverflowTurn(model: string, toolsMounted: boolean, line: string): void {
  const common = { ["session_id"]: sessionId };
  write({ ...common, uuid: frameId("init"), type: "system", subtype: "init", apiKeySource: "none", model });
  if (toolsMounted && line.includes(REFUSED_PROMPT)) {
    write({
      ...common,
      uuid: frameId("result"),
      type: "result",
      subtype: "error_during_execution",
      ["duration_ms"]: 1,
      ["duration_api_ms"]: 1,
      ["is_error"]: true,
      ["num_turns"]: 1,
      ["terminal_reason"]: "prompt_too_long",
      errors: [TOO_LONG],
      ["stop_reason"]: null,
      ["total_cost_usd"]: 0,
      usage: usage(0),
      modelUsage: modelUsage(model, 0),
      ["permission_denials"]: [],
    });
    return;
  }
  const compacting = !toolsMounted && line.includes(COMPACTION_INSTRUCTION);
  const reply = overflowReply(toolsMounted, line);
  const inputTokens = 100;
  write({
    ...common,
    uuid: frameId("assistant"),
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: compacting ? "" : reply }], ["stop_reason"]: "end_turn" },
  });
  write({
    ...common,
    uuid: frameId("result"),
    type: "result",
    subtype: "success",
    ["duration_ms"]: 1,
    ["duration_api_ms"]: 1,
    ["is_error"]: false,
    ["num_turns"]: 1,
    result: compacting ? "" : reply,
    ...(compacting ? { ["structured_output"]: OVERFLOW_SUMMARY } : {}),
    ["stop_reason"]: "end_turn",
    ["total_cost_usd"]: 0,
    usage: usage(inputTokens),
    modelUsage: modelUsage(model, inputTokens),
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
  if (subtype === "reload_plugins") {
    return reloadPluginsResponse();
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
    if (OVERFLOW) {
      writeOverflowTurn(model, servers.length > 0, line);
      continue;
    }
    writeTurn(model, servers.length > 0);
  }
}

if (import.meta.main) {
  await run();
}
