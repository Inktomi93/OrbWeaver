import { batchHandle, databaseForOwner } from "@orb/db/wiring-owner";
import type { GenerationObservationCallback } from "@orb/inference";
import type { GenerationObservationParent } from "#src/ports/chat.needs.ts";
import { createChatContext } from "../context.ts";
import type { GenerationObservationAssemblyContext, GenerationObservationContext } from "../contract/generation-observation.ts";
import type { ChatAssemblyContext } from "../contract/wiring.ts";
import { createGenerationObservationSession } from "../persistence/generation-observation.ts";

/** Entry receives the paid-fact sink, never the private session's SQL assembly and commit methods. */
export function createGenerationObservationSink(
  input: GenerationObservationAssemblyContext,
  parent: GenerationObservationParent,
  target: ChatAssemblyContext,
): GenerationObservationCallback {
  const ctx: GenerationObservationContext = {
    ...input,
    db: databaseForOwner(input.db),
    applyStatsDelta: (batch, _db, delta) => input.applyStatsDelta(batchHandle(batch), input.db, delta),
  };
  return createGenerationObservationSession(ctx, parent, createChatContext(target)).onObservedResult;
}
