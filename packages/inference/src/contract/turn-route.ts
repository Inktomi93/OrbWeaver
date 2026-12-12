// The shapes of the turn-route door (`roles/turn-route.ts`): what a turn asks of its route before its request exists,
// and the branded answer. The brand lives here so a request input (`ForcedToolRoundInput`) can demand a door answer.

import type { CarriedOnlyAttachmentType } from "@orb/contracts/assets";
import type { ResolvedWarning, StructuredVehicle } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatId } from "@orb/kit/ids";
import type { ChatHistoryMessage, ChatTool, ChatTurnTask, GenerationObservationCallback } from "./chat.ts";
import type { ChatPosture } from "./chat-posture.ts";
import type { Resolved } from "./resolved.ts";

/** A structured payload the turn asks for. */
export interface TurnStructured {
  /** The format the turn sends. Absent asks whether the route carries a structured payload at all, before the caller
   *  has built its schema. */
  readonly format?: ResponseFormat | undefined;
  /** The vehicles the turn will not let the format ride, the same set its request withholds. */
  readonly withheld?: readonly StructuredVehicle[] | undefined;
}

/** What a turn asks of its route before its request exists. */
export interface TurnNeeds {
  /** The params the turn states; a value no offered route's model takes is removed here, as the turn removes it (D68). */
  readonly params: UserIntent;
  /** The posture the turn's request carries: a structured or summarize item is `side-gen`. Absent is a chat turn. */
  readonly posture?: ChatPosture | undefined;
  /** The turn offers tools it executes. */
  readonly tools: boolean;
  /** The turn forces a call to one of its tools: a forced tool round. Asked only while the tools ride. */
  readonly forced?: boolean | undefined;
  /** The turn offers terminal declarations (D112), which ride only where the route writes prose beside tool calls. */
  readonly terminal: boolean;
  /** The turn ends on an assistant row it asks the model to continue: a Continue, or an authored tail prefill. */
  readonly continues: boolean;
  /** The authored chain of thought the turn rides for a continued row. */
  readonly prefillReasoning?: string | undefined;
  readonly structured?: TurnStructured | undefined;
}

/** Whether a continued trailing row keeps its stamp on the route, and the drop the turn reports where its tools stood
 *  the stamp down. A model that cannot continue a row is not honored and carries no warning. */
export interface TurnPrefill {
  readonly honored: boolean;
  readonly warning?: ResolvedWarning | undefined;
}

/** The system-row facts a turn's cue replay reads on its route (D262). */
export interface TurnSystemRows {
  /** The route's model binds replayed thinking to the unchanged prefix before it. */
  readonly thinkingBindsToPrefix: boolean;
  /** The route takes a turn-scoped system row, one that ends the history and one inside it. */
  readonly turnScoped: boolean;
}

declare const turnRouteBrand: unique symbol;

/** What a turn carries on the route it is sent on: a {@link TurnRoute} before its brand. */
export interface TurnRouteFacts<T extends ChatTurnTask = "chat"> {
  /** The connection addressed by that route. Its offered routes stay on it, so the runner still chooses over the real
   *  request, and every fact read off it is the route's. */
  readonly connection: Resolved<T>;
  /** The route carries offered tools, as a `tools[]` array or a server the runtime drives. */
  readonly carriesTools: boolean;
  /** The route writes prose beside tool calls. */
  readonly coEmitsProse: boolean;
  /** The turn's executed tools ride. */
  readonly toolsRide: boolean;
  /** The turn's forced round rides as a forced `tools[]` array; false unless the needs asked for one. */
  readonly forcedRound: boolean;
  /** The turn's terminal declarations ride. */
  readonly terminalRides: boolean;
  readonly prefill: TurnPrefill;
  /** The structured vehicles the route carries, beyond the ones the needs withhold. */
  readonly structured: readonly StructuredVehicle[];
  /** The attachment types beside pictures and video the route sends. */
  readonly attachable: readonly CarriedOnlyAttachmentType[];
  /** The route's model reads images. */
  readonly imageInput: boolean;
  readonly systemRows: TurnSystemRows;
}

/** The route a turn with given {@link TurnNeeds} is sent on, and what it carries there. Only `turnRouteOf` mints one. */
export type TurnRoute<T extends ChatTurnTask = "chat"> = TurnRouteFacts<T> & { readonly [turnRouteBrand]: true };

/**
 * A state-only TOOL ROUND on a CHAT connection: one request whose model MUST answer with tool calls
 * (`toolChoice: required`), no prose expected. `toForcedToolRoundRequest` (`roles/chat-rounds.ts`) projects it. A
 * route with no wire `tools[]` cannot carry it, so the round is built on the turn route asked for it, whose
 * `forcedRound` the caller reads before it builds one.
 */
export interface ForcedToolRoundInput {
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** The route the round is sent on: the turn route asked with the round's params, its tools and `forced`. */
  readonly route: TurnRoute;
  readonly chatId: ChatId;
  readonly systemPrompt: string;
  readonly history: readonly ChatHistoryMessage[];
  readonly tools: readonly ChatTool[];
  /** The caller's generation params. The round runs under the chat posture: an effort left unset rides the model's
   *  default, so a caller that must not think states `effort: "none"`. `{}` states nothing. */
  readonly params: UserIntent;
  readonly signal: AbortSignal;
}
