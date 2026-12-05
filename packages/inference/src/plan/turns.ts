// The turns planner: how a turn's trailing assistant row rides, and where an authored chain of thought (`prefillReasoning`)
// may ride with it. Pure: it reads the folded capability, the route's features and the turn's shape, and returns the
// candidate spellings or every named reason the route carries none. Every chat api's difference is one entry in a
// mapped table; the backends stamp what the plan says. Which body keys the user's own body settles is read here too, because a
// stamp the user's body already decides is no candidate at all.

import type { ChatApi, GenerationCapability, ResolvedWarning } from "@orb/contracts/inference";
import { acceptsAssistantPrefill, isBeltOwnedBodyKey, WARNING_CODE } from "@orb/contracts/inference";
import { prefillSeedDrop } from "../contract/chat.ts";
import type { Candidate, Candidates, PlannedChatBody, Proposal, TurnOption, TurnTrait } from "../contract/compose.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationReadOf } from "../contract/resolved.ts";

const MESSAGES_KEY = "messages";
const CONTINUE_FINAL_MESSAGE_KEY = "continue_final_message";
const ADD_GENERATION_PROMPT_KEY = "add_generation_prompt";
const CHAT_TEMPLATE_KWARGS_KEY = "chat_template_kwargs";
const OPENROUTER_DIALECT = "openrouter";

/** The connection fields that decide which body keys the user's own body settles. */
export type BodyOwner = Pick<Resolved, "dialect" | "extras" | "transport">;

/** The top-level keys the user's own body settles: an admitted `extras` key, an `includeBody` key, or an `excludeBody`
 *  key. A computed field never lands over one of these. The openrouter transport merges no extras key, so there only
 *  the transport's own two lists settle a key. */
export function userOwnedBodyKeys(owner: BodyOwner): ReadonlySet<string> {
  const owned = new Set<string>([...Object.keys(owner.transport?.includeBody ?? {}), ...(owner.transport?.excludeBody ?? [])]);
  if (owner.dialect !== OPENROUTER_DIALECT) {
    for (const key of Object.keys(owner.extras ?? {})) {
      if (!isBeltOwnedBodyKey(key)) {
        owned.add(key);
      }
    }
  }
  return owned;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The user's own body decides one chat-template kwarg: it excludes `chat_template_kwargs`, sets it to something no
 *  kwarg can merge into, or its kwargs state `key`. The body's kwargs are the `includeBody` block where one is set,
 *  else the admitted `extras` one. */
export function userDecidesTemplateKwarg(owner: BodyOwner, key: string): boolean {
  if (owner.transport?.excludeBody?.includes(CHAT_TEMPLATE_KWARGS_KEY) === true) {
    return true;
  }
  if (!userOwnedBodyKeys(owner).has(CHAT_TEMPLATE_KWARGS_KEY)) {
    return false;
  }
  const include = owner.transport?.includeBody;
  const kwargs = include !== undefined && CHAT_TEMPLATE_KWARGS_KEY in include ? include[CHAT_TEMPLATE_KWARGS_KEY] : owner.extras?.[CHAT_TEMPLATE_KWARGS_KEY];
  return !isRecord(kwargs) || key in kwargs;
}

/** What the turns planner reads beyond the route. */
export interface TurnsAsk {
  /** The delivered array ends on an assistant row that is not a tool exchange. */
  readonly endsOnAssistant: boolean;
  readonly prefillReasoning: string | undefined;
}

interface TurnsArgs extends TurnsAsk {
  readonly connection: Resolved;
  readonly generation: GenerationCapability;
}

type TurnCandidate = Candidate<TurnOption, TurnTrait>;

const NO_STAMP: TurnOption = { stamp: { kind: "none" }, betaRoute: false };

/** The planned body of a call that is no chat turn: no stamp, no template switch. */
export const NO_CHAT_BODY: PlannedChatBody = {
  stamp: { kind: "none" },
  templateKwargs: {},
  budgetOff: undefined,
  nativeThink: undefined,
};

function only(trait: TurnTrait, warnings: readonly ResolvedWarning[]): Proposal<TurnOption, TurnTrait> {
  return { ok: true, candidates: [{ tag: "demanded", option: NO_STAMP, trait, warnings }] };
}

// The drop of a stated seed on a turn whose route carries none, in the route's own words.
function seedDrops(args: TurnsArgs, channel: string): readonly ResolvedWarning[] {
  return args.prefillReasoning === undefined ? [] : [prefillSeedDrop(channel, args.connection.model)];
}

/** A trailing assistant row on a route that cannot continue it. The continuation is the demanded candidate and the plain
 *  row its fallback, so the `continue-uncarried` row makes the loss a visible fallback the route selector can weigh
 *  against a route that does continue the row. */
function continueUncarried(warnings: readonly ResolvedWarning[]): Proposal<TurnOption, TurnTrait> {
  return {
    ok: true,
    candidates: [
      { tag: "demanded", option: NO_STAMP, trait: "continue-uncarried", warnings: [] },
      { tag: "fallback", option: NO_STAMP, trait: "plain-trailing-row", warnings },
    ],
  };
}

const CHAT_SEED_DROP: ResolvedWarning = {
  code: WARNING_CODE.prefillReasoningDropped,
  message:
    "prefill reasoning dropped: this turn stamps no continue row (the array must end on the assistant, the prefill must be allowed, and the messages must be ours)",
};

/** The `/chat/completions` arm. A trailing assistant row is stamped where the row's folded `features.prefill` names a
 *  stamp, the capability says the model continues a prefill, and the user's own body leaves the keys the stamp writes
 *  alone; the plain row is its fallback, which only a conflict row may choose. The `prefix-flag` stamp carries the
 *  seed and rides the row's beta route; every other candidate drops a stated seed. */
function chatCompletionsTurns(args: TurnsArgs): Proposal<TurnOption, TurnTrait> {
  const seedDrop = args.prefillReasoning === undefined ? [] : [CHAT_SEED_DROP];
  if (!args.endsOnAssistant) {
    return only("closed", seedDrop);
  }
  const plain: TurnCandidate & { readonly tag: "fallback" } = { tag: "fallback", option: NO_STAMP, trait: "plain-trailing-row", warnings: seedDrop };
  const mode = args.connection.features.prefill;
  const owned = userOwnedBodyKeys(args.connection);
  if (!acceptsAssistantPrefill(generationReadOf(args.connection))) {
    return continueUncarried(seedDrop);
  }
  if (owned.has(MESSAGES_KEY)) {
    // Their array is never stamped, but it may hold its own `prefix` row, so a `prefix-flag` turn still rides the
    // beta route, where both spellings answer.
    const option: TurnOption = { stamp: { kind: "none" }, betaRoute: mode === "prefix-flag" };
    return { ok: true, candidates: [{ tag: "demanded", option, trait: "plain-trailing-row", warnings: seedDrop }] };
  }
  if (mode === "continue-final-message" && !owned.has(CONTINUE_FINAL_MESSAGE_KEY) && !owned.has(ADD_GENERATION_PROMPT_KEY)) {
    return {
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "continue-final-message" }, betaRoute: false }, trait: "continue-final-message", warnings: seedDrop },
        plain,
      ],
    };
  }
  if (mode === "prefix-flag") {
    return {
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "prefix-flag", seed: args.prefillReasoning }, betaRoute: true }, trait: "prefix-flag", warnings: [] },
        plain,
      ],
    };
  }
  // The model takes a prefill and the row names no stamp to write: either the user's own body settles the stamp, or the
  // server continues a trailing row as it is (`prefill: "none"` is that, not "cannot continue"). The row rides plain and
  // nothing is lost; only a model that takes no prefill, above, loses the continuation.
  return only("plain-trailing-row", seedDrop);
}

/** A wire that continues a trailing assistant row natively, or refuses the turn where the model takes no prefill. */
function nativePrefillTurns(args: TurnsArgs, refusal: string, channel: string): Proposal<TurnOption, TurnTrait> {
  if (args.endsOnAssistant && !acceptsAssistantPrefill(generationReadOf(args.connection))) {
    return { ok: false, reasons: [refusal] };
  }
  return only(args.endsOnAssistant ? "native-prefill" : "closed", seedDrops(args, channel));
}

/** One turns planner per chat api. A mapped table, so a new api fails `tsc` here until it has one. The in-process
 *  `local-light` wire carries no chat api and has no trailing-row channel. */
const TURN_PLANNERS: { readonly [A in ChatApi]: (args: TurnsArgs) => Proposal<TurnOption, TurnTrait> } = {
  "chat-completions": chatCompletionsTurns,
  // This route models no forced continuation (a trailing assistant input item reads continue-LIKE but may restart —
  // `docs/law/deepseek-api-surface.md`), so an authored chain of thought has no row to ride.
  responses: (args) =>
    args.endsOnAssistant ? continueUncarried(seedDrops(args, "the /responses protocol")) : only("closed", seedDrops(args, "the /responses protocol")),
  // `claude-opus-5` and `claude-opus-4-6` reject a trailing assistant row with a 400 ("This model does not support
  // assistant message prefill") on both routes, thinking on or off; `claude-opus-4-5` accepts it.
  "anthropic-messages": (args) =>
    nativePrefillTurns(
      args,
      "the delivered history ends on an assistant row, and this model does not accept assistant message prefill",
      "the anthropic wire (its prefill has no thinking channel)",
    ),
  "google-generative-ai": (args) => nativePrefillTurns(args, "assistant prefill is unsupported", "the google wire"),
  "agent-sdk": (args) => ({ ok: true, candidates: agentSdkTurn(args.connection, args) }),
};

/** The agent-sdk turn, which never refuses: the SDK owns the prompt and delivers each row as its own frame, so a
 *  trailing assistant row rides as one and a stated seed has no channel. The wire composes no other axis with it. */
export function agentSdkTurn(connection: Pick<Resolved, "model">, ask: TurnsAsk): Candidates<TurnOption, TurnTrait> {
  const warnings = ask.prefillReasoning === undefined ? [] : [prefillSeedDrop("the agent-sdk wire (the SDK owns the prompt)", connection.model)];
  return [{ tag: "demanded", option: NO_STAMP, trait: ask.endsOnAssistant ? "plain-trailing-row" : "closed", warnings }];
}

/** The turn candidates of one turn on `api`, or every reason the route carries none. */
export function planTurns(api: ChatApi, connection: Resolved, generation: GenerationCapability, ask: TurnsAsk): Proposal<TurnOption, TurnTrait> {
  return TURN_PLANNERS[api]({ ...ask, connection, generation });
}
