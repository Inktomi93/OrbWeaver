// Finite raw HTTP replies feed the production graph; no fixture builds engine contexts or outcomes.
import type { GroupConfigInput } from "@orb/contracts/chat";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import type { JsonValue } from "@orb/kit/json";
import { createSeededIds, finiteReplies } from "@orb/testkit/iso";
import type { ChatRoot, ChatRootOptions } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";

export type CoreWireReply = (request: Request) => Response | Promise<Response>;
const coreIds = createSeededIds();
/** The group posture every core room opens under; a chat started later in the same room takes it from here. */
export const CORE_ROOM_GROUP = { output: "per-speaker", policy: "list", allowSelfResponses: true } as const satisfies GroupConfigInput;

/** Each physical foreground request goes to `dispatch`; discovery and vector bytes retain the canonical supplier. */
export async function coreDispatchRoom(dispatch: CoreWireReply, options: Omit<ChatRootOptions, "providerFetch"> = {}): Promise<ChatRoot> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    memoryEnabled: false,
    group: CORE_ROOM_GROUP,
    ...options,
    server: { ids: coreIds, ...options.server },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
        return await corpus.execute(request);
      }
      request.signal.throwIfAborted();
      return await dispatch(request);
    },
  });
}

/** Each physical foreground request consumes one reply, and a reply left over fails the room's disposal. */
export async function coreHttpRoom(replies: readonly CoreWireReply[], options: Omit<ChatRootOptions, "providerFetch"> = {}): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const nextReply = construction.use(finiteReplies("core HTTP", replies)).take;
  const h = construction.use(await coreDispatchRoom(async (request) => await nextReply()(request), options));
  const lifetime = construction.move();
  return { ...h, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

/** Encode only external protocol bytes; production owns parsing, reduction and accounting. */
export function coreFrame(value: JsonValue): string {
  return `data: ${JSON.stringify(value)}`;
}

/** Terminate a finite native SSE response without replacing its parser or model result. */
export function coreSse(frames: readonly string[]): Response {
  return new Response(`${[...frames, "data: [DONE]"].join("\n\n")}\n\n`, { headers: { "content-type": "text/event-stream" } });
}
/** One finished prose reply: a single content frame and the terminal usage line. */
export function coreProse(text: string): Response {
  return coreSse([coreFrame({ choices: [{ delta: { content: text } }] }), terminalSseLine({ usage: { promptTokens: 4, completionTokens: 2 } })]);
}

/** Stream `frames`, then hold the open response until the turn's own cancellation closes it. `streamed` resolves
 *  once the frames went out and `closed` once the physical stream ended. */
export function corePartialReply(frames: readonly string[]): {
  readonly streamed: Promise<void>;
  readonly closed: Promise<void>;
  readonly respond: (request: Request) => Response;
} {
  const streamed = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  return {
    streamed: streamed.promise,
    closed: closed.promise,
    respond: (request): Response => {
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>(
          {
            async pull(controller): Promise<void> {
              if (!sent) {
                sent = true;
                controller.enqueue(new TextEncoder().encode(frames.map((frame) => `${frame}\n\n`).join("")));
                streamed.resolve();
                return;
              }
              const interrupted = Promise.withResolvers<never>();
              const abort = (): void => interrupted.reject(request.signal.reason);
              try {
                request.signal.throwIfAborted();
                request.signal.addEventListener("abort", abort, { once: true });
                await interrupted.promise;
              } finally {
                request.signal.removeEventListener("abort", abort);
                closed.resolve();
              }
            },
            cancel(): void {
              closed.resolve();
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  };
}

/** Pause only external HTTP admission; actual cancellation releases and joins this physical edge. */
export function coreHeldReply(): {
  readonly reached: Promise<AbortSignal>;
  readonly release: () => void;
  readonly respond: (request: Request) => Promise<Response>;
} {
  const reached = Promise.withResolvers<AbortSignal>();
  const released = Promise.withResolvers<void>();
  return {
    reached: reached.promise,
    release: () => released.resolve(),
    respond: async (request): Promise<Response> => {
      const interrupted = Promise.withResolvers<never>();
      const abort = (): void => interrupted.reject(request.signal.reason);
      request.signal.addEventListener("abort", abort, { once: true });
      try {
        request.signal.throwIfAborted();
        reached.resolve(request.signal);
        await Promise.race([released.promise, interrupted.promise]);
        return coreSse([
          coreFrame({ choices: [{ delta: { content: "The held reply finishes." } }] }),
          terminalSseLine({ usage: { promptTokens: 4, completionTokens: 2 } }),
        ]);
      } finally {
        request.signal.removeEventListener("abort", abort);
      }
    },
  };
}

/** The price {@link priceCoreChat} declares. */
export const CORE_RATES = { inputPerMTok: 1, outputPerMTok: 2 } as const;

/** Declare {@link CORE_RATES} on the room's chat connection, the price a call with no reported cost is charged at. */
export async function priceCoreChat(h: ChatRoot): Promise<void> {
  const bindings = await h.root.services.connection.listBindings({ signal: new AbortController().signal, principal: h.owner });
  const connectionId = bindings.find(({ task }) => task === "chat")?.binding?.connectionId;
  if (connectionId === undefined || connectionId === null) {
    throw new Error("the core room has no chat connection");
  }
  const connection = await h.root.services.connection.get({ principal: h.owner, connectionId });
  await h.root.services.connection.update({
    principal: h.owner,
    connectionId,
    patch: {
      declared: declaredCapabilitySchema.parse({
        ...connection.declared,
        routes: [
          { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { pricing: CORE_RATES } },
          { route: { wire: "openai-compat", api: null, path: null }, features: { pricing: CORE_RATES } },
        ],
      }),
    },
  });
}

/** The dollars `tokensIn` and `tokensOut` cost at {@link CORE_RATES}. */
export function coreUsdAt(tokensIn: number, tokensOut: number): number {
  return (tokensIn * CORE_RATES.inputPerMTok + tokensOut * CORE_RATES.outputPerMTok) / 1_000_000;
}
