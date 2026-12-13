// A composed chat room whose chat connection declares the own-server sampler features a case names, and the first
// chat-completions body its real turn sent.

import type { CreateCharacterInput } from "@orb/contracts/character";
import { createCharacterSchema } from "@orb/contracts/character";
import type { GroupConfigInput } from "@orb/contracts/chat";
import type { DeclaredCapability, EndpointFeatures } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import type { CreatePersonaInput } from "@orb/contracts/persona";
import type { UserIntent } from "@orb/contracts/preset";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { wireOf } from "../scenario-physical.ts";

export const CHARACTER = "Mary Jane Watson";

type Sampling = NonNullable<NonNullable<DeclaredCapability["generation"]>["sampling"]>;

/** The corpus connection's own declaration: the samplers a case states, and the features that spell them. */
export function declared(features: EndpointFeatures, sampling?: Sampling): DeclaredCapability {
  return {
    kind: "generation",
    generation: { input: ["text", "image"], context: { window: 32_000 }, output: { structured: ["schema"] }, ...(sampling === undefined ? {} : { sampling }) },
    server: { detectServer: false },
    routes: [
      { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { structuredMode: "guided-decoding", ...features } },
      { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { structuredMode: "guided-decoding", ...features } },
    ],
  };
}

export interface SamplerRoomOptions {
  readonly params: UserIntent;
  readonly characters?: readonly CreateCharacterInput[];
  readonly personas?: readonly CreatePersonaInput[];
  readonly group?: GroupConfigInput;
  /** Answers a request before the corpus provider does: a server's own endpoint, such as its tokenizer. */
  readonly edge?: (request: Request) => Promise<Response | undefined>;
}

export async function samplerRoom(options: SamplerRoomOptions): Promise<ChatRoot> {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "A reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    memoryEnabled: false,
    characters: options.characters ?? [createCharacterSchema.parse({ handle: "mj", name: CHARACTER, description: "A photographer." })],
    ...(options.personas === undefined ? {} : { personas: options.personas }),
    ...(options.group === undefined ? {} : { group: options.group }),
    promptConfig: { ...DEFAULT_PROMPT_CONFIG, params: options.params },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      return (await options.edge?.(request)) ?? (await physical.execute(request));
    },
  });
}

/** Replace what the room's chat connection declares. */
export async function declareChat(h: ChatRoot, declaration: DeclaredCapability): Promise<void> {
  const bindings = await h.root.services.connection.listBindings({ signal: new AbortController().signal, principal: h.owner });
  const connectionId = bindings.find(({ task }) => task === "chat")?.binding?.connectionId;
  if (connectionId === undefined || connectionId === null) {
    throw new Error("the composed room has no chat connection");
  }
  await h.root.services.connection.update({ principal: h.owner, connectionId, patch: { declared: declaration } });
}

/** Declare the room's chat connection, run one real turn, and return the first chat-completions body it sent. */
export async function turnBody(h: ChatRoot, declaration: DeclaredCapability): Promise<Record<string, unknown>> {
  await declareChat(h, declaration);
  const sent = await wireOf(h, () => h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." }));
  return z.record(z.string(), z.unknown()).parse(sent.bodies[0]);
}
