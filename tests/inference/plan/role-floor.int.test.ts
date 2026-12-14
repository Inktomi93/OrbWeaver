// @subject packages/inference/src/plan/role-floor.ts
// @subject packages/contracts/src/inference/capability/reads.ts
// @subject packages/kit/src/speaker-label/index.ts
// Every route that composes a transcript turn sends a history legal for the model's role floor, whoever built it. Each
// case builds its own request (as a buddy step or a side generation does, with no SHAPE behind it), sends it through the
// real executor on a root whose provider edge is scripted, and reads the roles of the rows the provider received.
import type { ChatApi, DeclaredCapability, GenerationCapability, RoleHandling, TranscriptChatApi, UserRoleHandling, Wire } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, CHAT_APIS, CUSTOM_OPENAI_PROVIDER_ID, carriesTranscript, joinRoleText, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { ChatEvent, ChatHistoryMessage } from "@orb/inference";
import { reasoningPart, toChatRequest } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { inlineSpeaker } from "@orb/kit/speaker-label";
import { forEachNonEmpty, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveRouteTurn, modelForWire } from "../conformance/runtime.fixtures.ts";
import { wireConnection } from "../roles/runtime.fixtures.ts";

const MARK = "floor-row";
const NOTE = `${MARK}-note`;

/** A buddy-shaped history: two user rows in a row, a system note between two replies, then the user's turn. */
const BROKEN: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: `${MARK}-a1` }] },
  { role: "user", content: [{ type: "text", text: `${MARK}-a2` }] },
  { role: "assistant", content: [{ type: "text", text: `${MARK}-b1` }] },
  { role: "system", content: NOTE },
  { role: "assistant", content: [{ type: "text", text: `${MARK}-b2` }] },
  { role: "user", content: [{ type: "text", text: `${MARK}-c` }] },
];

/** Two people posting back to back, as a multi-human room's turn holds them when no SHAPE names pass ran. */
const TWO_SPEAKERS: readonly ChatHistoryMessage[] = [
  { role: "user", name: "Ana", content: [{ type: "text", text: `${MARK}-p1` }] },
  { role: "user", name: "Bo", content: [{ type: "text", text: `${MARK}-p2` }] },
  { role: "assistant", content: [{ type: "text", text: `${MARK}-b1` }] },
  { role: "user", content: [{ type: "text", text: `${MARK}-c` }] },
];

/** The same conversation as a legal history: it alternates and holds no system row. */
const LEGAL: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: `${MARK}-a1` }] },
  { role: "assistant", content: [{ type: "text", text: `${MARK}-b1` }] },
  { role: "user", content: [{ type: "text", text: `${MARK}-c` }] },
];

/** One wire row as the case reads it: its role, its serialized content, and the text of each of its parts. */
interface WireRow {
  readonly role: unknown;
  readonly text: string;
  readonly parts: readonly unknown[];
}

// The text of each part a message carries: a string content is one part.
function partTexts(content: unknown): readonly unknown[] {
  if (typeof content === "string") {
    return [content];
  }
  return Array.isArray(content) ? content.map((part: unknown) => (isPlainObject(part) ? part["text"] : undefined)) : [];
}

function rowsAt(body: unknown, key: string): readonly WireRow[] {
  const rows = isPlainObject(body) ? body[key] : undefined;
  if (!Array.isArray(rows)) {
    throw new Error(`the provider body holds no ${key} array`);
  }
  return rows.map((row: unknown) =>
    isPlainObject(row)
      ? { role: row["role"], text: JSON.stringify(row["content"] ?? row["parts"]), parts: partTexts(row["content"] ?? row["parts"]) }
      : { role: undefined, text: "", parts: [] },
  );
}

/** How each composing route is reached and read. Total over the transcript apis, so a new one fails `tsc` until its
 *  case says which row serves it, where its body keeps the history and how it spells the model's own role. */
interface RouteCase {
  readonly wire: Wire;
  readonly providerId: string;
  readonly rowsOf: (body: unknown) => readonly WireRow[];
  readonly assistant: string;
  readonly stop: string;
}

function builtinRowFor(wire: Wire, api: ChatApi): string {
  const row = BUILTIN_PROVIDERS.find((provider) => provider.routes.some((route) => route.wire === wire && route.apis.includes(api)));
  if (row === undefined) {
    throw new Error(`no built-in provider row serves ${wire}/${api}`);
  }
  return row.id;
}

const ROUTES: { readonly [A in TranscriptChatApi]: RouteCase } = {
  "chat-completions": {
    wire: WIRE.openaiCompat,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    rowsOf: (body) => rowsAt(body, "messages"),
    assistant: "assistant",
    stop: "stop",
  },
  responses: {
    wire: WIRE.openaiCompat,
    providerId: builtinRowFor(WIRE.openaiCompat, "responses"),
    rowsOf: (body) => rowsAt(body, "input"),
    assistant: "assistant",
    stop: "stop",
  },
  "anthropic-messages": {
    wire: WIRE.anthropicMessages,
    providerId: builtinRowFor(WIRE.anthropicMessages, "anthropic-messages"),
    rowsOf: (body) => rowsAt(body, "messages"),
    assistant: "assistant",
    stop: "end_turn",
  },
  "google-generative-ai": {
    wire: WIRE.googleGenerativeAi,
    providerId: builtinRowFor(WIRE.googleGenerativeAi, "google-generative-ai"),
    rowsOf: (body) => rowsAt(body, "contents"),
    assistant: "model",
    stop: "stop",
  },
};

/** A model whose stated floor folds every system row and takes none mid-conversation, with no prompt cache. */
function stated(roleHandlingFloor: RoleHandling): Partial<GenerationCapability> {
  return {
    reasoning: { mode: "none", enabled: false },
    turns: { assistantPrefill: false, midConversationSystem: false, historySystemRows: false, roleHandlingFloor, explicitPromptCache: false },
  };
}

/** A connection that declares no turn cell, so every cell is the floor's guess. */
const ESTIMATED: DeclaredCapability = { kind: "generation", generation: { context: { window: 32_000 } }, server: { detectServer: false } };

/** The same unmeasured floor on a server that caches by explicit block markers: the markers decide nothing about the
 *  level, so the knob alone decides whether the body's same-role fold runs. */
const ESTIMATED_MARKERS: DeclaredCapability = {
  ...ESTIMATED,
  generation: {
    context: { window: 32_000 },
    turns: { explicitPromptCache: true, promptCacheFormat: "cache-control", promptCacheDefaultEnabled: true, cacheMinTokens: 1 },
  },
};

/** A row stated as a whole declaration rather than as capability fields over the fixture's defaults. */
function isDeclared(capability: Partial<GenerationCapability> | DeclaredCapability): capability is DeclaredCapability {
  return "server" in capability;
}

interface Sent {
  readonly rows: readonly WireRow[];
  /** The role of the first message the provider received that is not a system row, whatever text it carries. */
  readonly opensOn: unknown;
  readonly reshaped: number;
}

async function send(
  api: TranscriptChatApi,
  history: readonly ChatHistoryMessage[],
  capability: Partial<GenerationCapability> | DeclaredCapability,
  knob?: UserRoleHandling,
): Promise<Sent> {
  const route = ROUTES[api];
  const turn = await driveRouteTurn({ wire: route.wire, api }, { deltas: ["ok"], stop: route.stop, tokensIn: 9, tokensOut: 3 }, async (root, chatId) => {
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: route.providerId,
      model: modelForWire(route.wire),
      api,
      ...(isDeclared(capability) ? { declared: capability } : { capability: chatCapability(capability) }),
    });
    return toChatRequest({
      connection,
      params: knob === undefined ? {} : { advanced: { roleHandling: knob } },
      systemPrompt: { static: "floor system prompt", dynamic: "" },
      history,
      chatId,
      signal: new AbortController().signal,
    });
  });
  const [body] = turn.sent.map((request) => request.body);
  return {
    rows: route.rowsOf(body).filter((row) => row.text.includes(MARK)),
    opensOn: route.rowsOf(body).find((row) => row.role !== "system")?.role,
    reshaped: reshapedCount(turn.turn.events),
  };
}

function reshapedCount(events: readonly ChatEvent[]): number {
  return events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.historyReshapedForRoleFloor).length;
}

forEachNonEmpty(CHAT_APIS.filter(carriesTranscript), "composing apis", (api) => {
  const route = ROUTES[api];
  test(`${route.wire}/${api}: a strict floor sends a caller's broken history alternating, with the note as user text`, async () => {
    const sent = await send(api, BROKEN, stated("strict"));
    expect(sent.rows.map((row) => row.role)).toEqual(["user", route.assistant, "user", route.assistant, "user"]);
    // The two user rows are one message with a part each, and the folded note kept its own text.
    expect(nonEmpty(sent.rows)[0].parts).toEqual([`${MARK}-a1`, `${MARK}-a2`]);
    expect(sent.rows[2]?.text).toContain(NOTE);
    expect(sent.reshaped).toBe(1);
  });

  test(`${route.wire}/${api}: two named speakers back to back on a strict floor send one message with a part per speaker`, async () => {
    const sent = await send(api, TWO_SPEAKERS, stated("strict"));
    expect(sent.rows.map((row) => row.role)).toEqual(["user", route.assistant, "user"]);
    expect(nonEmpty(sent.rows)[0].parts).toEqual([inlineSpeaker("Ana", `${MARK}-p1`), inlineSpeaker("Bo", `${MARK}-p2`)]);
    expect(sent.reshaped).toBe(1);
  });

  test(`${route.wire}/${api}: a history that already meets the floor is sent as built, with no warning`, async () => {
    const sent = await send(api, LEGAL, stated("strict"));
    expect(sent.rows.map((row) => row.role)).toEqual(["user", route.assistant, "user"]);
    expect(sent.reshaped).toBe(0);
  });
});

// The step never writes the opening user row of a strict floor: that row is the preset's new-chat marker, text the user
// owns, and no vendor's measured row refuses an assistant opening. A history that opens on the model reaches the wire as
// built, with no reshape warning.
const ASSISTANT_FIRST: readonly ChatHistoryMessage[] = [
  { role: "assistant", content: [{ type: "text", text: `${MARK}-greeting` }] },
  { role: "user", content: [{ type: "text", text: `${MARK}-c` }] },
];

forEachNonEmpty(CHAT_APIS.filter(carriesTranscript), "composing apis", (api) => {
  const route = ROUTES[api];
  test(`${route.wire}/${api}: a strict floor sends an assistant-first history as built, with no reshape warning`, async () => {
    const sent = await send(api, ASSISTANT_FIRST, stated("strict"));
    expect(sent.rows.map((row) => row.role)).toEqual([route.assistant, "user"]);
    expect(sent.opensOn).toBe(route.assistant);
    expect(sent.reshaped).toBe(0);
  });
});

test("chat-completions: on a floor that does not merge, two named speakers keep their own rows", async () => {
  const sent = await send("chat-completions", TWO_SPEAKERS, stated("none"));
  expect(sent.rows.map((row) => row.role)).toEqual(["user", "user", "assistant", "user"]);
  expect(nonEmpty(sent.rows)[0].text).not.toContain(inlineSpeaker("Ana", ""));
  expect(sent.reshaped).toBe(0);
});

// The level the step runs is the one `roleLevelFor` names: a stated floor clamps the knob (stricter only), and an
// estimated floor (no stated turn cells) lets the knob through. A second computation that drops either half joins
// rows where the level is `none`, or leaves them apart where it merges. The marker case reads the cache plan's level:
// a plan that thought the level merged would keep block ends, and the body's same-role fold would join the rows.
const LEVEL_CASES: readonly {
  readonly name: string;
  readonly capability: Partial<GenerationCapability> | DeclaredCapability;
  readonly knob: UserRoleHandling | undefined;
  readonly joins: boolean;
}[] = [
  { name: "a stated none floor with no knob passes rows through", capability: stated("none"), knob: undefined, joins: false },
  { name: "a stated none floor under a merge knob joins", capability: stated("none"), knob: "merge", joins: true },
  { name: "a stated strict floor under a none knob still joins", capability: stated("strict"), knob: "none", joins: true },
  { name: "an estimated floor under a none knob runs the knob", capability: ESTIMATED, knob: "none", joins: false },
  {
    name: "an estimated floor with no knob runs the fail-closed floor",
    capability: ESTIMATED,
    knob: undefined,
    joins: true,
  },
  { name: "an estimated floor under a none knob on a marker route folds nothing", capability: ESTIMATED_MARKERS, knob: "none", joins: false },
];

test.for(LEVEL_CASES)("chat-completions: $name", async ({ capability, knob, joins }) => {
  const pair: readonly ChatHistoryMessage[] = [BROKEN[0], BROKEN[1], BROKEN[2]].filter((row) => row !== undefined);
  const sent = await send("chat-completions", pair, capability, knob);
  expect(sent.rows.map((row) => row.role)).toEqual(joins ? ["user", "assistant"] : ["user", "user", "assistant"]);
});

const user = (text: string): ChatHistoryMessage => ({ role: "user", content: [{ type: "text", text }] });
const reply = (text: string): ChatHistoryMessage => ({ role: "assistant", content: [{ type: "text", text }] });

// On a slotted floor a model that takes system rows anywhere still gets one only between the user's side and an
// assistant row: a note after a reply folds into the user text that follows it, and the in-slot control stays.
const SLOTTED_ANYWHERE: Partial<GenerationCapability> = {
  reasoning: { mode: "none", enabled: false },
  turns: { assistantPrefill: false, midConversationSystem: true, historySystemRows: true, roleHandlingFloor: "slotted", explicitPromptCache: false },
};
const SLOT_CASES: readonly { readonly name: string; readonly history: readonly ChatHistoryMessage[]; readonly roles: readonly string[] }[] = [
  {
    name: "a note after a reply folds into the user turn after it",
    history: [user(`${MARK}-a`), reply(`${MARK}-b`), { role: "system", content: NOTE }, user(`${MARK}-c`)],
    roles: ["user", "assistant", "user"],
  },
  {
    name: "a note between the user's side and a reply stays a system row",
    history: [user(`${MARK}-a`), { role: "system", content: NOTE }, reply(`${MARK}-b`), user(`${MARK}-c`)],
    roles: ["user", "system", "assistant", "user"],
  },
];

test.for(SLOT_CASES)("chat-completions on a slotted floor: $name", async ({ history, roles }) => {
  const sent = await send("chat-completions", history, SLOTTED_ANYWHERE);
  expect(sent.rows.map((row) => row.role)).toEqual(roles);
});

// A row that carries more than its role and text keeps its own message where the step groups a run itself (Gemini
// sends one content per row): grouping would put one row's options, hint, tool exchange or reasoning on the whole run.
const GUARD_CASES: readonly { readonly name: string; readonly history: readonly ChatHistoryMessage[]; readonly rows: number }[] = [
  { name: "two plain user rows group into one content", history: [user(`${MARK}-a1`), user(`${MARK}-a2`), reply(`${MARK}-b1`), user(`${MARK}-c`)], rows: 3 },
  {
    name: "a user row with its own options keeps its content",
    history: [user(`${MARK}-a1`), { ...user(`${MARK}-a2`), providerOptions: { google: {} } }, reply(`${MARK}-b1`), user(`${MARK}-c`)],
    rows: 4,
  },
  {
    name: "a user row with a wire hint keeps its content",
    history: [user(`${MARK}-a1`), { ...user(`${MARK}-a2`), wireMeta: { clearAt: "next_user_message" } }, reply(`${MARK}-b1`), user(`${MARK}-c`)],
    rows: 4,
  },
  {
    name: "a row of a tool exchange keeps its content",
    history: [user(`${MARK}-a1`), { ...user(`${MARK}-a2`), toolExchange: true }, reply(`${MARK}-b1`), user(`${MARK}-c`)],
    rows: 4,
  },
  { name: "two plain replies group into one content", history: [user(`${MARK}-a1`), reply(`${MARK}-b0`), reply(`${MARK}-b1`), user(`${MARK}-c`)], rows: 3 },
  {
    name: "a reply carrying reasoning keeps its content",
    history: [
      user(`${MARK}-a1`),
      reply(`${MARK}-b0`),
      { role: "assistant", content: [reasoningPart({ type: "reasoning", text: `${MARK}-thought` }), { type: "text", text: `${MARK}-b1` }] },
      user(`${MARK}-c`),
    ],
    rows: 4,
  },
];

test.for(GUARD_CASES)("google-generative-ai: $name", async ({ history, rows }) => {
  const sent = await send("google-generative-ai", history, stated("strict"));
  expect(sent.rows).toHaveLength(rows);
});

test("chat-completions: two system rows in a row on a merging floor that keeps them go out as one system row", async () => {
  const merging: Partial<GenerationCapability> = {
    reasoning: { mode: "none", enabled: false },
    turns: { assistantPrefill: false, midConversationSystem: true, historySystemRows: true, roleHandlingFloor: "merge", explicitPromptCache: false },
  };
  const sent = await send(
    "chat-completions",
    [user(`${MARK}-a1`), { role: "system", content: `${MARK}-s1` }, { role: "system", content: `${MARK}-s2` }, reply(`${MARK}-b1`), user(`${MARK}-c`)],
    merging,
  );
  expect(sent.rows.map((row) => row.role)).toEqual(["user", "system", "assistant", "user"]);
  expect(nonEmpty(sent.rows)[1]?.parts).toEqual([joinRoleText([`${MARK}-s1`, `${MARK}-s2`])]);
});

// On chat-completions the step hands a run over apart and the body's same-role fold groups it, because the SDK's converter
// would join an assistant message's text parts with nothing between them.
test("chat-completions: two plain replies in a row reach the body as one message with a part each, never one run-on text", async () => {
  const sent = await send("chat-completions", [user(`${MARK}-a1`), reply(`${MARK}-b0`), reply(`${MARK}-b1`), user(`${MARK}-c`)], stated("strict"));
  expect(sent.rows.map((row) => row.role)).toEqual(["user", "assistant", "user"]);
  expect(nonEmpty(sent.rows)[1]?.parts).toEqual([`${MARK}-b0`, `${MARK}-b1`]);
});

// On Responses a user run rides one message of input parts, but the converter sends one item per assistant text part,
// so the step joins an assistant run's text and the run stays one item.
test("responses: a user run is one message of parts and an assistant run one item of joined text", async () => {
  const sent = await send("responses", [user(`${MARK}-a1`), user(`${MARK}-a2`), reply(`${MARK}-b0`), reply(`${MARK}-b1`), user(`${MARK}-c`)], stated("strict"));
  expect(sent.rows.map((row) => row.role)).toEqual(["user", "assistant", "user"]);
  expect(nonEmpty(sent.rows)[0].parts).toEqual([`${MARK}-a1`, `${MARK}-a2`]);
  expect(nonEmpty(sent.rows)[1]?.parts).toEqual([joinRoleText([`${MARK}-b0`, `${MARK}-b1`])]);
});
