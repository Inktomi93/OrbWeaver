// What every wire does with a thing it received that no table names.
// A vendor adding a delta key, a frame type, an output item type or a content part must never break a route, so the
// turn goes on and carries an `unmodelled_wire_field` warning naming the thing and the route, and the log says so once
// per route and name. The turn is refused only when the unread thing may have been the answer: it ended with nothing
// the user can be given after something unread arrived. A finish that already says why there is nothing (the output cap
// or a filter) is that explanation, so such a turn is warned and reports its finish; a witness never replaces a
// classified finish.
//
// The names come from vendor bytes, so every structure here is bounded: one turn names at most
// `MAX_WITNESSES_PER_TURN` things, a name is cut at `MAX_WITNESS_NAME_LENGTH`, and a backend remembers at most
// `MAX_LOGGED_WITNESSES` logged ids. A wire reads a stream through `witnessBook`, then folds the turn through
// `foldWitnesses`; no wire spells its own warning or its own backstop.

import type { NormalizedFinishReason, RouteKey } from "@orb/contracts/inference";
import { describeRoute, WARNING_CODE } from "@orb/contracts/inference";
import { PROVIDER_UNMODELLED_EVENT, scrubbedText } from "#backends/http";
import type { ProviderScrubSet, ScrubbedText, ScrubbedWarning } from "#contract";
import { finishReasonOfV4, ownText, ProviderError } from "#contract";
import type { ProviderLogger, WitnessLog } from "#src/contract/http.ts";
import type { StreamDrain } from "./turn-report.ts";

/** A real vendor change adds one or two names; a turn that names more than this is a route whose names vary per
 *  chunk, and the warnings persist on the turn record, so the list stops here. */
export const MAX_WITNESSES_PER_TURN = 16;
/** A real unmodelled name is an identifier; a longer one is vendor noise, and the name is a key of the set below. */
export const MAX_WITNESS_NAME_LENGTH = 120;
/** A process meets a few dozen distinct unmodelled names across every route it serves. A set past this is a vendor
 *  that varies its names, so the oldest id is forgotten (and logs once more if it returns) rather than the set growing
 *  for the life of the server. */
export const MAX_LOGGED_WITNESSES = 256;

const WITNESS_KINDS = [
  "delta key",
  "output item type",
  "frame type",
  "content part",
  "event type",
  "content block type",
  "delta type",
  "annotation type",
  "image item",
  "reasoning detail",
  "provider metadata field",
] as const;
export type WitnessKind = (typeof WITNESS_KINDS)[number];

// Something a stream carried that no table names.
interface Witnessed {
  readonly kind: WitnessKind;
  readonly name: string;
}

// What a turn's stream carried that no table names: the first {@link MAX_WITNESSES_PER_TURN} things, once each, in
// arrival order, and whether more arrived than were named.
interface WitnessReport {
  readonly things: readonly Witnessed[];
  readonly truncated: boolean;
}

/** The unmodelled things one attempt saw. */
export interface WitnessBook {
  readonly add: (kind: WitnessKind, name: string) => void;
  readonly report: () => WitnessReport;
}

export function witnessBook(): WitnessBook {
  const seen = new Map<string, Witnessed>();
  let truncated = false;
  return {
    add: (kind, name): void => {
      const cut = name.slice(0, MAX_WITNESS_NAME_LENGTH);
      const key = `${kind}\u0000${cut}`;
      if (seen.has(key)) {
        return;
      }
      if (seen.size >= MAX_WITNESSES_PER_TURN) {
        truncated = true;
        return;
      }
      seen.set(key, { kind, name: cut });
    },
    report: (): WitnessReport => ({ things: [...seen.values()], truncated }),
  };
}

/** A backend's record of what it has logged, bounded at {@link MAX_LOGGED_WITNESSES} with the oldest forgotten first. */
export function createWitnessLog(): WitnessLog {
  const logged = new Set<string>();
  return {
    firstSighting: (id): boolean => {
      if (logged.has(id)) {
        return false;
      }
      if (logged.size >= MAX_LOGGED_WITNESSES) {
        for (const oldest of logged) {
          logged.delete(oldest);
          break;
        }
      }
      logged.add(id);
      return true;
    },
  };
}

// The finishes that already say why a turn has nothing to give: the vendor's own word that the output cap or a filter
// ended it.
const EXPLAINING_FINISHES: ReadonlySet<NormalizedFinishReason> = new Set<NormalizedFinishReason>(["length", "filter"]);

/** Whether a drained turn ends in something the user can be told: content to give, or a finish that explains why there is
 *  none. A witness finding never replaces a classified finish, so the unread thing is warned and the turn reports the
 *  finish. */
export function hasOutcome(drain: StreamDrain): boolean {
  return drain.reply !== "" || drain.toolCalls.length > 0 || drain.images.length > 0 || EXPLAINING_FINISHES.has(finishReasonOfV4(drain.finish));
}

interface FoldWitnessesArgs {
  readonly report: WitnessReport;
  // The turn gave the user something: content, a refusal (a refusal is an answer, so it never trips the backstop), or a
  // finish that explains why there is none (`hasOutcome`).
  readonly answered: boolean;
  readonly label: ScrubbedText;
  readonly route: RouteKey;
  /** What the server-chosen names this fold reports are scrubbed of. */
  readonly secrets: ProviderScrubSet;
  readonly warnings: ScrubbedWarning[];
  readonly log: ProviderLogger;
  readonly logged: WitnessLog;
}

/** Each witnessed thing as its `unmodelled_wire_field` warning; the last one says when more arrived than were named. */
export function unmodelledWarnings(report: WitnessReport, route: RouteKey, secrets: ProviderScrubSet): ScrubbedWarning[] {
  const named = scrubbedText(describeRoute(route), secrets);
  const last = report.things.length - 1;
  return report.things.map((thing, index) => {
    const name = scrubbedText(thing.name, secrets);
    const message = ownText`the ${named} route sent the ${thing.kind} "${name}", which the SDK does not read; the turn went on`;
    return {
      code: WARNING_CODE.unmodelledWireField,
      key: name,
      route,
      message: report.truncated && index === last ? ownText`${message}; more unmodelled things arrived than the ${MAX_WITNESSES_PER_TURN} named` : message,
    };
  });
}

/** Each witnessed thing becomes a warning (and a log line once per route and name). A turn that was neither answered nor
 *  explained by its finish, after something unread arrived, is refused, naming the first thing and the route, because
 *  that thing may have been the answer. */
export function foldWitnesses(args: FoldWitnessesArgs): void {
  const { report, route } = args;
  // A declared route's path is the user's text, so the route's name is scrubbed like the server's names beside it.
  const named = scrubbedText(describeRoute(route), args.secrets);
  args.warnings.push(...unmodelledWarnings(report, route, args.secrets));
  for (const thing of report.things) {
    if (args.logged.firstSighting(`${named}|${thing.kind}|${thing.name}`)) {
      args.log.emit("warn", PROVIDER_UNMODELLED_EVENT, { route: named, kind: thing.kind, name: scrubbedText(thing.name, args.secrets) });
    }
  }
  const [first] = report.things;
  if (first !== undefined && !args.answered) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${args.label}: the stream ended with no content after the ${first.kind} "${scrubbedText(first.name, args.secrets)}" arrived on the ${named} route, and the SDK does not read it`,
    });
  }
}

/** A stream cut after content was lost unread. The SDK read the stream without the frames the screen withheld, so it
 *  reports a plain truncation, which is retried; but when a withheld frame may have carried the answer, a redial meets
 *  the same frame and the turn is refused instead, naming every such thing, and is never retried. Any other error, and a
 *  truncation after only a frame that carried nothing, passes through as it was and keeps its retry. */
export function refuseWitnessedCut(
  error: unknown,
  lost: WitnessBook,
  args: { readonly label: ScrubbedText; readonly route: RouteKey; readonly secrets: ProviderScrubSet },
): unknown {
  const { things } = lost.report();
  if (!(error instanceof ProviderError) || error.kind !== "truncated" || things.length === 0) {
    return error;
  }
  const named = scrubbedText(things.map((thing) => `the ${thing.kind} "${thing.name}"`).join(", "), args.secrets);
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`${args.label}: the stream ended without its terminal after ${named} arrived on the ${scrubbedText(describeRoute(args.route), args.secrets)} route, and the SDK does not read it`,
    cause: error,
  });
}
