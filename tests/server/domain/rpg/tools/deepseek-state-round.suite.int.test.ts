// The composed RPG state round on the SHIPPED DeepSeek row: a real `deepseek` provider connection (no declared
// override — the curated row plus the banked live `/v1/models` fold is the capability), the cheap round riding
// production's vehicle planner, and genuine DeepSeek reply bytes at the fetch seam. Rebuilds the restoration
// register's row-76 "composed planner" remainders on a row shape no existing case covers: a structured vehicle
// per route, no honoured forced choice, and a plain tool round that rides thinking-on because the row's
// requiresReasoningOff gates only the structured plan's vehicles (proved at the wire: effort `high` rides).
// Reference: legacy `server/entry/compose/rpg-state-round-structured.int.test.ts` (0511), rebuilt for today's
// composed root per item 3571. The folded-mode pair covers the SHIPPED delivery default (D112 mount + the
// announced `no-terminal-calls` escalation), which the live vendor walk exercised on 2026-11-17.
// @subject packages/server/src/domain/rpg/tools/rounds/tool-round.ts
// @subject packages/server/src/domain/rpg/substrate/readonly-axis.ts

import { promises as dnsPromises } from "node:dns";
import { CHAT_REACT_TOOL_NAME, reactToolArgsSchema } from "@orb/contracts/chat";
import type { ConnectionApi, DeclaredCapability } from "@orb/contracts/inference";
import type { PromptConfig } from "@orb/contracts/preset";
import { RPG_LITE_TOOL_NAMES } from "@orb/contracts/rpg";
import { jsonValueSchema } from "@orb/kit/json";
import { appendedBy, finiteReplies, makePromptConfig, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import type { ResponsesReply } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, messageEnd, messageStart, openAiResponsesServer, terminalSseLine, toolUseBlock } from "@orb/testkit/node/helpers";
import { operatorKey, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { RPG_NO_CHANGES_TOOL, RPG_TOOL_ROUND_TOOL_NAMES } from "#server/domain/rpg/substrate/extraction.ts";
import { RPG_STATE_CHANGES_FIELD } from "#server/domain/rpg/substrate/structured-round.ts";
import { RPG_AUDIT_ROUND_FAILED_SUMMARY, RPG_STATE_ROUND_FAILED_SUMMARY } from "#server/domain/rpg/substrate/views.ts";
import type { CoreWireReply } from "../../chat/engine/core-physical.ts";
import { CORE_ROOM_GROUP, coreFrame, coreProse, coreSse } from "../../chat/engine/core-physical.ts";

const PROBE_KEY = operatorKey("DEEPSEEK_PROBE_KEY", readMainEnv());
const DEEPSEEK_ORIGIN = "https://api.deepseek.com";
const DEEPSEEK_ADDRESS = "93.184.215.14";
const DEEPSEEK_PROVIDER = "deepseek";
const DEEPSEEK_MODEL = "deepseek-flash";
const SCENE_TOOL = RPG_LITE_TOOL_NAMES[2];
/** An output cap no default supplies, so the round's wire can only carry it from the preset. */
const PRESET_OUTPUT_CAP = 12_345;

/** The live `GET /v1/models` body banked 2026-11-17 — the advertised tier the reader folds from the real list. */
const BANKED_LISTING = {
  data: [
    {
      id: "deepseek-flash",
      object: "model",
      ["owned_by"]: "deepseek",
      name: "DeepSeek-V4.1-Flash",
      ["context_window"]: 1_048_576,
      ["max_output_tokens"]: 393_216,
      ["input_modalities"]: ["text", "image"],
      ["output_modalities"]: ["text"],
      effort: { ["supported_levels"]: ["low", "high", "max"], ["default_level"]: "high" },
      ["api_capabilities"]: { ["anthropic_messages"]: { ["system_prompt_update"]: "in-history", ["tool_update"]: "addition-only" } },
    },
    {
      id: "deepseek-v4-pro",
      object: "model",
      ["owned_by"]: "deepseek",
      name: "DeepSeek-V4.1-Pro",
      ["context_window"]: 1_048_576,
      ["max_output_tokens"]: 393_216,
      ["input_modalities"]: ["text"],
      ["output_modalities"]: ["text"],
      effort: { ["supported_levels"]: ["low", "high", "max"], ["default_level"]: "high" },
      ["api_capabilities"]: { ["anthropic_messages"]: { ["system_prompt_update"]: "in-history", ["tool_update"]: "addition-only" } },
    },
  ],
};

/** One silent-round answer: a content frame and the shared terminal line (no tool calls), streamed the way
 *  the vendor streams. Composed through the testkit terminal so the fixture cannot go terminal-less. */
function deepseekReply(content: string): CoreWireReply {
  return () => coreSse([coreFrame({ choices: [{ delta: { content } }] }), terminalSseLine({ usage: { promptTokens: 900, completionTokens: 20 } })]);
}

/** One round answer: the tool-call delta exactly as the vendor streams it (index-keyed accumulation), prose
 *  alongside or absent, closed by the shared `tool_calls` terminal. */
function deepseekToolCallReply(calls: readonly string[], prose: string | null): CoreWireReply {
  return () =>
    coreSse([
      coreFrame({
        choices: [
          {
            delta: {
              ...(prose === null ? {} : { content: prose }),
              ["tool_calls"]: calls.map((name, index) => ({
                index,
                id: `call_${String(index)}`,
                type: "function",
                function: { name, arguments: name === SCENE_TOOL ? JSON.stringify({ location: "The flooded undercroft" }) : "{}" },
              })),
            },
          },
        ],
      }),
      terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 1200, completionTokens: 40 } }),
    ]);
}

/** One `/responses` protocol reply: streamed through the testkit's responses door, so the frame sequence
 *  is the SDK's own modeled spelling and cannot drift from the chunk union that parses it. */
function responsesReply(reply: ResponsesReply): CoreWireReply {
  return async (request) => {
    using server = openAiResponsesServer([], () => reply);
    return await server.execute(request);
  };
}

/** A live round's vendor answer: the status and the streamed body, read off a clone so the round still consumes the original. */
interface LiveExchange {
  readonly status: number;
  readonly bodyText: Promise<string>;
}

interface DeepseekRoom extends AsyncDisposable {
  readonly root: Awaited<ReturnType<typeof createChatRoot>>["root"];
  readonly owner: Awaited<ReturnType<typeof createChatRoot>>["owner"];
  readonly chatId: Awaited<ReturnType<typeof createChatRoot>>["chatId"];
  /** Every DeepSeek chat-completion POST, oldest first; read only bracketed by the act that sent it. */
  readonly calls: readonly Request[];
  /** Every live round's vendor answer, oldest first; empty in a scripted room. */
  readonly liveExchanges: readonly LiveExchange[];
}

/** The real graph with the real DeepSeek row dialed at the fetch seam: the listing answers from the banked
 *  bytes, the provider POSTs spend the finite plan on the connection's own protocol — a chat-completions
 *  plan replies with chat SSE, a responses plan with responses SSE. The narrative and the round ride the
 *  same api; the plan's order is the turn's order. */
async function deepseekRoom(
  replies: readonly CoreWireReply[],
  vehicle: "auto" | "tools" | "structured",
  live: boolean,
  options: {
    readonly mode?: "cheap" | "folded";
    readonly api?: Exclude<ConnectionApi, "auto">;
    readonly promptConfig?: PromptConfig;
    readonly declared?: DeclaredCapability;
  } = {},
): Promise<DeepseekRoom> {
  const { mode = "cheap", api = "chat-completions", promptConfig, declared } = options;
  await using construction = new AsyncDisposableStack();
  const nextReply = construction.use(finiteReplies("deepseek round", replies)).take;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const deepseekCalls: Request[] = [];
  const liveExchanges: LiveExchange[] = [];
  const room = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      group: CORE_ROOM_GROUP,
      ...(promptConfig === undefined ? {} : { promptConfig }),
      // The sealed-credential write path needs the secret box; the harness default (null) boots credentials off.
      server: {
        rpgTrace: true,
        secretBoxKey: SECRET_BOX_TEST_KEY,
        // The vendor host is external, so the SSRF-safe dial asks the resolver seam; the corpus endpoint is
        // loopback and never reaches it. Scripted mode pins a banked address (nothing connects); live mode
        // must resolve REAL — the sandboxed connector pins the fetch to whatever the seam returns, and the
        // banked example.com address black-holed the forwarded round (600s stall; curl of the same body
        // returned in 3.7s, measured 2026-11-17).
        networkExecution: {
          resolver: (hostname: string): Promise<string[]> => {
            if (hostname !== "api.deepseek.com") {
              return Promise.reject(new Error(`unscripted address: ${hostname}`));
            }
            return live
              ? dnsPromises.lookup("api.deepseek.com", { all: true }).then((rows) => rows.map((row) => row.address))
              : Promise.resolve([DEEPSEEK_ADDRESS]);
          },
        },
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.origin !== DEEPSEEK_ORIGIN) {
          return await corpus.execute(request);
        }
        if (request.method === "GET" && url.pathname === "/v1/models") {
          return Response.json(BANKED_LISTING);
        }
        if (live && request.method === "POST" && url.pathname.endsWith("/chat/completions")) {
          // The capstone spends ONLY on the rounds: a tool-carrying dial forwards verbatim to the real API
          // (the connection already carries the real sealed key); the narratives ride the finite plan, so
          // the round's input prompt is deterministic and the spend is exactly the rounds.
          const body: unknown = await request.clone().json();
          const toolCarrying = body !== null && typeof body === "object" && !Array.isArray(body) && "tools" in body;
          if (toolCarrying) {
            deepseekCalls.push(request.clone());
            const answer = await fetch(request.clone());
            liveExchanges.push({ status: answer.status, bodyText: answer.clone().text() });
            return answer;
          }
        }
        if (request.method === "POST") {
          deepseekCalls.push(request.clone());
          return await nextReply()(request);
        }
        throw new Error(`unscripted deepseek request: ${request.method} ${url.pathname}`);
      },
    }),
  );
  const credential = await room.root.services.credentials.add({
    principal: room.owner,
    provider: DEEPSEEK_PROVIDER,
    key: live && PROBE_KEY !== null ? PROBE_KEY : "sk-composed-probe-key",
  });
  const connection = await room.root.services.connection.create({
    principal: room.owner,
    providerId: DEEPSEEK_PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: DEEPSEEK_MODEL,
    api,
    ...(declared === undefined ? {} : { declared }),
  });
  await room.root.services.connection.setBinding({ principal: room.owner, task: "chat", connectionId: connection.id });
  await room.root.services.rpg.createGame({ principal: room.owner, chatId: room.chatId, mode: "lite" });
  await room.root.services.rpg.updateConfig({ principal: room.owner, chatId: room.chatId, extractionMode: mode, patch: { stateCaptureVehicle: vehicle } });
  const lifetime = construction.move();
  return {
    root: room.root,
    owner: room.owner,
    chatId: room.chatId,
    calls: deepseekCalls,
    liveExchanges,
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

/** The recorded DeepSeek bodies in dial order: what the round actually sent, oldest first. */
async function bodiesOf(requests: readonly Request[]): Promise<readonly Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (const request of requests) {
    const body = jsonValueSchema.parse(await request.json());
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("a DeepSeek dial carried a non-object body");
    }
    out.push(body);
  }
  return out;
}

/** The state tools actually on the wire: name, strict flag and parameters-type, read off the round body. */
function wireToolSurface(round: Record<string, unknown>): { readonly name: string; readonly strict: unknown; readonly paramType: unknown }[] {
  const wire = jsonValueSchema.parse(round["tools"]);
  if (!Array.isArray(wire)) {
    throw new Error("the state round dial carried no tools array");
  }
  const out: { readonly name: string; readonly strict: unknown; readonly paramType: unknown }[] = [];
  for (const entry of wire) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("a tools-array entry was not an object");
    }
    const fn = entry["function"];
    if (fn === null || typeof fn !== "object" || Array.isArray(fn)) {
      throw new Error("a tools-array entry carried no function object");
    }
    const name = fn["name"];
    if (typeof name !== "string") {
      throw new Error("a wire tool carried no name");
    }
    const parameters = fn["parameters"];
    const paramType = parameters !== null && typeof parameters === "object" && !Array.isArray(parameters) ? parameters["type"] : "missing";
    out.push({ name, strict: fn["strict"], paramType });
  }
  return out;
}

/** Every human-readable string a view holds (at least four characters), for diffing what a round actually wrote. */
function stringLeaves(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") {
    if (value.length >= 4) {
      into.push(value);
    }
    return into;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      stringLeaves(item, into);
    }
    return into;
  }
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) {
      stringLeaves(item, into);
    }
  }
  return into;
}

/** Generate with the caller as principal; the params every turn in this file passes. */
function turnParams(h: DeepseekRoom): Parameters<DeepseekRoom["root"]["services"]["chat"]["generate"]>[0] {
  return { principal: h.owner, chatId: h.chatId };
}

/** One foreground turn plus its background round, bracketed: the returned entries are ONLY this turn's calls. */
async function runTurn(h: DeepseekRoom, params: Parameters<DeepseekRoom["root"]["services"]["chat"]["generate"]>[0]): Promise<readonly Request[]> {
  return (
    await appendedBy(h.calls, async (): Promise<void> => {
      await h.root.services.chat.generate(params);
      await h.root.settleBackground();
    })
  ).entries;
}

test("the cheap round on the DeepSeek row sends its tools un-forced with thinking riding the advertised default, and a silent round falls back to the structured retry and leaves the state untouched", async () => {
  await using h = await deepseekRoom(
    [
      (): Response => coreProse("Corvin's blade catches Mira's arm."),
      deepseekReply("The guards exchange glances, unsure what changed."),
      structuredChanges([{ tool: RPG_NO_CHANGES_TOOL, args: {} }]),
    ],
    "tools",
    false,
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  // The round rides thinking, so the probe the retry gate reads says the choice is withdrawn: the model answered without a call,
  // and the round asks again as a structured payload.
  expect(turn).toHaveLength(3);
  const bodies = await bodiesOf(turn);
  const narrative = bodies[0];
  const round = bodies[1];
  if (narrative === undefined || round === undefined) {
    throw new Error("the narrative or the state round never dialed the provider");
  }
  // Positive control beside every round-wire absence: the narrative is the toolless dial.
  expect(narrative["tools"]).toBeUndefined();
  // The retry is the structured vehicle: the changes field rides a response_format, and no tool round repeats.
  const retry = bodies[2];
  if (retry === undefined) {
    throw new Error("the structured retry never dialed the provider");
  }
  expect(JSON.stringify(retry["response_format"])).toContain(RPG_STATE_CHANGES_FIELD);
  expect(retry["tools"]).toBeUndefined();
  // The row claims no forced choice, so the round's `required` must NOT ride the wire as forced.
  // The round sends un-forced with thinking ON: `requiresReasoningOff` gates only the STRUCTURED plan's
  // vehicles (`packages/inference/src/plan/structured.ts`) and the vendor accepts tools+thinking (measured live 2026-11-16). The
  // room preset states no effort, so the pinned `high` is the effort-default fold reaching the wire (a preset
  // effort moves it: the preset case below) — the banked listing's `default_level` wins
  // and this row's curated `reasoning.defaultEffort` is the fallback when the list states none; flipping
  // each source in turn moved the wire and the assertion caught it (red-proofs 2026-11-17).
  expect(round["tool_choice"]).toBe("auto");
  // FULL SURFACE: the round carries EVERY production state tool, each with its whole schema (the ref enums
  // and the EXAMPLES inside the descriptions ride) — one bad schema anywhere shows up here as a missing or
  // malformed entry. No strict flag: strict tools are the `/beta` route's (`strictJson: "never"` on the plain
  // route in builtin-providers); the responses-arm case below is the positive control that carries it.
  const surface = wireToolSurface(round);
  // The surface is the production state-tool list MINUS what this game's shape cannot see: `roll_dice`
  // never rides a state round (zero-state — contracts/rpg/extraction.ts) and `set_tracker` binds only
  // unlocked GAME trackers, which a fresh lite game has none of.
  expect(surface.map((tool) => tool.name).toSorted()).toStrictEqual(RPG_TOOL_ROUND_TOOL_NAMES.filter((name) => name !== "set_tracker").toSorted());
  for (const tool of surface) {
    expect(tool.paramType).toBe("object");
    expect(tool.strict).toBeUndefined();
  }
  expect(round["reasoning_effort"]).toBe("high");
  expect(round["thinking"]).toBeUndefined();

  const before = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(before.actors)).not.toContain("flooded undercroft");
  const trace = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event);
  expect(trace).toContainEqual(expect.objectContaining({ phase: "tool", calls: [] }));
});

// The round dials with the room preset's reasoning, not the model's default: an admin who sets the preset to a
// lower effort and a larger output cap gets both on the state round's wire. The level is one the row offers below
// its `high` default, so the wire can only say it if the preset reached the round.
test("the cheap round dials with the room preset's effort and output cap instead of the row's default effort", async () => {
  await using h = await deepseekRoom(
    [(): Response => coreProse("Corvin's blade catches Mira's arm."), deepseekToolCallReply([RPG_NO_CHANGES_TOOL], null)],
    "tools",
    false,
    { promptConfig: makePromptConfig({ params: { effort: "low", maxOutputTokens: PRESET_OUTPUT_CAP } }) },
  );
  const turn = await runTurn(h, turnParams(h));
  expect(turn).toHaveLength(2);
  const [narrative, round] = await bodiesOf(turn);
  if (narrative === undefined || round === undefined) {
    throw new Error("the narrative or the state round never dialed the provider");
  }
  expect(narrative["tools"]).toBeUndefined();
  expect(Array.isArray(round["tools"])).toBe(true);
  expect(round["reasoning_effort"]).toBe("low");
  expect(round["max_tokens"] ?? round["max_completion_tokens"]).toBe(PRESET_OUTPUT_CAP);
});

// A round the output cap cut before it emitted a call is a failed round, never a quiet beat: thinking can spend
// the whole cap, and a silent no-writes fold would hide that the game forgot the turn.
test("a cheap round cut by the output cap before any call flushes as failed, while a round that answered no-changes stays quiet", async () => {
  await using h = await deepseekRoom(
    [
      (): Response => coreProse("Corvin's blade catches Mira's arm."),
      (): Response =>
        coreSse([
          coreFrame({ choices: [{ delta: { content: "" } }] }),
          terminalSseLine({ finishReason: "length", usage: { promptTokens: 900, completionTokens: 2048 } }),
        ]),
      (): Response => coreProse("Rats scatter before the drawn blade."),
      deepseekToolCallReply([RPG_NO_CHANGES_TOOL], null),
    ],
    "tools",
    false,
  );
  const params = turnParams(h);
  await runTurn(h, params);
  const flushed = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event).filter((event) => "outcome" in event);
  expect(flushed).toContainEqual(expect.objectContaining({ outcome: "failed" }));
  // Positive control: the same room's next round answers with a call and does not flush as failed.
  await runTurn(h, params);
  const after = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event).filter((event) => "outcome" in event);
  expect(after.length).toBeGreaterThan(flushed.length);
  expect(after.at(-1)).not.toMatchObject({ outcome: "failed" });
});

/** One round answer that carries a single call with its own arguments, streamed the way the vendor streams a tool call. */
function deepseekCallWithArgs(name: string, args: Readonly<Record<string, unknown>>): CoreWireReply {
  return () =>
    coreSse([
      coreFrame({
        choices: [{ delta: { ["tool_calls"]: [{ index: 0, id: "call_0", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }],
      }),
      terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 1200, completionTokens: 40 } }),
    ]);
}

// The selective inventory audit is a second forced round: its cut by the output cap with no call must surface on the turn's
// record like the primary round's does, while the calls the primary round did make still apply.
test("an inventory audit cut by the output cap before any call records a failure beside the primary round's own writes", async () => {
  const cutAudit = (): Response =>
    coreSse([
      coreFrame({ choices: [{ delta: { content: "" } }] }),
      terminalSseLine({ finishReason: "length", usage: { promptTokens: 900, completionTokens: 2048 } }),
    ]);
  await using h = await deepseekRoom(
    [
      // Turn one stocks the pack, so the next beat that names the item earns the audit.
      (): Response => coreProse("Corvin takes the rusted sword from the rack."),
      deepseekCallWithArgs("update_inventory", { targetRef: "player", add: [{ name: "rusted sword" }] }),
      // Turn two: the beat names the sword, the primary round answers without an inventory call, and the audit is cut.
      (): Response => coreProse("Corvin raises the rusted sword against the rats."),
      deepseekToolCallReply([SCENE_TOOL], null),
      cutAudit,
      // Control: the audit answers no_changes, which is a finished round.
      (): Response => coreProse("Corvin lowers the rusted sword."),
      deepseekToolCallReply([SCENE_TOOL], null),
      deepseekToolCallReply([RPG_NO_CHANGES_TOOL], null),
    ],
    "tools",
    false,
  );
  const params = turnParams(h);
  await runTurn(h, params);
  expect(JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }))).toContain("rusted sword");

  const cut = await runTurn(h, params);
  expect(cut).toHaveLength(3);
  const [newest] = await h.root.services.rpg.listTurnToolCalls(params);
  // The primary round's writes landed, so the failure must not say the turn changed nothing.
  expect(newest?.failure).toContain(RPG_AUDIT_ROUND_FAILED_SUMMARY);
  expect(present(newest).failure).not.toContain(RPG_STATE_ROUND_FAILED_SUMMARY);
  // The primary round's own write still landed.
  expect(JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }))).toContain("The flooded undercroft");

  const finished = await runTurn(h, params);
  expect(finished).toHaveLength(3);
  const [afterFinished] = await h.root.services.rpg.listTurnToolCalls(params);
  expect(afterFinished?.failure ?? null).toBeNull();
});

/** One structured round reply that carries `changes` as the round's own JSON field. */
function structuredChanges(changes: readonly { readonly tool: string; readonly args: Readonly<Record<string, unknown>> }[]): CoreWireReply {
  return deepseekReply(JSON.stringify({ [RPG_STATE_CHANGES_FIELD]: changes }));
}

// The structured vehicle runs the same selective inventory audit as one structured call: a reply the output cap cut
// decodes as no list of changes, and that must surface on the turn's record as the tool vehicle's cut does.
test("a structured inventory audit cut by the output cap records a failure beside the primary round's own writes", async () => {
  const cutAudit = (): Response =>
    coreSse([
      coreFrame({ choices: [{ delta: { content: `{"${RPG_STATE_CHANGES_FIELD}": [{"tool": "update_inv` } }] }),
      terminalSseLine({ finishReason: "length", usage: { promptTokens: 900, completionTokens: 2048 } }),
    ]);
  await using h = await deepseekRoom(
    [
      // Turn one stocks the pack, so the next beat that names the item earns the audit.
      (): Response => coreProse("Corvin takes the rusted sword from the rack."),
      structuredChanges([{ tool: "update_inventory", args: { targetRef: "player", add: [{ name: "rusted sword" }] } }]),
      // Turn two: the beat names the sword, the primary round changes the scene only, and the audit is cut.
      (): Response => coreProse("Corvin raises the rusted sword against the rats."),
      structuredChanges([{ tool: SCENE_TOOL, args: { location: "The flooded undercroft" } }]),
      cutAudit,
      // Control: the audit answers no_changes, which is a finished round.
      (): Response => coreProse("Corvin lowers the rusted sword."),
      structuredChanges([{ tool: SCENE_TOOL, args: { location: "The dry stair" } }]),
      structuredChanges([{ tool: RPG_NO_CHANGES_TOOL, args: {} }]),
    ],
    "structured",
    false,
  );
  const params = turnParams(h);
  await runTurn(h, params);
  expect(JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }))).toContain("rusted sword");

  const cut = await runTurn(h, params);
  expect(cut).toHaveLength(3);
  const [newest] = await h.root.services.rpg.listTurnToolCalls(params);
  // The primary round's writes landed, so the failure must not say the turn changed nothing.
  expect(newest?.failure).toContain(RPG_AUDIT_ROUND_FAILED_SUMMARY);
  expect(present(newest).failure).not.toContain(RPG_STATE_ROUND_FAILED_SUMMARY);
  // The primary round's own write still landed.
  expect(JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }))).toContain("The flooded undercroft");

  const finished = await runTurn(h, params);
  expect(finished).toHaveLength(3);
  const [afterFinished] = await h.root.services.rpg.listTurnToolCalls(params);
  expect(afterFinished?.failure ?? null).toBeNull();
});

test("the round's real tool-call answer writes through the fold, and the next round dials with the written state in its prompt", async () => {
  await using h = await deepseekRoom(
    [
      (): Response => coreProse("Corvin takes the rusted sword from the rack."),
      deepseekToolCallReply([SCENE_TOOL], null),
      (): Response => coreProse("Rats scatter before the drawn blade."),
      deepseekToolCallReply([RPG_NO_CHANGES_TOOL], null),
    ],
    "tools",
    false,
  );
  const params = turnParams(h);
  const first = await runTurn(h, params);
  expect(first).toHaveLength(2);
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");

  // Turn two: the second round's prompt must carry the state the first one wrote — the replay leg of the
  // register's composed-planner case, pinned on what the REQUEST says, not on what the model chose to answer.
  const second = await runTurn(h, params);
  expect(second).toHaveLength(2);
  const bodies = await bodiesOf(second);
  expect(bodies[0]?.["tools"]).toBeUndefined();
  const secondRound = bodies[1];
  if (secondRound === undefined) {
    throw new Error("the second turn's state round never dialed the provider");
  }
  expect(JSON.stringify(secondRound)).toContain("The flooded undercroft");
});

// The plain chat route enforces `response_format: json_schema` (curated route row), so the structured vehicle
// rides it instead of degrading: the schema in the body, no tools array, the state from the decoded JSON.
test("the structured vehicle on the plain chat route rides the json_schema carrier, not a degraded tool round, and lands state", async () => {
  await using h = await deepseekRoom(
    [
      (): Response => coreProse("Corvin's blade catches Mira's arm."),
      deepseekReply(JSON.stringify({ [RPG_STATE_CHANGES_FIELD]: [{ tool: SCENE_TOOL, args: { location: "The flooded undercroft" } }] })),
    ],
    "structured",
    false,
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  const bodies = await bodiesOf(turn);
  const narrative = bodies[0];
  const round = bodies[1];
  if (narrative === undefined || round === undefined) {
    throw new Error("the narrative or the state round never dialed the provider");
  }
  // Positive control beside both absences: the narrative is the formatless, toolless dial of the same route.
  expect(narrative["response_format"]).toBeUndefined();
  expect(narrative["tools"]).toBeUndefined();
  expect(round["tools"]).toBeUndefined();
  const format = jsonValueSchema.parse(round["response_format"]);
  if (format === null || typeof format !== "object" || Array.isArray(format)) {
    throw new Error("the structured round dialed without a response_format object");
  }
  expect(format["type"]).toBe("json_schema");
  const schema = JSON.stringify(format["json_schema"]);
  expect(schema).toContain(RPG_STATE_CHANGES_FIELD);
  expect(schema).toContain(SCENE_TOOL);
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");
});

// `auto` is the shipped default vehicle. It takes the structured round first only where the tool round's choice would not
// be forced, and the row's thinking withdraws that choice, so the round dials the json_schema carrier and no tool round.
test("the auto vehicle on the DeepSeek row, where thinking withdraws the forced choice, takes the structured round first and lands state", async () => {
  await using h = await deepseekRoom(
    [
      (): Response => coreProse("Corvin's blade catches Mira's arm."),
      deepseekReply(JSON.stringify({ [RPG_STATE_CHANGES_FIELD]: [{ tool: SCENE_TOOL, args: { location: "The flooded undercroft" } }] })),
    ],
    "auto",
    false,
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  const round = (await bodiesOf(turn))[1];
  if (round === undefined) {
    throw new Error("the state round never dialed the provider");
  }
  expect(round["tools"]).toBeUndefined();
  expect(JSON.stringify(round["response_format"])).toContain(RPG_STATE_CHANGES_FIELD);
  expect(JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }))).toContain("The flooded undercroft");
});

/** The vendor's answer to a forced tool: a `tool_use` of the very tool the request's `tool_choice` names. */
function anthropicForcedToolReply(input: unknown): CoreWireReply {
  return async (request) => {
    const body = jsonValueSchema.parse(await request.json());
    const choice = body !== null && typeof body === "object" && !Array.isArray(body) ? body["tool_choice"] : null;
    const name = choice !== null && typeof choice === "object" && !Array.isArray(choice) ? choice["name"] : undefined;
    if (typeof name !== "string") {
      throw new Error("the round dialed without a named forced tool");
    }
    return anthropicSse([
      messageStart(DEEPSEEK_MODEL),
      ...toolUseBlock(0, { id: "toolu_0", name, inputJson: JSON.stringify(input) }),
      ...messageEnd({ stopReason: "tool_use" }),
    ]);
  };
}

// The `/anthropic` route has no structured-output writer (its curated route row states no `output.structured`),
// so a game that asks for the structured vehicle degrades to the forced-tool vehicle there and still lands state.
test("a game that asks for the structured vehicle on the route without a structured-output writer degrades to the forced tool and still lands state", async () => {
  await using h = await deepseekRoom(
    [
      (): Response => anthropicSse(anthropicTextReply(DEEPSEEK_MODEL, "Corvin's blade catches Mira's arm.")),
      anthropicForcedToolReply({ [RPG_STATE_CHANGES_FIELD]: [{ tool: SCENE_TOOL, args: { location: "The flooded undercroft" } }] }),
    ],
    "structured",
    false,
    { api: "anthropic-messages" },
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  expect(turn.map((request) => new URL(request.url).pathname)).toStrictEqual(["/anthropic/v1/messages", "/anthropic/v1/messages"]);
  const bodies = await bodiesOf(turn);
  expect(bodies[0]?.["tools"]).toBeUndefined();
  const round = bodies[1];
  if (round === undefined) {
    throw new Error("the state round never dialed the provider");
  }
  // The vehicle degrades to a forced tool, NOT to an `output_config` format the route cannot carry.
  expect(round["output_config"]).toBeUndefined();
  expect(Array.isArray(round["tools"])).toBe(true);
  expect(round["tool_choice"]).toMatchObject({ type: "tool" });
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");
});

// The tool round on the responses arm: the round rides the connection's own api, so its tools go out in the
// Responses top-level shape (`{type:"function", name, parameters, strict}` — the SDK's `prepareFunctionTool`,
// no nested `function` object) and the answer comes back as `function_call` items, not chat deltas. This is
// the composed pair to the transport suite's fetch-seam proof: the vehicle planner, the mount and the state
// fold working TOGETHER on the protocol where the structured vehicle also exists.
test("the cheap round on the responses arm carries its tools in the top-level Responses shape and lands state through the function_call fold", async () => {
  await using h = await deepseekRoom(
    [
      responsesReply({ kind: "text", text: "Corvin's blade catches Mira's arm." }),
      responsesReply({ kind: "tool-call", name: SCENE_TOOL, arguments: JSON.stringify({ location: "The flooded undercroft" }) }),
    ],
    "tools",
    false,
    { api: "responses" },
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  const bodies = await bodiesOf(turn);
  const narrative = bodies[0];
  const round = bodies[1];
  if (narrative === undefined || round === undefined) {
    throw new Error("the narrative or the state round never dialed the provider");
  }
  // The RESPONSES protocol on both dials (positive control: the narrative carries no tools), and the stateless pin.
  expect(Array.isArray(narrative["input"])).toBe(true);
  expect(narrative["tools"]).toBeUndefined();
  expect(Array.isArray(round["input"])).toBe(true);
  expect(round["messages"]).toBeUndefined();
  expect(round["store"]).toBe(false);
  // Un-forced like the chat arm: the row claims no honoured forced choice.
  expect(round["tool_choice"]).toBe("auto");
  // The Responses tool shape: name/parameters/strict on the entry itself, no nested `function` object.
  const wire = jsonValueSchema.parse(round["tools"]);
  if (!Array.isArray(wire)) {
    throw new Error("the responses round dial carried no tools array");
  }
  const surface: { readonly name: string; readonly strict: unknown }[] = [];
  for (const entry of wire) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("a responses tools-array entry was not an object");
    }
    expect(entry["function"]).toBeUndefined();
    const name = entry["name"];
    if (typeof name !== "string") {
      throw new Error("a responses wire tool carried no top-level name");
    }
    surface.push({ name, strict: entry["strict"] });
  }
  expect(surface.map((tool) => tool.name).toSorted()).toStrictEqual(RPG_TOOL_ROUND_TOOL_NAMES.filter((name) => name !== "set_tracker").toSorted());
  for (const tool of surface) {
    expect(tool.strict).toBe(true);
  }
  // The chat arm's effort-default fold reaches THIS wire too — as the `reasoning.effort` arm the SDK's own
  // catalog gate drops for off-catalog ids and the body seam writes back. Red-proof 2026-11-17: flipping the
  // deepseek row's effort spelling (`features.effort` in builtin-providers) removed the arm and this caught it.
  expect(round["reasoning"]).toEqual({ effort: "high" });
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");
});

// The responses arm's own carrier is `text.format`, so this is the composed proof the structured vehicle
// SURVIVES planning on that protocol instead of degrading: the api-scoped cell flips `output.structured`,
// the planner puts `response-format` first, the round dials `/v1/responses` with the strict projection of
// the union grammar in `text.format`, and the state lands from the decoded JSON with no tools array.
test("the structured vehicle on the responses arm rides the native json_schema carrier, not a degraded tool round, and lands state", async () => {
  await using h = await deepseekRoom(
    [
      responsesReply({ kind: "text", text: "Corvin's blade catches Mira's arm." }),
      responsesReply({
        kind: "text",
        text: JSON.stringify({ [RPG_STATE_CHANGES_FIELD]: [{ tool: SCENE_TOOL, args: { location: "The flooded undercroft" } }] }),
      }),
    ],
    "structured",
    false,
    { mode: "cheap", api: "responses" },
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  const bodies = await bodiesOf(turn);
  const narrative = bodies[0];
  const round = bodies[1];
  if (narrative === undefined || round === undefined) {
    throw new Error("the narrative or the state round never dialed the provider");
  }
  // Both dials ride the RESPONSES protocol — the round rides the connection's own api, not the chat route.
  expect(Array.isArray(round["input"])).toBe(true);
  expect(round["messages"]).toBeUndefined();
  // The non-degraded vehicle: the native carrier rides, the degraded tool round does NOT. Positive control
  // beside both absences: the narrative is the formatless dial of the same protocol.
  expect(narrative["text"]).toBeUndefined();
  expect(round["tools"]).toBeUndefined();
  const text = jsonValueSchema.parse(round["text"]);
  if (text === null || typeof text !== "object" || Array.isArray(text)) {
    throw new Error("the structured round dialed without a text object");
  }
  const format = text["format"];
  if (format === null || typeof format !== "object" || Array.isArray(format)) {
    throw new Error("the structured round's text object carried no format");
  }
  expect(format["type"]).toBe("json_schema");
  expect(format["strict"]).toBe(true);
  const schema = JSON.stringify(format["schema"]);
  expect(schema).toContain(RPG_STATE_CHANGES_FIELD);
  expect(schema).toContain(SCENE_TOOL);
  // The stateless-send ruling rides the composed round too, and the `reasoning` arm is the side-generation
  // posture's floor (packages/inference/src/plan/request.ts postureIntent: an unchoosing side-gen turn runs EFFORT_OFF) spelled
  // through the body seam's re-injection — the vendor's `/responses` off-word, so the round pays no thinking.
  expect(round["store"]).toBe(false);
  expect(round["reasoning"]).toEqual({ effort: "none" });
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");
});

// The SHIPPED delivery default on the responses arm: the absent `silencesProse` cell says the wire co-emits
// prose with tools, so the fold MOUNTS the state tools on the foreground dial, and a prose-only foreground
// is not trusted — the flush announces the escalation and the dedicated round lands the state. Both legs
// ride `/responses`. The mount decision (`coEmitsProseWithTools`) is a wire fact independent of the api, and
// the red-proof 2026-11-17 flipped it off (`silencesProse: true` on the row) and the foreground's mounted
// surface went missing here.
test("a folded game on the responses arm mounts the state tools on the foreground and escalates a prose-only beat to the dedicated round", async () => {
  await using h = await deepseekRoom(
    [
      responsesReply({ kind: "text", text: "Corvin takes the rusted sword from the rack." }),
      responsesReply({ kind: "tool-call", name: SCENE_TOOL, arguments: JSON.stringify({ location: "The flooded undercroft" }) }),
    ],
    "tools",
    false,
    { mode: "folded", api: "responses" },
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  const bodies = await bodiesOf(turn);
  const foreground = bodies[0];
  const round = bodies[1];
  if (foreground === undefined || round === undefined) {
    throw new Error("the folded turn's foreground or fallback round never dialed the provider");
  }
  // The mount: the FOREGROUND dial on `/responses` itself carries the offered state surface, un-forced.
  expect(Array.isArray(foreground["input"])).toBe(true);
  expect(Array.isArray(foreground["tools"])).toBe(true);
  expect(foreground["tool_choice"]).toBe("auto");
  // The pair the chat arm measures: the foreground rides the chat preset's reasoning-off, the fallback
  // round the effort-default fold — both spelled as the `reasoning.effort` arm on this protocol.
  expect(foreground["reasoning"]).toEqual({ effort: "none" });
  expect(round["reasoning"]).toEqual({ effort: "high" });
  const trace = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event);
  expect(trace).toContainEqual(expect.objectContaining({ phase: "flush", path: "tool-round", fallbackReason: "no-terminal-calls" }));
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");
});

// The SHIPPED delivery default (`extractionMode: "folded"`, D112): the row's absent `silencesProse` cell says
// the wire co-emits prose with tools (contracts/inference `coEmitsProseWithTools`), so the fold MOUNTS the
// state tools on the foreground dial instead of always paying a second call. The live vendor walk of this
// mode (2026-11-17) answered the mounted foreground prose-only, escalated through the announced
// `no-terminal-calls` fallback, and the round wrote a coherent scene — the pair below pins both the mount +
// escalation and the true fold on the scripted seam, one forward per dial.
test("a folded game mounts the state tools on the foreground, and a prose-only foreground escalates through the announced fallback to the dedicated round", async () => {
  await using h = await deepseekRoom(
    [(): Response => coreProse("Corvin takes the rusted sword from the rack."), deepseekToolCallReply([SCENE_TOOL], null)],
    "tools",
    false,
    { mode: "folded" },
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  const bodies = await bodiesOf(turn);

  // The mount: the FOREGROUND dial itself carries the offered state surface — every round tool minus the
  // trackers a fresh lite game cannot see, exactly the round's visible set — offered, never forced.
  const foreground = bodies[0];
  const round = bodies[1];
  if (foreground === undefined || round === undefined) {
    throw new Error("the folded turn's foreground or fallback round never dialed the provider");
  }
  const mounted = wireToolSurface(foreground);
  expect(mounted.map((tool) => tool.name).toSorted()).toStrictEqual(RPG_TOOL_ROUND_TOOL_NAMES.filter((name) => name !== "set_tracker").toSorted());
  expect(foreground["tool_choice"]).toBe("auto");
  // The pair the live walk measured (2026-11-17): the foreground rides the chat preset's reasoning-off while
  // the fallback round rides the effort-default fold — if either source moves, this catches it.
  expect(foreground["reasoning_effort"]).toBe("none");
  expect(round["reasoning_effort"]).toBe("high");

  // A prose-only foreground is NOT trusted as a quiet beat: the flush ANNOUNCES the escalation, then the
  // dedicated round lands the state. The trace is the law here — a silent fallback would pass a view diff.
  const trace = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event);
  expect(trace).toContainEqual(expect.objectContaining({ phase: "flush", path: "tool-round", fallbackReason: "no-terminal-calls" }));
  expect(trace).toContainEqual(expect.objectContaining({ phase: "tool", calls: [expect.objectContaining({ name: SCENE_TOOL })] }));
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");
});

test("a folded foreground that emits its own state calls folds them with NO second dial", async () => {
  await using h = await deepseekRoom([deepseekToolCallReply([SCENE_TOOL], "Corvin takes the rusted sword from the rack.")], "tools", false, { mode: "folded" });
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  // The true fold: the beat's calls rode the foreground completion, so the room never pays the second dial.
  expect(turn).toHaveLength(1);
  const trace = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event);
  expect(trace).toContainEqual(expect.objectContaining({ phase: "flush", path: "folded", fallbackReason: null }));
  const view = await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
  expect(JSON.stringify(view)).toContain("The flooded undercroft");
});

// A strict floor stated on the row: every same-role run is one message, and a row of a tool exchange keeps its own.
const STRICT_FLOOR: DeclaredCapability = { kind: "generation", generation: { turns: { roleHandlingFloor: "strict" } }, server: { detectServer: false } };

/** A foreground answer that reacts with a chat tool, which the turn runs and recurses on. */
const reactReply: CoreWireReply = () =>
  coreSse([
    coreFrame({
      choices: [
        {
          delta: {
            content: "Aria grins.",
            ["tool_calls"]: [
              {
                index: 0,
                id: "react_0",
                type: "function",
                function: { name: CHAT_REACT_TOOL_NAME, arguments: JSON.stringify(reactToolArgsSchema.parse({ character: "Aria", emoji: "👍" })) },
              },
            ],
          },
        },
      ],
    }),
    terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 1200, completionTokens: 40 } }),
  ]);

/** Each message of a chat-completions body: its role, its text parts, its tool-call ids and the call it answers. */
function wireMessages(
  body: Record<string, unknown> | undefined,
): readonly { role: unknown; texts: readonly unknown[]; calls: readonly unknown[]; answers: unknown }[] {
  const messages = jsonValueSchema.parse(body?.["messages"] ?? []);
  return (Array.isArray(messages) ? messages : []).flatMap((message) => {
    if (message === null || typeof message !== "object" || Array.isArray(message)) {
      return [];
    }
    const content = message["content"];
    const texts = Array.isArray(content)
      ? content.map((part) => (part !== null && typeof part === "object" && !Array.isArray(part) ? part["text"] : part))
      : [content];
    const calls = Array.isArray(message["tool_calls"])
      ? message["tool_calls"].map((call) => (call !== null && typeof call === "object" && !Array.isArray(call) ? call["id"] : call))
      : [];
    return [{ role: message["role"], texts, calls, answers: message["tool_call_id"] }];
  });
}

test("on a strict floor a folded turn that runs a chat tool before its state call keeps the call and its answer apart, and folds the state", async () => {
  await using h = await deepseekRoom([reactReply, deepseekToolCallReply([SCENE_TOOL], "Corvin takes the rusted sword from the rack.")], "tools", false, {
    mode: "folded",
    declared: STRICT_FLOOR,
  });
  await h.root.services.chat.setReactionsEnabled({ principal: h.owner, chatId: h.chatId, enabled: true });
  await h.root.services.chat.setCharactersCanReact({ principal: h.owner, chatId: h.chatId, enabled: true });
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  // The chat tool's recursion is the second dial; the state call folds on it, so no round follows.
  expect(turn).toHaveLength(2);
  const recursion = wireMessages((await bodiesOf(turn))[1]).slice(1);
  // The opening user run is one message with a part per row: the new-chat marker, then the game notes in their frame.
  expect(recursion.map(({ role }) => role)).toEqual(["user", "assistant", "tool"]);
  expect(recursion[0]?.texts).toHaveLength(2);
  // The reply that called the tool keeps its text and its call in one message, and the answer rides its own tool row.
  expect(recursion[1]).toMatchObject({ texts: ["Aria grins."], calls: ["react_0"] });
  expect(recursion[2]).toMatchObject({ answers: "react_0" });
  const trace = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event);
  expect(trace).toContainEqual(expect.objectContaining({ phase: "flush", path: "folded", fallbackReason: null }));
  expect(JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }))).toContain("The flooded undercroft");
});

test("on a strict floor the cheap round sends its one prompt with its tools un-forced and lands state", async () => {
  await using h = await deepseekRoom(
    [(): Response => coreProse("Corvin takes the rusted sword from the rack."), deepseekToolCallReply([SCENE_TOOL], null)],
    "tools",
    false,
    { declared: STRICT_FLOOR },
  );
  const params = turnParams(h);
  const turn = await runTurn(h, params);
  expect(turn).toHaveLength(2);
  const round = (await bodiesOf(turn))[1];
  expect(wireMessages(round).map(({ role }) => role)).toEqual(["system", "user"]);
  expect(round?.["tool_choice"]).toBe("auto");
  expect(JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }))).toContain("The flooded undercroft");
});

test.skipIf(PROBE_KEY === null)(
  "a live DeepSeek round lands parseable calls across the full lite surface and the next round replays the written state",
  // A full RPG round is a multi-thousand-token tool-schema prompt into a thinking model, twice, and the
  // transport treats DeepSeek's queue 503s as retryable — the clock buys all of that (a 240s budget died
  // mid-retry 2026-11-17; the LiteRouter 60s precedent is a listing plus a short turn, a different animal).
  { tags: ["live"], timeout: 600_000 },
  async () => {
    // One dense beat: a wound, a party change, an item, coin, a scene name and a quest, so the real model
    // has the whole surface to choose from. The NARRATIVE is scripted — only the tool rounds dial the API.
    await using h = await deepseekRoom(
      [
        (): Response =>
          coreProse(
            "Corvin draws the rusted sword from the rack and slashes his palm; it bleeds freely. Mira steps in beside him and takes the lantern. From the sea chest they lift thirty gold and a wrapped vial of oil, which Corvin stows in his belt pouch. Tamsin stays at the door to keep watch. A carved stone names this cellar the Flooded Undercroft, and the promise is struck: clear it before the tide turns.",
          ),
        (): Response => coreProse("The party catches its breath at the head of the stair."),
      ],
      "tools",
      true,
    );
    const params = turnParams(h);
    const before = JSON.stringify(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal }));

    const first = await runTurn(h, params);
    expect(first).toHaveLength(2);

    // PARSEABLE is the bar the vendor can silently fail: garbage args flush as a failed round.
    const flushed = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event).filter((event) => "outcome" in event);
    expect(flushed).not.toContainEqual(expect.objectContaining({ outcome: "failed" }));

    // At least one real write landed on this dense beat — diffed off the view's own strings, whatever the
    // model chose to name them.
    const written = stringLeaves(await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).filter(
      (value) => !before.includes(value),
    );
    expect(written.length).toBeGreaterThan(0);

    // Replay leg: the second round must dial with what the first one wrote inside its prompt.
    const second = await runTurn(h, params);
    expect(second).toHaveLength(2);
    const secondRound = (await bodiesOf(second))[1];
    if (secondRound === undefined) {
      throw new Error("the second turn's state round never dialed the provider");
    }
    const roundPrompt = JSON.stringify(secondRound);
    expect(written.some((value) => roundPrompt.includes(value))).toBe(true);
  },
);

// The room preset's effort, thinking budget and output cap reach the vendor on a live state round, for both settings the
// preset dials, and a round the cap cuts before any call fails where the turn's record shows it. Each case is its own room,
// so the spend is exactly three rounds.
const LIVE_PRESET_OUTPUT_CAP = 4000;
const LIVE_PRESET_THINKING_BUDGET = 1500;
const LIVE_CUT_OUTPUT_CAP = 8;
const LIVE_DENSE_BEAT =
  "Corvin draws the rusted sword from the rack and slashes his palm; it bleeds freely. A carved stone names this cellar the Flooded Undercroft.";

/** One live state round on a preset that dials `effort` and `maxOutputTokens`; the round's wire body and the vendor's answer. */
async function liveStateRound(
  effort: "low" | "none",
  maxOutputTokens: number,
): Promise<{ readonly round: Record<string, unknown>; readonly answer: { readonly status: number; readonly text: string }; readonly failed: boolean }> {
  await using h = await deepseekRoom([(): Response => coreProse(LIVE_DENSE_BEAT)], "tools", true, {
    promptConfig: makePromptConfig({ params: { effort, maxOutputTokens, thinkingBudgetTokens: LIVE_PRESET_THINKING_BUDGET } }),
  });
  const turn = await runTurn(h, turnParams(h));
  const round = (await bodiesOf(turn))[1];
  const exchange = h.liveExchanges[0];
  if (round === undefined || exchange === undefined) {
    throw new Error("the live state round never dialed the vendor");
  }
  const flushed = (h.root.app.rpgTrace?.recent({ chatId: h.chatId }) ?? []).map(({ event }) => event).filter((event) => "outcome" in event);
  return {
    round,
    answer: { status: exchange.status, text: await exchange.bodyText },
    failed: flushed.some((event) => "outcome" in event && event.outcome === "failed"),
  };
}

test.skipIf(PROBE_KEY === null)(
  "a live DeepSeek state round carries the preset's effort and output cap for both dials, and a round cut by the cap fails visibly",
  { tags: ["live"], timeout: 600_000 },
  async () => {
    const low = await liveStateRound("low", LIVE_PRESET_OUTPUT_CAP);
    const none = await liveStateRound("none", LIVE_PRESET_OUTPUT_CAP);
    const cut = await liveStateRound("low", LIVE_CUT_OUTPUT_CAP);
    for (const [result, effort, cap] of [
      [low, "low", LIVE_PRESET_OUTPUT_CAP],
      [none, "none", LIVE_PRESET_OUTPUT_CAP],
      [cut, "low", LIVE_CUT_OUTPUT_CAP],
    ] as const) {
      expect(result.answer.status).toBe(200);
      expect(result.round["reasoning_effort"]).toBe(effort);
      expect(result.round["max_tokens"]).toBe(cap);
      // DeepSeek states no thinking-budget field, so the preset's budget has nowhere to ride and the wire never carries it.
      expect(result.round["thinking"]).toBeUndefined();
      expect(Object.values(result.round)).not.toContain(LIVE_PRESET_THINKING_BUDGET);
    }
    // Positive control for the cut: the same round at a workable cap finished on its calls and did not flush as failed.
    expect(low.answer.text).toContain('"finish_reason":"tool_calls"');
    expect(low.failed).toBe(false);
    expect(none.failed).toBe(false);
    expect(cut.answer.text).toContain('"finish_reason":"length"');
    expect(cut.failed).toBe(true);
  },
);
