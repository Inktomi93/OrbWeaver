// A chat room on both kinds of metered route, so a case can put reported and estimated spend on chosen days. OpenRouter
// reports a call's money on the wire when the call states it; LiteRouter reports none. Both declare one price, which
// charges any call that reported no money. The room's other tasks (summarize, embed) stay on the corpus endpoint. The providers' bytes are the only
// scripted edge, and the room's clock is the root's frozen one.

import type { MessageView } from "@orb/contracts/chat";
import type { EndpointFeatures, OwnServerFeature, TokenPricing } from "@orb/contracts/inference";
import { builtinProvider, LITEROUTER_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import type { Clock } from "../../iso/clock.ts";
import { createFrozenClock } from "../../iso/clock.ts";
import { PUBLIC_PEER_ADDRESS, present } from "../../iso/index.ts";
import type { CorpusProviderCompletion } from "../corpus-provider.ts";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
} from "../corpus-provider.ts";
import type { TerminalFrameOptions } from "../provider-stream.ts";
import { SECRET_BOX_TEST_KEY } from "../server.ts";
import type { ChatRoot } from "./composed.ts";
import { createChatRoot } from "./composed.ts";

/** The two metered routes: one whose provider reports each call's cost, one whose calls a declared price estimates. */
const METERED_ROUTES = ["reported", "estimated"] as const;
type MeteredRoute = (typeof METERED_ROUTES)[number];
const ROUTE_PROVIDERS = { reported: OPENROUTER_PROVIDER_ID, estimated: LITEROUTER_PROVIDER_ID } as const satisfies Record<MeteredRoute, string>;

/** The price both routes declare: one cent per input token and two per output token, so a case states the dollar figure
 *  of a call as a literal and the room never recomputes it. */
const METERED_RATES = { inputPerMTok: 10_000, outputPerMTok: 20_000 } as const satisfies TokenPricing;

/** One call's usage as the provider reports it; only the `reported` route carries a stated `costUsd` onto the wire. */
type MeteredCall = NonNullable<TerminalFrameOptions["usage"]>;

export interface MeteredRoom extends ChatRoot {
  readonly clock: Clock;
  /** Generate one reply on `route`, its call reporting `call`; returns the committed reply. */
  readonly reply: (route: MeteredRoute, call: MeteredCall) => Promise<MessageView>;
}

interface MeteredRoomOptions {
  /** Features both routes' connections declare beyond the price, such as the own-server ones a metered route drops. */
  readonly declaredFeatures?: Pick<EndpointFeatures, OwnServerFeature>;
}

/** Own a chat room with one connection per metered route, bound in turn as each reply asks. */
export async function meteredRoom(options: MeteredRoomOptions = {}): Promise<MeteredRoom> {
  await using construction = new AsyncDisposableStack();
  const clock = createFrozenClock();
  const pending: CorpusProviderCompletion[] = [];
  const hosts = new Map(
    METERED_ROUTES.map((route) => {
      const baseUrl = present(builtinProvider(ROUTE_PROVIDERS[route])?.baseUrl);
      const execution = createCorpusProviderExecution({
        baseUrl,
        modelIds: [CORPUS_TEXT_MODEL],
        embedding: CORPUS_EMBEDDING_VECTOR,
        chatText: "",
        structuredReplies: CORPUS_STRUCTURED_REPLIES,
        images: [],
        completion: () => pending.shift(),
      });
      return [new URL(baseUrl).hostname, execution] as const;
    }),
  );
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const corpusHost = new URL(CORPUS_PROVIDER_ENDPOINT).host;
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      server: {
        clock,
        secretBoxKey: SECRET_BOX_TEST_KEY,
        networkExecution: {
          resolver: (name) => (hosts.has(name) ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted address: ${name}`))),
        },
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if (new URL(request.url).host === corpusHost) {
          return await corpus.execute(request);
        }
        const host = hosts.get(new URL(request.url).hostname);
        if (host === undefined) {
          throw new Error(`unscripted provider: ${request.url}`);
        }
        return await host.execute(request);
      },
    }),
  );
  const connections = new Map<MeteredRoute, UserConnectionId>();
  for (const route of METERED_ROUTES) {
    const credential = await h.root.services.credentials.add({ principal: h.owner, provider: ROUTE_PROVIDERS[route], key: `metered-${route}-key` });
    const connection = await h.root.services.connection.create({
      principal: h.owner,
      providerId: ROUTE_PROVIDERS[route],
      credentialId: credential.id,
      baseUrl: null,
      model: CORPUS_TEXT_MODEL,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: 32_000 } },
        server: { detectServer: false },
        routes: [
          { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { pricing: METERED_RATES, ...options.declaredFeatures } },
          { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { pricing: METERED_RATES, ...options.declaredFeatures } },
        ],
      },
    });
    connections.set(route, connection.id);
  }
  const reply = async (route: MeteredRoute, call: MeteredCall): Promise<MessageView> => {
    await h.caller.connection.setBinding({ task: "chat", connectionId: present(connections.get(route)) });
    pending.push({ text: `A reply on the ${route} route.`, toolCalls: [], usage: call });
    const committed = (await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).messages.at(-1);
    if (committed === undefined || pending.length > 0) {
      throw new Error(`the ${route} route committed no scripted reply`);
    }
    return committed;
  };
  const lifetime = construction.move();
  return { ...h, clock, reply, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}
