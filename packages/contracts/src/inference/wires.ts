// The WIRE axis — how bytes are spelled and parsed. The ONLY inference axis that is CODE: one backend per
// member in `@orb/inference`, and a plugin can never add one — providers are data, wires are not.
// `serves` is the policy CEILING for every provider on the wire (a provider row may narrow it, never
// widen it).

import type { MemberMap } from "@orb/kit/strings";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import { CHAT_APIS } from "./apis.ts";
import type { Task } from "./tasks.ts";

export const WIRES = ["openai-compat", "anthropic-messages", "google-generative-ai", "agent-sdk", "local-light"] as const;
export type Wire = (typeof WIRES)[number];
/** Each wire by name, the one spelling a site outside this file imports (`orb/vocabulary-literal`). */
export const WIRE = {
  openaiCompat: "openai-compat",
  anthropicMessages: "anthropic-messages",
  googleGenerativeAi: "google-generative-ai",
  agentSdk: "agent-sdk",
  localLight: "local-light",
} as const satisfies MemberMap<Wire>;
export const wireSchema = z.enum(WIRES) satisfies z.ZodType<Wire>;

/** Which model list a server's facts read: OpenRouter's shared catalog, the Agent SDK daemon's list, Google's
 *  method list, the OpenAI-shaped `GET /v1/models` (with the row's `modelInfoApi` beside it), the Anthropic Models
 *  API, or none. No wire implies `anthropic`: a server whose Messages route relays another server's list states it. */
export const CATALOG_READERS = ["openrouter", "agent-sdk", "google", "openai-models", "anthropic", "none"] as const;
export type CatalogReader = (typeof CATALOG_READERS)[number];

export interface CatalogReaderDef {
  /** Whether the reader names a model list. `none` names none, so a row's routes imply no reader through it. */
  readonly namesList: boolean;
  /** The catalog the reader reads of its own, keying the catalog tables beside the wires; `null` reads the list over a
   *  wire (`catalogWire`). */
  readonly ownSource: string | null;
  /** The reader's list is the OpenAI-shaped one, the only list a server can be identified behind. */
  readonly listsOpenAiShape: boolean;
}

/** Each reader's facts. A reader added to {@link CATALOG_READERS} fails `tsc` here until it states both. */
export const CATALOG_READER_DEFS = {
  openrouter: { namesList: true, ownSource: "openrouter", listsOpenAiShape: false },
  "agent-sdk": { namesList: true, ownSource: null, listsOpenAiShape: false },
  google: { namesList: true, ownSource: null, listsOpenAiShape: false },
  "openai-models": { namesList: true, ownSource: null, listsOpenAiShape: true },
  anthropic: { namesList: true, ownSource: null, listsOpenAiShape: false },
  none: { namesList: false, ownSource: null, listsOpenAiShape: false },
} as const satisfies Readonly<Record<CatalogReader, CatalogReaderDef>>;

/** The catalogs a reader reads of its own: the sources a catalog table holds beside the wires. */
export type OwnCatalogSource = NonNullable<(typeof CATALOG_READER_DEFS)[CatalogReader]["ownSource"]>;

/** The protocol a server's diagnostics speak: its key check, credit read, model list, sign-in check and test request.
 *  A server fact, so a connection's pinned api never changes how its server is probed. */
export const SERVER_DIAGNOSTICS = ["openai", "anthropic", "google", "agent-sdk", "none"] as const;
export type ServerDiagnostics = (typeof SERVER_DIAGNOSTICS)[number];

/** The route of the server each diagnostics protocol reads through: the backend that speaks it, and the chat api of the
 *  route it dials (a route that carries no chat api, such as an embedder's, matches on the wire). `none` reads nothing. */
export const DIAGNOSTICS_ROUTES: Readonly<Record<ServerDiagnostics, { readonly wire: Wire; readonly api: ChatApi } | null>> = {
  openai: { wire: "openai-compat", api: "chat-completions" },
  anthropic: { wire: "anthropic-messages", api: "anthropic-messages" },
  google: { wire: "google-generative-ai", api: "google-generative-ai" },
  "agent-sdk": { wire: "agent-sdk", api: "agent-sdk" },
  none: null,
};

/** The chat api each wire's "Send a test request" dials, or `null` for a wire whose backend implements no inspect. Inspect
 *  runs on the first route of the connection whose wire inspects, not on the leading protocol's diagnostics: a server
 *  that answers Messages first and chat completions second is tested through chat. A new wire fails `tsc` here until it
 *  says whether it inspects. */
export const WIRE_INSPECT_API = {
  "openai-compat": "chat-completions",
  "anthropic-messages": null,
  "google-generative-ai": null,
  "agent-sdk": null,
  "local-light": null,
} as const satisfies Readonly<Record<Wire, ChatApi | null>>;

/** Whether a route of `wire` that answers `api` (`null`: a route with no chat api, such as an embedder's) can be inspected. */
export function inspectsOnRoute(wire: Wire, api: ChatApi | null): boolean {
  const inspected = WIRE_INSPECT_API[wire];
  return inspected !== null && (api === null || api === inspected);
}

/** Where a chat protocol keeps the conversation: the request carries the whole transcript as a history array, or the
 *  runtime holds a session and the request carries the next prompt beside a seed. */
const TRANSCRIPT_HOMES = ["request", "session"] as const;
type TranscriptHome = (typeof TRANSCRIPT_HOMES)[number];

/** Each chat protocol's {@link TranscriptHome}. The request arm a protocol takes, and every route decision that reads a
 *  history or a tools array, derive from this row, so a protocol added to `CHAT_APIS` fails `tsc` here first. */
const CHAT_API_TRANSCRIPT = {
  "chat-completions": "request",
  responses: "request",
  "anthropic-messages": "request",
  "google-generative-ai": "request",
  "agent-sdk": "session",
} as const satisfies Readonly<Record<ChatApi, TranscriptHome>>;

/** The protocols whose runtime holds the session: the request carries a prompt, not a history. */
export type SessionChatApi = { [A in ChatApi]: (typeof CHAT_API_TRANSCRIPT)[A] extends "session" ? A : never }[ChatApi];
/** The protocols whose request carries the whole transcript and a tools array. */
export type TranscriptChatApi = Exclude<ChatApi, SessionChatApi>;

/** Whether the protocol's request carries the transcript as a history array. */
export function carriesTranscript(api: ChatApi): api is TranscriptChatApi {
  return CHAT_API_TRANSCRIPT[api] === "request";
}

/** The {@link SessionChatApi} members as a list, for a schema that admits only the transcript protocols. */
export const SESSION_CHAT_APIS: readonly SessionChatApi[] = CHAT_APIS.filter((api): api is SessionChatApi => !carriesTranscript(api));

/** Where a wire's backend runs a request: over HTTP to a server, in a child process the app spawns, or inside the app's
 *  own process. */
const WIRE_RUNTIMES = ["http", "subprocess", "in-process"] as const;
type WireRuntime = (typeof WIRE_RUNTIMES)[number];

export interface WireDef {
  /** The chat protocols this wire can speak. A provider row lists a SUBSET. */
  readonly apis: readonly ChatApi[];
  /** The tasks a backend for this wire implements — the ceiling `providerTasks` intersects. */
  readonly serves: readonly Task[];
  /** Where the backend runs: an `in-process` wire loads Hub models by id and probes locally; a `subprocess` wire needs
   *  its executable. */
  readonly runtime: WireRuntime;
  /** The protocol owns compaction itself (managed markers and their system-token accounting). */
  readonly managesCompaction: boolean;
  /** The model list a server on this wire publishes; a row whose routes imply two states its own
   *  (`features.catalogReader`). */
  readonly catalogReader: CatalogReader;
  /** `rerank` is a plain POST to the row's `features.rerankPath`, so a row without the path cannot serve it. */
  readonly rerankNeedsPath: boolean;
  /** Whether a route on this wire names a transport package (`dialect`); only the openai-compat backend has more than one. */
  readonly takesDialect: boolean;
}

// `as const satisfies` keeps each row's literal `serves`, `apis` and `runtime`, so a backend's type derives from its
// wire's row (`WireTask`); the exported value keeps the plain `WireDef` shape every reader expects.
const wireDefinitions = {
  "google-generative-ai": {
    apis: ["google-generative-ai"],
    serves: ["chat", "summarize", "structured", "generateImage", "embed", "imageEmbed", "buddy"],
    runtime: "http",
    managesCompaction: false,
    catalogReader: "google",
    rerankNeedsPath: false,
    takesDialect: false,
  },
  // Two transports (`openai-compatible`, `openrouter`), one backend over the Vercel AI SDK, and two
  // chat protocols: `/chat/completions` and `/responses` (the latter over `@ai-sdk/openai`'s `.responses()`;
  // provider rows list the subset they actually serve).
  // `generateImage` rides the row's `features.images` arm, `rerank` the row's `features.rerankPath`,
  // `imageEmbed` a model whose embedding capability declares `input ∋ image` — the wire CAN serve them;
  // `connectionTasks` + `requirementMet` decide per row.
  "openai-compat": {
    apis: ["chat-completions", "responses"],
    serves: ["chat", "summarize", "structured", "generateImage", "embed", "imageEmbed", "rerank", "buddy"],
    runtime: "http",
    managesCompaction: false,
    catalogReader: "openai-models",
    rerankNeedsPath: true,
    takesDialect: true,
  },
  // First-party API key over `@ai-sdk/anthropic`.
  "anthropic-messages": {
    apis: ["anthropic-messages"],
    serves: ["chat", "summarize", "structured", "buddy"],
    runtime: "http",
    managesCompaction: false,
    catalogReader: "none",
    rerankNeedsPath: false,
    takesDialect: false,
  },
  // The subscription's wire and nothing else's.
  "agent-sdk": {
    apis: ["agent-sdk"],
    serves: ["chat", "summarize", "structured", "buddy"],
    runtime: "subprocess",
    managesCompaction: true,
    catalogReader: "agent-sdk",
    rerankNeedsPath: false,
    takesDialect: false,
  },
  // In-process ONNX runtime; a generation entry in `curated/local-light.json` + a `chat` method widens it.
  "local-light": {
    apis: [],
    serves: ["embed", "imageEmbed", "rerank"],
    runtime: "in-process",
    managesCompaction: false,
    catalogReader: "none",
    rerankNeedsPath: false,
    takesDialect: false,
  },
} as const satisfies Record<Wire, WireDef>;

export const WIRE_DEFS: Readonly<Record<Wire, WireDef>> = wireDefinitions;

/** The model-list readers the wires of `routes` imply, each once; a wire whose reader names no list implies none. A row
 *  whose routes imply two must state the one its facts read. */
export function catalogReadersImpliedBy(routes: readonly { readonly wire: Wire }[]): ReadonlySet<CatalogReader> {
  return new Set(routes.map((route) => WIRE_DEFS[route.wire].catalogReader).filter((reader) => CATALOG_READER_DEFS[reader].namesList));
}

/** The tasks a wire's backend implements, as a type: a backend that misses one fails `tsc`. */
export type WireTask<W extends Wire> = (typeof wireDefinitions)[W]["serves"][number];
/** The chat protocols a wire speaks, as a type; `never` on a wire with none. */
export type WireApi<W extends Wire> = (typeof wireDefinitions)[W]["apis"][number];
/** The chat protocols the openai-compatible wire speaks. */
export type OpenAiCompatApi = WireApi<typeof WIRE.openaiCompat>;
/** The wires whose backend implements at least one of `T`. */
export type WiresServing<T extends Task> = { [W in Wire]: [Extract<WireTask<W>, T>] extends [never] ? never : W }[Wire];
/** A route's server URL on wire `W`: a wire that runs over HTTP always dials one; the others dial none. */
export type WireBaseUrl<W extends Wire> = W extends Wire ? ((typeof wireDefinitions)[W]["runtime"] extends "http" ? string : null) : never;
/** The wire whose row lists chat protocol `A`; each protocol belongs to exactly one wire. */
export type WireOfApi<A extends ChatApi> = { [W in Wire]: A extends WireApi<W> ? W : never }[Wire];

/** The wire each chat protocol rides, so a protocol's wire facts are read through its own wire and never another's. A
 *  protocol added to {@link CHAT_APIS} fails `tsc` here until it names its wire, and a protocol that moves wire fails
 *  where {@link WireOfApi} no longer matches. */
export const WIRE_OF_API = {
  "chat-completions": WIRE.openaiCompat,
  responses: WIRE.openaiCompat,
  "anthropic-messages": WIRE.anthropicMessages,
  "google-generative-ai": WIRE.googleGenerativeAi,
  "agent-sdk": WIRE.agentSdk,
} as const satisfies { readonly [A in ChatApi]: WireOfApi<A> };

/** Wires whose SDK grows the output cap by a manual thinking budget itself: `@ai-sdk/anthropic` sends
 *  `max_tokens = maxOutputTokens + budget_tokens` on `thinking.type: "enabled"`, so the funnel must not add it too. The
 *  SDK is the wire's, so the fact is the same for every server on it. */
export const WIRE_ADDS_THINKING_BUDGET: Readonly<Record<Wire, boolean>> = {
  "openai-compat": false,
  "anthropic-messages": true,
  "google-generative-ai": false,
  "agent-sdk": false,
  "local-light": false,
};

/** Wires whose request carries a verbosity field. The Messages and Gemini wires spell none, so a level a row states for a
 *  model there never reaches it: the funnel drops it once, by name. */
export const WIRE_HAS_VERBOSITY_FIELD: Readonly<Record<Wire, boolean>> = {
  "openai-compat": true,
  "anthropic-messages": false,
  "google-generative-ai": false,
  "agent-sdk": false,
  "local-light": false,
};

/** Wires whose body must state an output cap: the Messages API requires `max_tokens`, and `@ai-sdk/anthropic` fills an
 *  absent one from its own model table, which overrides the route's stated ceiling. The bundled Claude runtime does the
 *  same with an unset `CLAUDE_CODE_MAX_OUTPUT_TOKENS`. The funnel sends that ceiling. */
export const WIRE_REQUIRES_OUTPUT_CAP: Readonly<Record<Wire, boolean>> = {
  "openai-compat": false,
  "anthropic-messages": true,
  "google-generative-ai": false,
  "agent-sdk": true,
  "local-light": false,
};
