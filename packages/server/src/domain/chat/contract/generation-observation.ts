import type { MessageView, RoomClaim } from "@orb/contracts/chat";
import type { GenerationUsageLeg } from "@orb/contracts/inference";
import type { StatsDelta } from "@orb/contracts/stats";
import type { Db, messages, messageVariants } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { DbAssemblyInput } from "@orb/db/wiring";
import type { GenerationObservationCallback } from "@orb/inference";
import type { ChatId, MessageId, MessageVariantId, UserConnectionId, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { SQL } from "drizzle-orm";
import type { BeginGenerationObservationOp, GenerationObservationParent } from "#src/ports/chat.needs.ts";
import type { ApplyStatsDelta } from "#src/ports/spend.ts";
import type { ChatStatsBatchWiring } from "./stats-batch.ts";

export interface GenerationObservationContext {
  readonly db: Db;
  readonly now: Clock;
  readonly applyStatsDelta: ApplyStatsDelta<BatchStmt[], Db>;
}

export type GenerationObservationAssemblyContext = Omit<DbAssemblyInput<GenerationObservationContext>, "applyStatsDelta"> &
  Pick<ChatStatsBatchWiring, "applyStatsDelta">;

export interface GenerationObservationFact {
  readonly ordinal: number;
  readonly funderUserId: UserId;
  readonly connectionId: UserConnectionId | null;
  readonly leg: GenerationUsageLeg;
}

export interface GenerationObservationGroup {
  readonly parent: GenerationObservationParent;
  readonly facts: readonly GenerationObservationFact[];
}

export interface GenerationObservationRemovalScope {
  readonly chatIds: readonly ChatId[];
  readonly messageIds?: readonly MessageId[];
  readonly variantIds?: readonly MessageVariantId[];
  readonly chatPredicate?: SQL;
}

export interface GenerationObservationSession {
  readonly onObservedResult: GenerationObservationCallback;
  /** Retains a call no provider reported, at the engine's own estimate, under the next ordinal. */
  readonly onCutCall: (fact: Omit<GenerationObservationFact, "ordinal">) => Promise<void>;
  readonly load: () => Promise<readonly GenerationObservationFact[]>;
  readonly transferStatements: (facts: readonly GenerationObservationFact[], predicate?: SQL) => readonly BatchStmt[];
  /** The turn's canon commit. It takes the claim the turn's verb took, so a turn cannot commit before its room's
   *  claim (D166). */
  readonly commit: (claim: RoomClaim, statements: readonly BatchStmt[], facts: readonly GenerationObservationFact[], predicate?: SQL) => Promise<void>;
}

/** Entry-composed private sink; the caller already admitted the retained source operation. */
export type BeginGenerationObservation = BeginGenerationObservationOp<GenerationObservationCallback>;

/** The canon identity and bytes already captured before deriving a retained mutation's deltas. */
export type RetainedCanonSource = Pick<MessageView, "id" | "chatId" | "characterId" | "role" | "selectedVariantId" | "content" | "reasoning" | "variantCount">;

export interface RetainedCanonMutation {
  readonly deltas: readonly StatsDelta[];
  readonly sources: readonly RetainedCanonSource[];
  readonly contributions: readonly RetainedCanonContributions[];
  /** A verb's own write-time condition, held by the same fence as the canon capture. */
  readonly admission?: SQL | undefined;
}

export interface RetainedCanonCapturedView extends MessageView {
  readonly contributions: RetainedCanonContributions;
}

/** Canon and every variant are read together before any signed contribution is derived. */
export interface RetainedCanonContributions {
  readonly slots: readonly (typeof messages.$inferSelect)[];
  readonly views: readonly MessageView[];
  readonly variants: readonly (typeof messageVariants.$inferSelect)[];
  readonly predicate: SQL;
}

export type RetainedTurnStats = Pick<RetainedCanonMutation, "deltas" | "contributions">;
export type RetainedCanonCapture = Pick<RetainedCanonMutation, "sources" | "contributions">;

/** Prepared retained-data deltas and their exact cohort/voice write predicate. */
export interface PreparedRetainedCanonStats {
  readonly ownerIds: readonly UserId[];
  readonly predicate: SQL;
  readonly deltas: readonly StatsDelta[];
}
