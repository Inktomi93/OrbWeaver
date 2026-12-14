// The shapes of the turn-route door (`roles/turn-route.ts`): what a turn asks of its route before its request exists,
// and the door's answer. The answer's class lives here so a request input (`ForcedToolRoundInput`) can demand one.

import type { CarriedOnlyAttachmentType } from "@orb/contracts/assets";
import type { ResolvedWarning, StructuredVehicle } from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatId } from "@orb/kit/ids";
import type { ChatHistoryMessage, ChatTool, ChatTurnTask, GenerationObservationCallback } from "./chat.ts";
import type { ChatPosture } from "./chat-posture.ts";
import type { Resolved } from "./resolved.ts";
import type { SideGenTask } from "./side-gen.ts";
import type { SentIntent, WordFreeIntent } from "./words.ts";

/** A structured payload the turn asks for. */
export interface TurnStructured {
  /** The format the turn sends. Absent asks whether the route carries a structured payload at all, before the caller
   *  has built its schema. */
  readonly format?: ResponseFormat | undefined;
  /** The vehicles the turn will not let the format ride, the same set its request withholds. */
  readonly withheld?: readonly StructuredVehicle[] | undefined;
}

/**
 * A list of tools a turn states to its route: the exact set the send carries, `[]` when it carries none, or `null` for a
 * gate's question asked before the list exists, whether tools ride at all. The probe composes a list as written, so a
 * strict-tool ceiling answers the route as the send meets it. A send reads its tools off the ask or the route it was
 * asked with, and demands a list, so a gate's `null` never reaches a request.
 */
export type ToolListing = readonly ChatTool[] | null;

/** What a turn asks of its route before its request exists: the needs a {@link TurnAsk} holds. */
export interface TurnNeeds<E extends ToolListing = ToolListing, M extends ToolListing = ToolListing> {
  /** The params the turn sends, its word lists expanded once for the door and the send alike; a value no offered
   *  route's model takes is removed here, as the turn removes it (D68). */
  readonly params: SentIntent;
  /** The posture the turn's request carries: a structured or summarize item is `side-gen`. Absent is a chat turn. */
  readonly posture?: ChatPosture | undefined;
  /** The tools the turn executes. */
  readonly tools: E;
  /** The turn forces a call to one of its tools: a forced tool round. Asked only while the tools ride. */
  readonly forced?: boolean | undefined;
  /** The terminal declarations the turn mounts (D112), which ride only where the route writes prose beside tool calls. */
  readonly terminal: M;
  /** The turn ends on an assistant row it asks the model to continue: a Continue, or an authored tail prefill. */
  readonly continues: boolean;
  /** The authored chain of thought the turn rides for a continued row. */
  readonly prefillReasoning?: string | undefined;
  readonly structured?: TurnStructured | undefined;
}

/** The tasks whose connection the turn-route door asks: a chat-shaped turn, or a summarize or structured item. */
export type TurnAskTask = ChatTurnTask | SideGenTask;

const TURN_ASK_FAMILIES = ["chat-turn", "quiet", "side-gen", "fold", "familiar-turn", "familiar-item", "forced-round", "structured-round"] as const;

/**
 * The send family a builder mints an ask for (`roles/turn-ask.ts`), one per builder. It lives in the type alone: an ask
 * and the route asked with it carry their family as a phantom, and a send names the families it takes, so an ask of one
 * family cannot reach another family's send even when its tools and params match.
 */
export type TurnAskFamily = (typeof TURN_ASK_FAMILIES)[number];

// The phantom's key: declared, never defined, so the family exists only in the type. The member keyed by it is
// optional because no value ever holds it; `tsc` still compares its type, so one family's ask is refused at another's
// send. A required member would also make the class a branded witness, which the door's task-narrowing overloads are not.
declare const SEND_FAMILY: unique symbol;

// The ask's constructor key. It never leaves this module, so only {@link mintTurnAsk} constructs an ask.
const TURN_ASK_KEY = Symbol("turn-ask");

/**
 * What the turn-route door is asked: the connection a send goes out on and the needs it states, built by one builder per
 * send family (`roles/turn-ask.ts`) from that family's raw ingredients. The send and every preview of the family read
 * one such value, so a preview cannot ask with an input the send lacks or miss one it has.
 *
 * @remarks Like {@link TurnRoute}, the state lives in private fields behind getters and the constructor takes a key only
 * this module holds, so an object literal, a spread copy or a call through `ask.constructor` is refused: the type of a
 * hand-built input does not extend `TurnAsk`, and the constructor throws.
 */
export class TurnAsk<
  T extends TurnAskTask = "chat",
  P extends SentIntent = SentIntent,
  E extends ToolListing = readonly ChatTool[],
  M extends ToolListing = readonly ChatTool[],
  F extends TurnAskFamily = TurnAskFamily,
> {
  /** The send family that minted the ask ({@link TurnAskFamily}): a type with no runtime value. */
  declare readonly [SEND_FAMILY]?: F;
  readonly #connection: Resolved<T>;
  readonly #needs: TurnNeeds<E, M> & { readonly params: P };

  constructor(key: typeof TURN_ASK_KEY, connection: Resolved<T>, needs: TurnNeeds<E, M> & { readonly params: P }) {
    if (key !== TURN_ASK_KEY) {
      throw new TypeError("a TurnAsk is minted only by a send family's builder");
    }
    this.#connection = connection;
    this.#needs = needs;
  }

  /** The connection the send goes out on, every offered route still on it. */
  get connection(): Resolved<T> {
    return this.#connection;
  }
  /** The params the send carries: the request reads this value, as the door weighed it. */
  get params(): P {
    return this.#needs.params;
  }
  /** The tools the send carries: the request reads this list, as the door weighed it. */
  get tools(): E {
    return this.#needs.tools;
  }
  /** The terminal declarations the send mounts, as the door weighed them. */
  get terminal(): M {
    return this.#needs.terminal;
  }
  /** The needs the door weighs. */
  get needs(): TurnNeeds<E, M> {
    return this.#needs;
  }
}

/** A structured round's send: the ask its route is asked with, and the format the request sends. The ask holds the
 *  round's params, its connection and the vehicles it withholds, so a probe and the send read one value. */
export interface StructuredRoundSend {
  readonly ask: TurnAsk<"chat", WordFreeIntent, readonly [], readonly [], "structured-round">;
  readonly format: ResponseFormat;
}

/**
 * A one-shot SCHEMA-CONSTRAINED generation on a CHAT connection, whatever its wire: the caller hands over the two
 * prompts and the round's send, and `runStructuredChat` (`roles/chat-rounds.ts`) runs it as one side-generation chat
 * turn on the send's connection with its params. The format passes through untouched; the backend plans how it rides.
 */
export interface StructuredChatInput {
  readonly send: StructuredRoundSend;
  /** The wire-capture correlation key; only the backends whose request carries a chat id stamp it. */
  readonly chatId: ChatId;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly signal: AbortSignal;
}

/** The turn-ask builders' mint; the package door does not export it. */
export function mintTurnAsk<T extends TurnAskTask, P extends SentIntent, E extends ToolListing, M extends ToolListing, F extends TurnAskFamily>(
  connection: Resolved<T>,
  needs: TurnNeeds<E, M> & { readonly params: P },
): TurnAsk<T, P, E, M, F> {
  return new TurnAsk(TURN_ASK_KEY, connection, needs);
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

/** What a turn carries on the route it is sent on: the facts a {@link TurnRoute} holds. */
export interface TurnRouteFacts<T extends ChatTurnTask = "chat", E extends ToolListing = readonly ChatTool[], M extends ToolListing = readonly ChatTool[]> {
  /** The connection addressed by that route. Its offered routes stay on it, so the runner still chooses over the real
   *  request, and every fact read off it is the route's. */
  readonly connection: Resolved<T>;
  /** The params the route was asked with, the ask's own: a request built on the route sends these. */
  readonly params: SentIntent;
  /** The tools the route was asked with, the ask's own: a request built on the route sends these where they ride. */
  readonly tools: E;
  /** The terminal declarations the route was asked with, mounted where they ride. */
  readonly terminal: M;
  /** The route carries offered tools, as a `tools[]` array or a server the runtime drives. */
  readonly carriesTools: boolean;
  /** The route writes prose beside tool calls. */
  readonly coEmitsProse: boolean;
  /** The turn's executed tools ride. */
  readonly toolsRide: boolean;
  /** The turn's forced round rides as a forced `tools[]` array; false unless the needs asked for one. */
  readonly forcedRound: boolean;
  /** The forced round goes out forced: false where the round composed on the route sends `required` as `auto` (a
   *  model that refuses a required choice, or thinking on a route that cannot force a call while it thinks), so the
   *  model may answer without a call. Never true unless {@link TurnRouteFacts.forcedRound} is. */
  readonly choiceForced: boolean;
  /** The turn's terminal declarations ride. */
  readonly terminalRides: boolean;
  /** Why the turn's executed tools stood down although the route carries tools: no route takes the list as written. */
  readonly toolsWithheld: ResolvedWarning | null;
  /** Why the turn's terminal declarations stood down although the route carries tools and writes prose beside them. */
  readonly terminalWithheld: ResolvedWarning | null;
  readonly prefill: TurnPrefill;
  /** The structured vehicles the route carries, beyond the ones the needs withhold. */
  readonly structured: readonly StructuredVehicle[];
  /** The attachment types beside pictures and video the route sends. */
  readonly attachable: readonly CarriedOnlyAttachmentType[];
  /** The route's model reads images. */
  readonly imageInput: boolean;
  readonly systemRows: TurnSystemRows;
}

// The constructor's key. It never leaves this module, so the constructor a route exposes (`route.constructor`) refuses
// every caller but {@link mintTurnRoute}.
const TURN_ROUTE_KEY = Symbol("turn-route");

/**
 * The route a turn with a given {@link TurnAsk} is sent on, and what it carries there. Only the turn-route door
 * constructs one: the package exports its type, never the class.
 *
 * @remarks The facts live in a private field behind getters, so a copy is not a `TurnRoute`: a spread keeps no getter
 * and no private member, and the type of `{ ...route, connection }` is refused wherever a `TurnRoute` is asked for.
 * The constructor takes a key only this module holds, so a call through `route.constructor` throws. A route the door
 * never chose cannot reach a request input that demands one.
 */
export class TurnRoute<
  T extends ChatTurnTask = "chat",
  E extends ToolListing = readonly ChatTool[],
  M extends ToolListing = readonly ChatTool[],
  F extends TurnAskFamily = TurnAskFamily,
> {
  /** The send family of the ask the route was asked with ({@link TurnAskFamily}): a type with no runtime value. */
  declare readonly [SEND_FAMILY]?: F;
  readonly #facts: TurnRouteFacts<T, E, M>;

  constructor(key: typeof TURN_ROUTE_KEY, facts: TurnRouteFacts<T, E, M>) {
    if (key !== TURN_ROUTE_KEY) {
      throw new TypeError("a TurnRoute is minted only by the turn-route door");
    }
    this.#facts = facts;
  }

  /** {@link TurnRouteFacts.connection} */
  get connection(): Resolved<T> {
    return this.#facts.connection;
  }
  /** {@link TurnRouteFacts.params} */
  get params(): SentIntent {
    return this.#facts.params;
  }
  /** {@link TurnRouteFacts.tools} */
  get tools(): E {
    return this.#facts.tools;
  }
  /** {@link TurnRouteFacts.terminal} */
  get terminal(): M {
    return this.#facts.terminal;
  }
  /** {@link TurnRouteFacts.carriesTools} */
  get carriesTools(): boolean {
    return this.#facts.carriesTools;
  }
  /** {@link TurnRouteFacts.coEmitsProse} */
  get coEmitsProse(): boolean {
    return this.#facts.coEmitsProse;
  }
  /** {@link TurnRouteFacts.toolsRide} */
  get toolsRide(): boolean {
    return this.#facts.toolsRide;
  }
  /** {@link TurnRouteFacts.forcedRound} */
  get forcedRound(): boolean {
    return this.#facts.forcedRound;
  }
  /** {@link TurnRouteFacts.choiceForced} */
  get choiceForced(): boolean {
    return this.#facts.choiceForced;
  }
  /** {@link TurnRouteFacts.terminalRides} */
  get terminalRides(): boolean {
    return this.#facts.terminalRides;
  }
  /** {@link TurnRouteFacts.toolsWithheld} */
  get toolsWithheld(): ResolvedWarning | null {
    return this.#facts.toolsWithheld;
  }
  /** {@link TurnRouteFacts.terminalWithheld} */
  get terminalWithheld(): ResolvedWarning | null {
    return this.#facts.terminalWithheld;
  }
  /** {@link TurnRouteFacts.prefill} */
  get prefill(): TurnPrefill {
    return this.#facts.prefill;
  }
  /** {@link TurnRouteFacts.structured} */
  get structured(): readonly StructuredVehicle[] {
    return this.#facts.structured;
  }
  /** {@link TurnRouteFacts.attachable} */
  get attachable(): readonly CarriedOnlyAttachmentType[] {
    return this.#facts.attachable;
  }
  /** {@link TurnRouteFacts.imageInput} */
  get imageInput(): boolean {
    return this.#facts.imageInput;
  }
  /** {@link TurnRouteFacts.systemRows} */
  get systemRows(): TurnSystemRows {
    return this.#facts.systemRows;
  }
}

/**
 * A state-only TOOL ROUND on a CHAT connection: one request whose model MUST answer with tool calls
 * (`toolChoice: required`), no prose expected. `toForcedToolRoundRequest` (`roles/chat-rounds.ts`) projects it. A
 * route with no wire `tools[]` cannot carry it, so the round is built on the turn route asked for it, whose
 * `forcedRound` the caller reads before it builds one.
 */
export interface ForcedToolRoundInput {
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** The route the round is sent on: the turn route asked with the round's own ask (`forcedRoundAsk`). The round sends
   *  the params and the tools that ask holds. The round runs under the chat posture: an effort left unset rides the
   *  model's default, so a caller that must not think states `effort: "none"`. */
  readonly route: TurnRoute<"chat", readonly ChatTool[], readonly ChatTool[], "forced-round">;
  readonly chatId: ChatId;
  readonly systemPrompt: string;
  readonly history: readonly ChatHistoryMessage[];
  readonly signal: AbortSignal;
}

/** The turn-route door's mint; the package door does not export it. */
export function mintTurnRoute<T extends ChatTurnTask, E extends ToolListing, M extends ToolListing, F extends TurnAskFamily>(
  facts: TurnRouteFacts<T, E, M>,
): TurnRoute<T, E, M, F> {
  return new TurnRoute(TURN_ROUTE_KEY, facts);
}
