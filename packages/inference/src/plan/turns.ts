// The turns planner: how a turn's trailing assistant row rides, and where an authored chain of thought (`prefillReasoning`)
// may ride with it. Pure: it reads the folded capability, the route's features and the turn's shape, and returns the
// candidate spellings or every named reason the route carries none. Each prefill mode a route states is one entry in a
// mapped table; the backends stamp what the plan says. Which body keys the user's own body settles is read here too, because a
// stamp the user's body already decides is no candidate at all. The planner also owns the provider-owned items a turn sends
// back (`planItemReplay`): what the route's replay features take rides, and every drop is a named warning.

import type { PrefillMode, ResolvedRouteFeatures, RouteOrigin, TurnTrait } from "@orb/contracts/inference";
import {
  describeRoute,
  describeRouteOrigin,
  isBeltOwnedBodyKey,
  reasoningItemOriginOf,
  routeOriginOf,
  sameReasoningItemOrigin,
  sameRouteOrigin,
  WARNING_CODE,
} from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { acceptsAssistantPrefill } from "#capability";
import type { ScrubbedWarning } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { ReplayCensus } from "../contract/chat.ts";
import { NO_STAMP_SEED_DROP, prefillSeedDrop } from "../contract/chat.ts";
import type { Candidate, Candidates, ItemReplayPlan, PlannedChatBody, Proposal, TurnOption } from "../contract/compose.ts";
import { REPLAY_DROP_FIELD } from "../contract/compose.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationReadOf } from "../contract/resolved.ts";
import { CHAT_BODY_KEY } from "../contract/wire-vocabulary.ts";

/** The connection fields that decide which body keys the user's own body settles. */
export interface BodyOwner extends Pick<Resolved, "extras" | "transport"> {
  readonly features: Pick<ResolvedRouteFeatures, "mergesExtras">;
}

/** The top-level keys the user's own body settles: an admitted `extras` key, an `includeBody` key, or an `excludeBody`
 *  key. A computed field never lands over one of these. A route whose transport merges no extras key
 *  (`features.mergesExtras: false`) lets only the transport's own two lists settle a key. */
export function userOwnedBodyKeys(owner: BodyOwner): ReadonlySet<string> {
  const owned = new Set<string>([...Object.keys(owner.transport?.includeBody ?? {}), ...(owner.transport?.excludeBody ?? [])]);
  if (owner.features.mergesExtras) {
    for (const key of Object.keys(owner.extras ?? {})) {
      if (!isBeltOwnedBodyKey(key)) {
        owned.add(key);
      }
    }
  }
  return owned;
}

/** The user's own body decides one chat-template kwarg: it excludes `chat_template_kwargs`, sets it to something no
 *  kwarg can merge into, or its kwargs state `key`. The body's kwargs are the `includeBody` block where one is set,
 *  else the admitted `extras` one. */
export function userDecidesTemplateKwarg(owner: BodyOwner, key: string): boolean {
  if (owner.transport?.excludeBody?.includes(CHAT_BODY_KEY.chatTemplateKwargs) === true) {
    return true;
  }
  if (!userOwnedBodyKeys(owner).has(CHAT_BODY_KEY.chatTemplateKwargs)) {
    return false;
  }
  const include = owner.transport?.includeBody;
  const kwargs =
    include !== undefined && CHAT_BODY_KEY.chatTemplateKwargs in include
      ? include[CHAT_BODY_KEY.chatTemplateKwargs]
      : owner.extras?.[CHAT_BODY_KEY.chatTemplateKwargs];
  return !isPlainObject(kwargs) || key in kwargs;
}

/** What the turns planner reads beyond the route. */
export interface TurnsAsk {
  /** The delivered array ends on an assistant row that is not a tool exchange. */
  readonly endsOnAssistant: boolean;
  readonly prefillReasoning: string | undefined;
}

interface TurnsArgs extends TurnsAsk {
  readonly connection: Resolved;
}

type TurnCandidate = Candidate<TurnOption, TurnTrait>;

const NO_STAMP: TurnOption = { stamp: { kind: "none" } };

/** The planned body of a call that is no chat turn: no stamp, no template switch. */
export const NO_CHAT_BODY: PlannedChatBody = {
  stamp: { kind: "none" },
  templateKwargs: {},
  budgetOff: undefined,
  nativeThink: undefined,
};

function only(trait: TurnTrait, warnings: readonly ScrubbedWarning[]): Proposal<TurnOption, TurnTrait> {
  return { ok: true, candidates: [{ tag: "demanded", option: NO_STAMP, trait, warnings }] };
}

// The drop of a stated seed on a turn whose route carries none, in the route's own words.
function seedDrops(args: TurnsArgs, channel: string): readonly ScrubbedWarning[] {
  return args.prefillReasoning === undefined ? [] : [prefillSeedDrop(channel, args.connection.model)];
}

// A trailing assistant row on a route that cannot continue it. The continuation is the demanded candidate and the plain
// row its fallback, so the `continue-uncarried` row makes the loss a visible fallback the route selector can weigh
// against a route that does continue the row.
function continueUncarried(warnings: readonly ScrubbedWarning[]): Proposal<TurnOption, TurnTrait> {
  return {
    ok: true,
    candidates: [
      { tag: "demanded", option: NO_STAMP, trait: "continue-uncarried", warnings: [] },
      { tag: "fallback", option: NO_STAMP, trait: "plain-trailing-row", warnings },
    ],
  };
}

// What a stamp reads once the shared guards let a trailing row through: the keys the user's own body settles, the
// stated seed's drop, and the plain row that is every stamp's fallback.
interface StampArgs extends TurnsArgs {
  readonly owned: ReadonlySet<string>;
  readonly seedDrop: readonly ScrubbedWarning[];
  readonly plain: TurnCandidate & { readonly tag: "fallback" };
}

// A route that sends the row in the body it builds. A trailing assistant row is stamped where the folded
// `features.prefill` names a stamp, the capability says the model continues a prefill, and the user's own body leaves
// the keys the stamp writes alone; the plain row is its fallback, which only a conflict row may choose. The guards run
// here for every mode, then the mode's own `stamp` decides.
function stampedTurns(stamp: (args: StampArgs) => Proposal<TurnOption, TurnTrait>): (args: TurnsArgs) => Proposal<TurnOption, TurnTrait> {
  return (args) => {
    const seedDrop = args.prefillReasoning === undefined ? [] : [NO_STAMP_SEED_DROP];
    if (!args.endsOnAssistant) {
      return only("closed", seedDrop);
    }
    if (!acceptsAssistantPrefill(generationReadOf(args.connection))) {
      return continueUncarried(seedDrop);
    }
    const owned = userOwnedBodyKeys(args.connection);
    if (owned.has(CHAT_BODY_KEY.messages)) {
      // Their array is never stamped, but it may hold its own `prefix` row, so a `prefix-flag` turn still rides the
      // beta route, where both spellings answer.
      return only("plain-trailing-row", seedDrop);
    }
    return stamp({ ...args, owned, seedDrop, plain: { tag: "fallback", option: NO_STAMP, trait: "plain-trailing-row", warnings: seedDrop } });
  };
}

// The model takes a prefill and the row names no stamp to write: either the user's own body settles the stamp, or the
// server continues a trailing row as it is (`prefill: "none"` is that, not "cannot continue"). The server continues the
// row it is sent; the plain row is its fallback, which the `prefill-stamp-with-tools` row chooses where the route
// refuses a prefill beside tools, so the lost continuation is a visible fallback there.
function unstamped({ seedDrop, plain }: StampArgs): Proposal<TurnOption, TurnTrait> {
  return { ok: true, candidates: [{ tag: "demanded", option: NO_STAMP, trait: "server-continued-row", warnings: seedDrop }, plain] };
}

const UNSTAMPED_TURNS = stampedTurns(unstamped);

// The stamp is two body keys the user's own body may settle; then the row rides plain.
function continueFinalMessageStamp(args: StampArgs): Proposal<TurnOption, TurnTrait> {
  if (args.owned.has(CHAT_BODY_KEY.continueFinalMessage) || args.owned.has(CHAT_BODY_KEY.addGenerationPrompt)) {
    return unstamped(args);
  }
  return {
    ok: true,
    candidates: [
      { tag: "demanded", option: { stamp: { kind: "continue-final-message" } }, trait: "continue-final-message", warnings: args.seedDrop },
      args.plain,
    ],
  };
}

// The `prefix-flag` stamp carries the seed and rides the row's beta route; every other candidate drops a stated seed.
function prefixFlagStamp({ prefillReasoning, plain }: StampArgs): Proposal<TurnOption, TurnTrait> {
  return {
    ok: true,
    candidates: [{ tag: "demanded", option: { stamp: { kind: "prefix-flag", seed: prefillReasoning } }, trait: "prefix-flag", warnings: [] }, plain],
  };
}

/** A model that takes no prefill answers a trailing assistant row with a 400, so a route that continues the row natively
 *  refuses the turn first. */
export const NATIVE_PREFILL_REFUSED = "the delivered history ends on an assistant row, and this model does not accept assistant message prefill";

// A route whose protocol continues a trailing assistant row itself, or refuses the turn where the model takes no
// prefill. Its prefill has no thinking channel, so a stated seed is dropped.
function nativePrefillTurns(args: TurnsArgs): Proposal<TurnOption, TurnTrait> {
  if (args.endsOnAssistant && !acceptsAssistantPrefill(generationReadOf(args.connection))) {
    return { ok: false, reasons: [NATIVE_PREFILL_REFUSED] };
  }
  return only(args.endsOnAssistant ? "native-prefill" : "closed", seedDrops(args, "this route's native prefill (it has no thinking channel)"));
}

// A route whose protocol models no continuation (a trailing `/responses` input item reads continue-like but may
// restart, `docs/law/deepseek-api-surface.md`): the row rides plain, visibly, and a seed has no row to ride.
function uncarriedTurns(args: TurnsArgs): Proposal<TurnOption, TurnTrait> {
  const drops = seedDrops(args, "this route (it continues no trailing row)");
  return args.endsOnAssistant ? continueUncarried(drops) : only("closed", drops);
}

// One turns planner per prefill mode the route states. A mapped table over the feature's vocabulary, so a new mode
// fails `tsc` here until it has one.
const TURN_PLANNERS: { readonly [M in PrefillMode]: (args: TurnsArgs) => Proposal<TurnOption, TurnTrait> } = {
  "continue-final-message": stampedTurns(continueFinalMessageStamp),
  "prefix-flag": stampedTurns(prefixFlagStamp),
  deliver: UNSTAMPED_TURNS,
  none: UNSTAMPED_TURNS,
  native: nativePrefillTurns,
  uncarried: uncarriedTurns,
  "sdk-frames": (args) => ({ ok: true, candidates: agentSdkTurn(args.connection, args) }),
};

/** The turn of a route whose SDK owns the prompt, which never refuses: each row rides as its own frame, so a trailing
 *  assistant row rides as one and a stated seed has no channel. No other axis composes with it. */
export function agentSdkTurn(connection: Pick<Resolved, "model">, ask: TurnsAsk): Candidates<TurnOption, TurnTrait> {
  const warnings = ask.prefillReasoning === undefined ? [] : [prefillSeedDrop("this route (the SDK owns the prompt)", connection.model)];
  return [{ tag: "demanded", option: NO_STAMP, trait: ask.endsOnAssistant ? "plain-trailing-row" : "closed", warnings }];
}

/** The `request_field_dropped` witness of a provider-owned history item that was not sent, with the reason. */
export function replayDrop(route: Resolved["route"], field: string, detail: string): ScrubbedWarning {
  return {
    code: WARNING_CODE.requestFieldDropped,
    field: quotedText(field, NO_PROVIDER_SECRETS),
    route,
    message: quotedText(`${describeRoute(route)}: ${field} was not sent: ${detail}`, NO_PROVIDER_SECRETS),
  };
}

// Why each dropped item of one kind stayed home, one clause per reason with its count: the route takes none back, the
// item came from another route or another connection to this one, or it was stored with no origin. Empty when every
// item rides; `same` is the kind's own origin match.
function dropReasons<O extends RouteOrigin>(
  items: readonly (O | undefined)[],
  takes: O | null,
  same: (a: O, b: O) => boolean,
  feature: string,
): readonly string[] {
  if (takes === null) {
    return items.length === 0 ? [] : [`${items.length} from an earlier step, and this route takes none back (${feature} "none")`];
  }
  const counts = new Map<string, number>();
  for (const origin of items) {
    if (origin === undefined) {
      counts.set("stored with no origin", (counts.get("stored with no origin") ?? 0) + 1);
    } else if (!sameRouteOrigin(origin, takes)) {
      const from = `from ${describeRouteOrigin(origin)}, which only that route takes back`;
      counts.set(from, (counts.get(from) ?? 0) + 1);
    } else if (!same(origin, takes)) {
      const from = "from another connection to this route, whose key the vendor ties it to";
      counts.set(from, (counts.get(from) ?? 0) + 1);
    }
  }
  return [...counts].map(([reason, count]) => `${count} ${reason}`);
}

function dropWarnings(route: Resolved["route"], field: string, noun: string, reasons: readonly string[]): readonly ScrubbedWarning[] {
  return reasons.length === 0 ? [] : [replayDrop(route, field, `${noun}: ${reasons.join("; ")}`)];
}

/** The provider-owned items a turn sends back and asks for, from the route's `reasoningItemReplay` and
 *  `providerItemReplay`. A route takes back only items of its own origin ({@link sameRouteOrigin}): another vendor's
 *  converter rebuilds a foreign item into a request that vendor refuses. Encrypted reasoning also goes back only on its
 *  own connection ({@link sameReasoningItemOrigin}), because the vendor ties it to the key that produced it. Every item that stays home is named in one
 *  `request_field_dropped` warning per kind, with the route and a count per reason; an encrypted item's prose still rides
 *  where the route's converter carries reasoning text. The vendor is asked to encrypt this turn's items only on a route
 *  that takes them back and a turn that reasons. */
export function planItemReplay(
  connection: Pick<Resolved, "route" | "features" | "connectionId">,
  census: ReplayCensus,
  reasoningOn: boolean,
): { readonly plan: ItemReplayPlan; readonly warnings: readonly ScrubbedWarning[] } {
  const { route } = connection;
  const encrypted = connection.features.reasoningItemReplay === "encrypted-content" ? reasoningItemOriginOf(route, connection.connectionId) : null;
  const verbatim = connection.features.providerItemReplay === "verbatim" ? routeOriginOf(route) : null;
  const warnings = [
    ...dropWarnings(
      route,
      REPLAY_DROP_FIELD.encryptedReasoning,
      "encrypted reasoning items",
      dropReasons(census.encryptedReasoning, encrypted, sameReasoningItemOrigin, "reasoningItemReplay"),
    ),
    ...dropWarnings(
      route,
      REPLAY_DROP_FIELD.providerExecuted,
      "calls and results of tools a provider ran",
      dropReasons(census.providerExecuted, verbatim, sameRouteOrigin, "providerItemReplay"),
    ),
  ];
  return { plan: { requestEncryptedReasoning: encrypted !== null && reasoningOn, encryptedReasoning: encrypted, providerItems: verbatim }, warnings };
}

/** The turn candidates of one turn on this route, or every reason the route carries none. */
export function planTurns(connection: Resolved, ask: TurnsAsk): Proposal<TurnOption, TurnTrait> {
  return TURN_PLANNERS[connection.features.prefill]({ ...ask, connection });
}
