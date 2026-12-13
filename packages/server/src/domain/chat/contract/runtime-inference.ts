import type { ResolveHostPrincipalOp } from "@orb/contracts/identity";
import type { TaskAvailabilityOp } from "@orb/contracts/inference";
import type { InferenceRuntime, RoleClientsWithSignal, WordedIntentOp } from "@orb/inference";
import type { AdmittedFunder, UserId } from "@orb/kit/ids";
import type { ChatContext, ChatServiceDeps } from "./context.ts";
import type { BeginGenerationObservation } from "./generation-observation.ts";

/** Funder-scoped runtime ports and the chat-owned observation seam. */

/** The connection domain's turn-time reads, as chat reaches them. */
export interface ChatConnectionOps {
  readonly resolve: InferenceRuntime["resolve"];
  readonly availability: TaskAvailabilityOp<AbortSignal>;
}

export interface ChatInferenceDeps {
  readonly connection: ChatConnectionOps;
  readonly roleClientsFor: (funder: AdmittedFunder) => Promise<RoleClientsWithSignal>;
  readonly resolveHostPrincipal: ResolveHostPrincipalOp;
  readonly wordedIntent: WordedIntentOp;
  readonly beginObservation: BeginGenerationObservation;
  readonly newChatTurnId: ChatContext["newChatTurnId"];
  /** Whether the funder's reranker is a built-in model still on its first download. */
  readonly speakerRerankerDownloading: (funderUserId: UserId, signal: AbortSignal) => Promise<boolean>;
}
/** Turn-time resolution never substitutes the room host for the requested funder. */
export interface ChatInferenceOps
  extends Pick<
      ChatContext,
      "resolveChat" | "resolveSpeakerReranker" | "resolveSpeakerArbiter" | "summarizerRoute" | "embedContextTokens" | "summarizeAvailability" | "summarize"
    >,
    Pick<ChatServiceDeps, "resolveConnection" | "checkSendAvailability"> {}
