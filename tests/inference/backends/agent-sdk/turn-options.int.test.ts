// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/inference/src/backends/agent-sdk/translate.ts
// @subject packages/inference/src/backends/agent-sdk/terminal-tools.ts
// @subject packages/inference/src/backends/agent-sdk/turn-input.ts
// What one request becomes at the executable's edge: the turn ceiling each kind of turn runs under, the system prompt and
// the tail rows the model is told, the terminal tools that are declared and captured but never run, and the executable
// tools whose results pass through. `runChatTurn` runs on the scripted SDK child, which reports argv, the hooks it was
// handed and the answers they gave; the wire capture the runner sank is read through the debug door.
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatHistoryMessage, ChatTool, ChatToolDefinition, ChatToolExecution } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { TerminalToolUnliftableError } from "#inference/backends/agent-sdk/terminal-tools.ts";
import { MCP_NAMESPACE, PROMPT_BOUNDARY_SENTINEL, TERMINAL_MCP_NAMESPACE } from "#inference/backends/agent-sdk/translate.ts";
import type { TurnSpec } from "./turn.fixtures.ts";
import { assistantFrame, attemptedTurn, flagValue, INIT, REPLY, resultFrame, runTurn } from "./turn.fixtures.ts";

type HookCall = NonNullable<NonNullable<TurnSpec["scenario"]>["hookCalls"]>[number];

const userRow = (text: string): ChatHistoryMessage => ({ role: "user", content: [{ type: "text", text }] });

const OFFERED: ChatToolDefinition = {
  type: "function",
  name: "lookup",
  description: "Look one thing up.",
  inputSchema: present(toolInputOf({ type: "object", properties: { query: { type: "string" } }, required: ["query"] })),
  inputShape: { query: z.string() },
};
const RECORD_SCENE: ChatTool = {
  type: "function",
  name: "record_scene",
  description: "Record the scene.",
  inputSchema: present(toolInputOf({ type: "object", properties: { scene: { type: "string" } }, required: ["scene"] })),
};
// A union the lifter has no zod shape for: the surface it belongs to cannot mount, and a half-mounted one would lose a plane silently.
const UNLIFTABLE: ChatTool = {
  type: "function",
  name: "record_either",
  description: "Record either.",
  inputSchema: present(toolInputOf({ type: "object", properties: { either: { oneOf: [{ type: "string" }, { type: "number" }] } }, required: ["either"] })),
};
const REPORT_FORMAT: ResponseFormat = { name: "report", schema: projectJsonSchema(z.object({ mood: z.string() })) };

// A model whose capability row takes structured output, so a structured request is planned instead of refused.
const STRUCTURED_MODEL = "claude-opus-5-5";

const idle = (): Promise<ChatToolExecution> => Promise.resolve({ text: "", isError: false });
const offerOf = (
  turnLimit: number,
  execute: (call: { readonly name: string; readonly arguments: string }) => Promise<ChatToolExecution> = idle,
  afterRound?: () => Promise<string | null>,
): NonNullable<NonNullable<TurnSpec["request"]>["tools"]>["offer"] => ({ definitions: [OFFERED], execute, turnLimit, afterRound });

const ceilingOf = (run: Awaited<ReturnType<typeof attemptedTurn>>): { readonly argv: string | undefined; readonly captured: unknown } => ({
  argv: run.edge.args.map((args) => flagValue(args, "--max-turns")).at(-1),
  captured: run.capture?.["maxTurns"],
});

const CEILINGS = [
  { name: "a plain turn", request: {}, ceiling: 1 },
  { name: "a structured turn floors at two, since the runtime's own schema retry spends a turn", request: { responseFormat: REPORT_FORMAT }, ceiling: 2 },
  {
    name: "a terminal-tool turn floors at two, since a failed stop costs a call and never a beat",
    request: { tools: { terminal: [RECORD_SCENE] } },
    ceiling: 2,
  },
  { name: "an offered tool runs one turn plus its round limit", request: { tools: { offer: offerOf(5) } }, ceiling: 6 },
  { name: "a one-round tool turn runs two, the floor a structured turn shares", request: { tools: { offer: offerOf(1) } }, ceiling: 2 },
  {
    name: "the ceiling is the largest of the kinds, never their sum",
    request: { responseFormat: REPORT_FORMAT, tools: { offer: offerOf(3), terminal: [RECORD_SCENE] } },
    ceiling: 4,
  },
] satisfies readonly { name: string; request: NonNullable<TurnSpec["request"]>; ceiling: number }[];

test.for(CEILINGS)("$name", { tags: "slow" }, async ({ request, ceiling }) => {
  // A structured turn the scripted result carries no structured output for may end in a refusal; the ceiling is read off the spawn either way.
  const run = await attemptedTurn({ request, model: STRUCTURED_MODEL });
  expect(ceilingOf(run)).toEqual({ argv: String(ceiling), captured: ceiling });
});

test("the spawn keeps the firewall: no built-in tools, no settings sources, only the MCP servers the turn mounts", { tags: "slow" }, async () => {
  const run = await runTurn();
  const [args] = run.edge.args;
  expect(flagValue(args ?? [], "--tools")).toBe("");
  expect(flagValue(args ?? [], "--setting-sources")).toBe("");
  expect(args).toContain("--strict-mcp-config");
  expect(flagValue(args ?? [], "--disallowedTools")).not.toBe("");
});

test("the system prompt is the static half then the dynamic half, and either half alone, and nothing when both are blank", { tags: "slow" }, async () => {
  const both = await runTurn({ request: { systemPrompt: { static: "  STATIC  ", dynamic: " DYNAMIC " } } });
  expect(both.capture?.["systemPrompt"]).toBe("STATIC\n\nDYNAMIC");
  const staticOnly = await runTurn({ request: { systemPrompt: { static: "STATIC", dynamic: "  " } } });
  expect(staticOnly.capture?.["systemPrompt"]).toBe("STATIC");
  const dynamicOnly = await runTurn({ request: { systemPrompt: { static: "", dynamic: "DYNAMIC" } } });
  expect(dynamicOnly.capture?.["systemPrompt"]).toBe("DYNAMIC");
  const neither = await runTurn({ request: { systemPrompt: { static: " ", dynamic: "" } } });
  expect(neither.capture?.["systemPrompt"]).toBeNull();
});

test("the SDK's dynamic-boundary sentinel is stripped from both halves, so user text cannot move the prompt cache split", { tags: "slow" }, async () => {
  const planted = await runTurn({
    request: {
      systemPrompt: {
        static: `A${PROMPT_BOUNDARY_SENTINEL}B`,
        dynamic: `${PROMPT_BOUNDARY_SENTINEL}C${PROMPT_BOUNDARY_SENTINEL}D`,
      },
    },
  });
  expect(planted.capture?.["systemPrompt"]).toBe("AB\n\nCD");
});

const TAIL_SYSTEM_MODEL = "claude-opus-4-8";

const hookReport = z.array(z.object({ event: z.string(), response: z.record(z.string(), z.unknown()).optional() }));

test("a system row below the history rides a prompt-submit hook beside the prompt and stays out of the system prompt", { tags: "slow" }, async () => {
  const history: ChatHistoryMessage[] = [userRow("The prompt."), { role: "system", content: "  Tail note.  " }];
  // Opus 4.8 on this runtime states the tail cell, so the role-floor step keeps the row a system row where it sits.
  const run = await runTurn({
    model: TAIL_SYSTEM_MODEL,
    request: { history, systemPrompt: { static: "STATIC", dynamic: "" } },
    scenario: { hookCalls: [{ event: "UserPromptSubmit", input: { ["hook_event_name"]: "UserPromptSubmit", prompt: "The prompt." } }] },
  });
  expect(run.capture).toMatchObject({ prompt: "The prompt.", systemPrompt: "STATIC", hookContext: "Tail note." });
  expect(hookReport.parse(JSON.parse(run.turn.reply))).toEqual([
    { event: "UserPromptSubmit", response: { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "Tail note." } } },
  ]);
  // The control: a history with no tail row registers no such hook, so the report is empty.
  const none = await runTurn({ scenario: { hookCalls: [{ event: "UserPromptSubmit", input: { ["hook_event_name"]: "UserPromptSubmit", prompt: "x" } }] } });
  expect(hookReport.parse(JSON.parse(none.turn.reply))).toEqual([]);
  expect(none.capture?.["hookContext"]).toBeNull();
});

test("a blank tail system row mounts no hook, since there is nothing to tell the model", { tags: "slow" }, async () => {
  const run = await runTurn({ model: TAIL_SYSTEM_MODEL, request: { history: [userRow("The prompt."), { role: "system", content: "   " }] } });
  expect(run.capture?.["hookContext"]).toBeNull();
});

test("the capture states what the request carried: the prompt, the model, whether a session resumed, and the knobs", { tags: "slow" }, async () => {
  const seeded = await runTurn({
    request: { history: [userRow("first"), { role: "assistant", content: [{ type: "text", text: "second" }] }, userRow("third")] },
  });
  expect(seeded.capture).toEqual({
    prompt: "third",
    promptImages: 0,
    systemPrompt: "You are a fixture.",
    hookContext: null,
    model: "conformance-model-1",
    resumed: true,
    // No cache depth on this request: nothing pinned.
    cachePin: { seedTurn: null, promptLength: null },
    maxTokens: null,
    maxContextTokens: null,
    disableAutoCompact: true,
    toolsMounted: false,
    maxTurns: 1,
    structuredOutput: false,
    terminalTools: null,
    terminalToolsMounted: false,
  });
  // A chatless turn is never resumed, and a structured, tooled turn says so.
  const chatless = await attemptedTurn({ chat: false, model: STRUCTURED_MODEL, request: { responseFormat: REPORT_FORMAT, tools: { offer: offerOf(1) } } });
  expect(chatless.capture).toMatchObject({ resumed: false, toolsMounted: true, structuredOutput: true });
});

test("a terminal tool call is captured by its own name off the assistant frame, and a call to any other tool is not", { tags: "slow" }, async () => {
  const toolUse = (id: string, name: string, input: Record<string, unknown>): Record<string, unknown> => ({ type: "tool_use", id, name, input });
  const run = await runTurn({
    request: { tools: { terminal: [RECORD_SCENE] } },
    frames: [
      INIT,
      assistantFrame([
        { type: "text", text: REPLY },
        toolUse("toolu_state", `mcp__${TERMINAL_MCP_NAMESPACE}__record_scene`, { scene: "the lantern goes out" }),
        toolUse("toolu_other", `mcp__${MCP_NAMESPACE}__lookup`, { query: "x" }),
      ]),
      resultFrame(),
    ],
  });
  expect(run.turn.reply).toBe(REPLY);
  expect(run.turn.toolCalls).toEqual([{ toolCallId: "toolu_state", name: "record_scene", arguments: JSON.stringify({ scene: "the lantern goes out" }) }]);
  // A surfaced call is the finish signal on every wire, whatever stop word the runtime ended on.
  expect(run.turn).toMatchObject({ finishReason: "tool", stopReason: "end_turn" });
  expect(run.capture).toMatchObject({ terminalTools: ["record_scene"], terminalToolsMounted: true });
});

test("the stop hook denies and halts on a terminal call and lets any other call through untouched", { tags: "slow" }, async () => {
  const preToolUse = (toolName: string): HookCall => ({
    event: "PreToolUse",
    input: { ["hook_event_name"]: "PreToolUse", ["tool_name"]: toolName, ["tool_input"]: {} },
  });
  const run = await runTurn({
    request: { tools: { terminal: [RECORD_SCENE] } },
    scenario: { hookCalls: [preToolUse(`mcp__${TERMINAL_MCP_NAMESPACE}__record_scene`), preToolUse(`mcp__${MCP_NAMESPACE}__lookup`)] },
  });
  const [terminal, other] = hookReport.parse(JSON.parse(run.turn.reply));
  expect(terminal?.response).toMatchObject({ continue: false, hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" } });
  expect(other?.response).toEqual({});
});

const mountedTools = z.array(
  z.object({ server: z.string(), tools: z.array(z.object({ name: z.string(), inputSchema: z.looseObject({ properties: z.record(z.string(), z.json()) }) })) }),
);

test("a terminal tool mounts the schema the structured plan sends, the wire subset applied as on every other wire", { tags: "slow" }, async () => {
  const bounded: ChatTool = {
    type: "function",
    name: "record_title",
    description: "Record the title.",
    inputSchema: present(toolInputOf({ type: "object", properties: { title: { type: "string", maxLength: 40 } }, required: ["title"] })),
  };
  const run = await runTurn({ request: { tools: { terminal: [bounded] } }, scenario: { probeMcp: true } });
  const title = present(
    mountedTools
      .parse(JSON.parse(run.turn.reply))
      .flatMap(({ tools }) => tools)
      .find((tool) => tool.name === bounded.name)?.inputSchema.properties["title"],
  );
  // The Messages API grammar takes no string length bound, so the plan strips it; the property itself still rides.
  expect(title).toMatchObject({ type: "string" });
  expect(title).not.toHaveProperty("maxLength");
});

// Terminal tools are the host's own state tools, so one the lifter refuses is a defect: mounting none would send the turn
// without its tool channel. Red on a mount that skips the surface: the turn runs and reports no channel.
test("a terminal surface with a tool the lifter cannot shape fails the turn by name, and mounts nothing", { tags: "slow" }, async () => {
  const run = await attemptedTurn({ request: { tools: { terminal: [RECORD_SCENE, UNLIFTABLE] } } });
  expect(run.outcome).toBeInstanceOf(TerminalToolUnliftableError);
  expect(run.outcome).toMatchObject({ kind: "invalid", message: expect.stringContaining(UNLIFTABLE.name) });
});

test("a mounted terminal surface the model answers in prose states an empty tool channel", { tags: "slow" }, async () => {
  const run = await runTurn({ request: { tools: { terminal: [RECORD_SCENE] } } });
  expect(run.capture).toMatchObject({ terminalToolsMounted: true });
  expect(run.turn.reply).toBe(REPLY);
  expect(run.turn.toolCalls).toEqual([]);
});

// Only the lifter's own refusal names an unmountable tool. A schema whose read faults is a defect the turn fails on, not
// an unmountable surface: mounting nothing would drop the state plane while the turn reports success. No JSON-shaped
// schema reaches this, so the case states the fault with a schema whose `properties` read throws.
const FAULTING_SCHEMA_MESSAGE = "schema read faulted";

test("a terminal tool whose schema faults while lifting fails the turn, where an unliftable one only goes unmounted", { tags: "slow" }, async () => {
  const faulting: ChatTool = {
    type: "function",
    name: "record_fault",
    description: "Record a fault.",
    inputSchema: present(
      toolInputOf(
        Object.defineProperty({ type: "object" }, "properties", {
          enumerable: true,
          get(): never {
            throw new Error(FAULTING_SCHEMA_MESSAGE);
          },
        }),
      ),
    ),
  };
  const run = await attemptedTurn({ request: { tools: { terminal: [faulting] } } });
  expect(run.outcome).toBeInstanceOf(Error);
  expect(run.outcome).toMatchObject({ message: expect.stringContaining(FAULTING_SCHEMA_MESSAGE) });
});

const resultsOf = z.array(
  z.object({
    server: z.string(),
    tool: z.string(),
    result: z.object({ content: z.array(z.object({ type: z.string(), text: z.string() })), isError: z.boolean().optional() }),
  }),
);

test("an executable tool's outcome passes through as the MCP result, an error flagged, with one ordinal id per call", { tags: "slow" }, async () => {
  const seen: { readonly name: string; readonly arguments: string }[] = [];
  const run = await runTurn({
    request: {
      tools: {
        offer: offerOf(2, (call) => {
          seen.push(call);
          return Promise.resolve(call.arguments.includes("bad") ? { text: "no such thing", isError: true } : { text: "found it", isError: false });
        }),
      },
    },
    scenario: {
      probeMcp: true,
      mcpCalls: [
        { server: MCP_NAMESPACE, tool: "lookup", arguments: { query: "good" } },
        { server: MCP_NAMESPACE, tool: "lookup", arguments: { query: "bad" } },
      ],
    },
  });
  expect(resultsOf.parse(JSON.parse(run.turn.reply)).map(({ result }) => result)).toEqual([
    { content: [{ type: "text", text: "found it" }] },
    { content: [{ type: "text", text: "no such thing" }], isError: true },
  ]);
  expect(seen.map((call) => call.arguments)).toEqual([JSON.stringify({ query: "good" }), JSON.stringify({ query: "bad" })]);
});

test("the round gate ends the loop after a batch with its reason, and a null answer lets the next round run", { tags: "slow" }, async () => {
  const postBatch = { event: "PostToolBatch", input: { ["hook_event_name"]: "PostToolBatch", ["tool_calls"]: [] } };
  const stopped = await runTurn({
    request: { tools: { offer: offerOf(2, idle, () => Promise.resolve("enough rounds")) } },
    scenario: { hookCalls: [postBatch] },
  });
  expect(hookReport.parse(JSON.parse(stopped.turn.reply))[0]?.response).toMatchObject({ continue: false, stopReason: "enough rounds" });
  const open = await runTurn({ request: { tools: { offer: offerOf(2, idle, () => Promise.resolve(null)) } }, scenario: { hookCalls: [postBatch] } });
  expect(hookReport.parse(JSON.parse(open.turn.reply))[0]?.response).toEqual({});
});
