// One agent-sdk chat turn through `runChatTurn` on the scripted SDK child, with what the child was spawned with read back:
// its argv and environment, the transcript it was seeded with, and the wire capture the runner left. The suites beside it
// state the outcome of each rule the runner applies to a request; this file only builds the turn and reads the edge.
import type { WireCapture } from "@orb/contracts/debug";
import { WIRE_CAPTURES_ROUTE, wireCapturesResponseSchema } from "@orb/contracts/debug";
import { WIRE } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { ProviderError, toChatRequest } from "@orb/inference";
import { physicalSdkScenario, seedRecallRoom } from "@orb/testkit/node/composed";
import { conformanceRoot, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

export const MODEL = modelForWire(WIRE.agentSdk);
const SESSION_ID = "7c1a0a8e-0f3b-4f55-9d0e-1c2b3a4d5e6f";
const USAGE = { ["input_tokens"]: 4, ["output_tokens"]: 2, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 };

export type Frame = Readonly<Record<string, unknown>>;

export const INIT: Frame = { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: "none", model: MODEL };

export function assistantFrame(content: readonly Frame[], overrides: Frame = {}): Frame {
  return {
    type: "assistant",
    ["session_id"]: SESSION_ID,
    message: { role: "assistant", model: MODEL, content, ["stop_reason"]: "end_turn", usage: USAGE },
    ...overrides,
  };
}

export const REPLY = "scripted reply";

export function resultFrame(overrides: Frame = {}): Frame {
  return {
    type: "result",
    subtype: "success",
    ["session_id"]: SESSION_ID,
    ["is_error"]: false,
    ["num_turns"]: 1,
    ["duration_api_ms"]: 5,
    ["total_cost_usd"]: 0,
    result: REPLY,
    errors: [],
    ["permission_denials"]: [],
    usage: USAGE,
    modelUsage: {},
    ...overrides,
  };
}

/** One finished turn that says `REPLY`. */
export const FINISHED_TURN: readonly Frame[] = [INIT, assistantFrame([{ type: "text", text: REPLY }]), resultFrame()];

type Edge = ReturnType<typeof physicalSdkScenario>;
type Root = Awaited<ReturnType<typeof conformanceRoot>>;
type Scenario = Parameters<typeof physicalSdkScenario>[0];
type RequestInput = Parameters<typeof toChatRequest>[0];

export interface TurnSpec {
  /** What the child writes beyond its frames: a probe, a transcript report, frame types without a session id. */
  readonly scenario?: Omit<Scenario, "frames" | "runtime">;
  /** The frames the child answers with; a finished turn when none. */
  readonly frames?: readonly Frame[];
  /** The request fields the case states; the rest is one user line in a seeded room. */
  readonly request?: Partial<Omit<RequestInput, "connection" | "signal" | "chatId">>;
  /** The model the connection names; the conformance model, which takes no structured output, when none. */
  readonly model?: string;
  /** Runs against the composed root after it is built and before the turn, for a state the turn meets: a closed execution scope. */
  readonly beforeTurn?: (root: Root) => void | Promise<void>;
  /** Run in a seeded room, so the turn is seeded and its session recorded. A chatless turn is never resumed. */
  readonly chat?: boolean;
}

export interface TurnRun {
  readonly turn: ChatResult;
  readonly edge: Edge;
  /** The wire capture the runner sank for the turn; undefined when it sank none. */
  readonly capture: Readonly<WireCapture["body"]> | undefined;
}

const DEFAULT_HISTORY: RequestInput["history"] = [{ role: "user", content: [{ type: "text", text: "Say something." }] }];

async function drive<T>(spec: TurnSpec, edge: Edge, settle: (run: Promise<ChatResult>) => Promise<T>): Promise<{ outcome: T; capture: TurnRun["capture"] }> {
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  await spec.beforeTurn?.(root);
  const chatId = spec.chat === false ? undefined : await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const outcome = await settle(
    root.app.runtime.executor.runChatTurn(
      toChatRequest({
        history: DEFAULT_HISTORY,
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        ...spec.request,
        connection: await wireConnection(root, { task: "chat", providerId: "claude-sub", model: spec.model ?? MODEL, api: "agent-sdk" }),
        chatId,
        signal: new AbortController().signal,
      }),
    ),
  );
  const response = await root.http.request(chatId === undefined ? WIRE_CAPTURES_ROUTE : `${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`);
  if (response.status !== 200) {
    throw new Error(`the real root's wire-capture door refused its operator: ${response.status}`);
  }
  return { outcome, capture: wireCapturesResponseSchema.parse(await response.json()).captures[0]?.body };
}

function edgeOf(spec: TurnSpec): Edge {
  return physicalSdkScenario({ frames: [...(spec.frames ?? FINISHED_TURN)], ...spec.scenario });
}

/** A turn that finishes: its result, with the edge it ran against. The edge is the caller's to dispose with `await using`. */
export async function runTurn(spec: TurnSpec = {}): Promise<TurnRun> {
  const edge = edgeOf(spec);
  const { outcome, capture } = await drive(spec, edge, (run) => run);
  return { turn: outcome, edge, capture };
}

/** A turn that fails: the provider error it ended with, and the edge. */
export async function failedTurn(spec: TurnSpec = {}): Promise<{ readonly error: ProviderError; readonly edge: Edge }> {
  const edge = edgeOf(spec);
  const { outcome } = await drive(spec, edge, (run) =>
    run.then(
      (turn) => turn,
      (error: unknown) => error,
    ),
  );
  if (!(outcome instanceof ProviderError)) {
    throw new Error(`the scripted turn did not fail with a provider error: ${JSON.stringify(outcome)}`);
  }
  return { error: outcome, edge };
}

/** The value after a flag in one spawn's argv, in either spelling the SDK writes. */
export function flagValue(args: readonly string[], flag: string): string | undefined {
  const at = args.findIndex((candidate) => candidate === flag || candidate.startsWith(`${flag}=`));
  const found = args[at];
  if (found === undefined) {
    return undefined;
  }
  return found.includes("=") ? found.slice(found.indexOf("=") + 1) : args[at + 1];
}

/** A turn whose edge matters more than its end: the capture and the spawn it left, whether or not the turn finished. */
export async function attemptedTurn(spec: TurnSpec = {}): Promise<Omit<TurnRun, "turn"> & { readonly outcome: unknown }> {
  const edge = edgeOf(spec);
  const { outcome, capture } = await drive(spec, edge, (run) =>
    run.then(
      (turn) => turn,
      (error: unknown) => error,
    ),
  );
  return { outcome, edge, capture };
}

/** The `--resume` session each spawn of the same request, sent `times` in a row to one chat on one connection, was given;
 *  undefined for a spawn that ran with none. A regenerate sends the same request again. */
export async function resumeSessionsOfRepeats(spec: TurnSpec, times: number): Promise<(string | undefined)[]> {
  await using edge = edgeOf(spec);
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: spec.model ?? MODEL, api: "agent-sdk" });
  for (let send = 0; send < times; send += 1) {
    await root.app.runtime.executor.runChatTurn(
      toChatRequest({
        history: DEFAULT_HISTORY,
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        ...spec.request,
        connection,
        chatId,
        signal: new AbortController().signal,
      }),
    );
  }
  return edge.args.map((args) => flagValue(args, "--resume"));
}
