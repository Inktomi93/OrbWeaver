// A familiar's model on a row whose own server answers two protocols that disagree on tools and on the window: chat
// completions carries no tools and has a small window, Responses carries them and has the row's large one. A tool turn
// goes to Responses and a tool-less turn to chat completions. The provider edge answers each request from one finite
// plan, naming the protocol each reply is for, and records the request it was sent.

import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import type { FiniteReplies } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { ResponsesReply } from "@orb/testkit/node/helpers";
import { openAiResponsesServer } from "@orb/testkit/node/helpers";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

/** The row's own window, which its Responses route carries. */
const ROW_WINDOW = 32_000;
/** The window of the chat completions route, smaller than the row's. */
export const CHAT_ROUTE_WINDOW = 4000;

/** The two protocols a turn reaches, as their request paths end. */
const TURN_PATHS = ["/chat/completions", "/responses"] as const;
type TurnPath = (typeof TURN_PATHS)[number];

/** One reply of the plan, for the protocol the turn it answers is sent on. */
export type EdgeReply =
  | { readonly on: "/responses"; readonly reply: ResponsesReply }
  | { readonly on: "/chat/completions"; readonly reply: CorpusProviderCompletion };

/** One provider request a turn sent: the protocol it reached and its JSON body. */
export interface SentTurn {
  readonly path: TurnPath;
  readonly body: JsonValue;
}

/** A generation row on the corpus endpoint whose chat completions route carries no tools and a smaller window than its
 *  Responses route. With `structured`, both routes take a structured payload, so a compaction and a reaction line can
 *  ride the small route. */
async function splitRow(caller: Caller, options: { readonly structured: boolean }): Promise<UserConnectionId> {
  // The familiar's turns ask to carry their reasoning back. A model that cannot replay its thinking gives that up on both
  // routes alike, which ties them, and a tie goes to the first route listed: the one that carries no tools.
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: ROW_WINDOW },
        tools: { parallel: false },
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], replay: "text" },
        ...(options.structured ? { output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text"] } } : {}),
      },
      server: { detectServer: false },
      ownRoutes: [
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
      ],
      routes: [
        {
          route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null },
          features: { toolCarriage: "none" },
          capability: { generation: { context: { window: CHAT_ROUTE_WINDOW } } },
        },
      ],
    },
  });
  return row.id;
}

/** A generation row whose two routes both carry tools and disagree on carrying reasoning back and on the window: chat
 *  completions, listed first, takes no thinking back and has the small window; Responses takes it back and has the
 *  row's large one. A turn that states no carry ties the routes and goes to the first; a familiar's turn, which carries
 *  its tool chain's thinking back, goes to Responses. */
async function replayRow(caller: Caller): Promise<UserConnectionId> {
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: ROW_WINDOW },
        tools: { parallel: false },
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], replay: "text" },
      },
      server: { detectServer: false },
      ownRoutes: [
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
      ],
      routes: [
        {
          route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null },
          capability: { generation: { context: { window: CHAT_ROUTE_WINDOW }, reasoning: { replay: "none" } } },
        },
      ],
    },
  });
  return row.id;
}

/** Hatch a familiar on the carry row ({@link replayRow}) and bind its role to it. */
export async function hatchOnReplayRow(caller: Caller, grants: Parameters<Caller["buddy"]["hatch"]>[0]["grants"]): Promise<void> {
  const row = await replayRow(caller);
  await caller.buddy.hatch({ grants, connectionId: row });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row });
}

/** Hatch a familiar on the split row and bind its role to it. */
export async function hatchOnSplitRow(
  caller: Caller,
  grants: Parameters<Caller["buddy"]["hatch"]>[0]["grants"],
  options: { readonly structured: boolean } = { structured: false },
): Promise<void> {
  const row = await splitRow(caller, options);
  await caller.buddy.hatch({ grants, connectionId: row });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row });
}

/** The provider edge over a plan: once armed, each turn request takes the next reply, which must be for the protocol the
 *  request reached, and is recorded. Before it is armed, and for discovery and vectors, the corpus supplier answers; the
 *  hatch's own soul turn is such a request. */
export function planEdge(plan: FiniteReplies<EdgeReply>): {
  readonly providerFetch: typeof fetch;
  readonly sent: readonly SentTurn[];
  readonly arm: () => void;
} {
  let armed = false;
  let pending: CorpusProviderCompletion | undefined;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => pending,
  });
  const sent: SentTurn[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    const path = TURN_PATHS.find((candidate) => pathname.endsWith(candidate));
    if (!armed || request.method !== "POST" || path === undefined) {
      return await corpus.execute(request);
    }
    sent.push({ path, body: jsonValueSchema.parse(await request.clone().json()) });
    const next = plan.peek();
    if (next?.on !== path) {
      throw new Error(`the turn was sent to ${path}, where the plan scripted a reply for ${next?.on ?? "nothing"}`);
    }
    plan.take();
    if (next.on === "/responses") {
      return await openAiResponsesServer([], () => next.reply).execute(request);
    }
    pending = next.reply;
    return await corpus.execute(request);
  };
  return {
    providerFetch,
    sent,
    arm: (): void => {
      armed = true;
    },
  };
}

/** A field of a request body, or `undefined` where the body is no object or holds none. */
export function fieldOf(body: JsonValue, key: string): JsonValue | undefined {
  return typeof body === "object" && body !== null && !Array.isArray(body) ? body[key] : undefined;
}
