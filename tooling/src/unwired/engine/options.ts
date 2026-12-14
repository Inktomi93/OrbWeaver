// The options of one graph session, parsed once by the `pnpm unwired` graph verbs (tooling/src/unwired/run.ts) and
// threaded whole through the build, the analysis and the report. An ablated run's buckets are not the tree's: every
// report names the ablations it ran under.
import { MS_PER_SECOND } from "@orb/kit/time";
import { UsageError } from "../../floor/cli/run-tool.ts";
import type { WalkScope } from "./files-scope.ts";

/** Where a graph session reports its progress. */
export type GraphLog = (line: string) => void;

/** The recognizers a run can switch off, to measure what each one decides. */
export const ABLATIONS = ["literal-keys", "escape", "zod-twins", "spelling"] as const;
export type Ablation = (typeof ABLATIONS)[number];

/** The orders the held asks can run in. A reversed run diffed against a forward one lists every answer that depends on
 *  the order its asks ran in. */
export const ASK_ORDERS = ["forward", "reversed"] as const;
export type AskOrder = (typeof ASK_ORDERS)[number];

/** What `--profile` collects, any of them in one run: phase wall times and counts, the compiler's and Node's CPU
 *  profiles, their sampled heap profiles, the collector's passes, and one Node heap snapshot near the heap limit. */
export const PROFILES = ["wall", "cpu", "heap", "gc", "snapshot"] as const;
export type ProfileKind = (typeof PROFILES)[number];

// `--profile` takes a comma-separated list of kinds, each one of the PROFILES tuple, in every verb that profiles.
const PROFILE_SEPARATOR = ",";

/** A `--profile` value read as the kinds it names, each once; null when the flag was not given.
 *  @throws {@link UsageError} When a kind is not one of {@link PROFILES}. */
export function profileKinds(value: string | null): readonly ProfileKind[] | null {
  if (value === null) {
    return null;
  }
  const kinds = new Set<ProfileKind>();
  for (const kind of value.split(PROFILE_SEPARATOR)) {
    const found = PROFILES.find((candidate) => candidate === kind);
    if (found === undefined) {
      throw new UsageError(`--profile=${kind}: expected one of ${PROFILES.join(", ")}`);
    }
    kinds.add(found);
  }
  return [...kinds];
}

/** The time between two heartbeats of a session's watch (./watch.ts) while a phase or a scan runs. */
export const HEARTBEAT_MS = 30_000;
const SECONDS = /^(?:\d+\.?\d*|\.\d+)$/u;

/** A `--heartbeat` value in seconds read as milliseconds; the default when the flag was not given.
 *  @throws {@link UsageError} When the value is no positive number of seconds. */
export function heartbeatMs(value: string | null): number {
  if (value === null) {
    return HEARTBEAT_MS;
  }
  const ms = SECONDS.test(value) ? Number(value) * MS_PER_SECOND : 0;
  if (ms <= 0) {
    throw new UsageError(`--heartbeat=${value}: expected a positive number of seconds`);
  }
  return ms;
}

/** The build sites a run can trace to its log. */
const TRACES = ["axis", "tv", "param-key", "verify-chain", "flow-walk"] as const;
export type TraceKind = (typeof TRACES)[number];

/** A trace and what it narrows to: `axis` names one prop, `param-key` a file prefix (null for every file). */
export type Trace =
  | { readonly kind: "axis"; readonly prop: string }
  | { readonly kind: "tv" }
  | { readonly kind: "param-key"; readonly file: string | null }
  | { readonly kind: "verify-chain" }
  | { readonly kind: "flow-walk" };

/** A `--why` target: a member by name (`Owner.member` or a bare name), or the declaration at a file's line. */
export type WhyTarget =
  | { readonly kind: "member"; readonly owner: string | null; readonly name: string }
  | { readonly kind: "site"; readonly file: string; readonly line: number };

interface GraphProfileOption {
  readonly kinds: readonly ProfileKind[];
  /** Where a CPU or heap profile is written. */
  readonly dir: string;
}

export interface GraphOptions {
  readonly profile: GraphProfileOption | null;
  readonly why: readonly WhyTarget[];
  /** Repository-relative prefixes the run reports: only the rows whose site falls under one of them. The build still
   *  walks the whole tree, so a row's verdict is the whole run's. */
  readonly files: WalkScope;
  readonly traces: readonly Trace[];
  readonly ablate: ReadonlySet<Ablation>;
  /** The order the held asks of the DOM pass run in. */
  readonly askOrder: AskOrder;
  /** Where the built graph is written for a later `from`. */
  readonly dump: string | null;
  /** A dump whose graph the run analyses instead of building one. */
  readonly from: string | null;
  /** Report the lost reads by where their key came from. */
  readonly explainLost: boolean;
  /** The time between two heartbeats while a phase or a scan runs. */
  readonly heartbeatMs: number;
}

/** Whether the run collects `kind`. */
export const profiling = (options: GraphOptions, kind: ProfileKind): boolean => options.profile?.kinds.includes(kind) === true;

/** A fresh build of the whole tree with nothing traced, profiled or ablated. */
export const FRESH_BUILD: GraphOptions = {
  profile: null,
  why: [],
  files: null,
  traces: [],
  ablate: new Set<Ablation>(),
  askOrder: "forward",
  dump: null,
  from: null,
  explainLost: false,
  heartbeatMs: HEARTBEAT_MS,
};

const SITE_TARGET = /^(.+):([1-9]\d*)$/u;
const MEMBER_TARGET = /^(?:([\w$]+)\.)?([\w$]+)$/u;

/** A `--why` value read as its target, or null when it names neither form. */
export function whyTarget(text: string): WhyTarget | null {
  const site = SITE_TARGET.exec(text);
  if (site?.[1] !== undefined && site[2] !== undefined) {
    return { kind: "site", file: site[1], line: Number(site[2]) };
  }
  const member = MEMBER_TARGET.exec(text);
  return member?.[2] === undefined ? null : { kind: "member", owner: member[1] ?? null, name: member[2] };
}

const TRACE_ARGUMENT = ":";

/** A `--trace` value read as its trace, or null when the kind is unknown or its argument is wrong. */
export function traceOf(text: string): Trace | null {
  const split = text.indexOf(TRACE_ARGUMENT);
  const kind = TRACES.find((candidate) => candidate === (split < 0 ? text : text.slice(0, split)));
  const argument = split < 0 ? null : text.slice(split + 1);
  switch (kind) {
    case undefined:
      return null;
    case "axis":
      return argument === null || argument === "" ? null : { kind, prop: argument };
    case "param-key":
      return { kind, file: argument === "" ? null : argument };
    case "tv":
    case "verify-chain":
    case "flow-walk":
      return argument === null ? { kind } : null;
  }
}

/** The trace of `kind` a run asked for, if any. */
export const tracing = <K extends TraceKind>(options: GraphOptions, kind: K): Extract<Trace, { readonly kind: K }> | undefined =>
  options.traces.find((trace): trace is Extract<Trace, { readonly kind: K }> => trace.kind === kind);
