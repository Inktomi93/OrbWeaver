// The chat-role capability READ, narrowed: `connection.resolveChatCapability` returns the credential-free
// `ResolvedConnectionView`, whose `capability` is the kind union (inference program §6.1). The params deck
// renders the GENERATION descriptor; a chat binding that resolved an embedding-kind row is `undefined` here
// (the server's requirement check refuses it upstream — this is the read seam's honest narrowing).

import type { GenerationRead, ResolvedConnectionView } from "@orb/contracts/inference";

/** The generation capability beside its facts, which say which of its limits and turn cells are guesses. */
export function chatReadOf(view: ResolvedConnectionView | undefined): GenerationRead | undefined {
  return view?.capability.kind === "generation" && view.facts.kind === "generation"
    ? { generation: view.capability.generation, leaves: view.facts.leaves }
    : undefined;
}
