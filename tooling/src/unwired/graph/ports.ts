// The ports census: every server-to-server op and port type still in @orb/contracts, and the file of the server ports
// tier it moves to (5183).
// - A row is an exported contracts type only the server reads: in two or more domains, or as the type of an op compose
//   hands between two (./compose-edges.ts). A type another package reads is wire, and stays.
// - The compose edge decides the file. A use edge's type is the provider's own op, `ports/<provider>.ts`; an implement
//   or event edge's type is a port its consumer needs, `ports/<consumer>.needs.ts`.
// - A type no edge carries travels with the contracts types that read it when they all go to one file: an op's params
//   and result go with the op.
// - A type whose edges name two files, or that two domains read with no edge and no moving reader, needs a ruling. A
//   type carried by an edge the tier table refuses waits on that edge. A type a staying contracts declaration reads
//   stays with it.
import type { DomainRank } from "../../floor/shared-facts/domain-tiers.ts";
import { domainRankOf } from "../../floor/shared-facts/domain-tiers.ts";
import type { ComposeEdge } from "./compose-edges.ts";
import type { ContractsType } from "./functions.ts";

const PORTS_ROOT = "packages/server/src/ports/";
const DOMAIN_ROOT = "packages/server/src/domain/";
const SERVER_PACKAGE = "server";
const USE_SUFFIX = ".ts";
const NEEDS_SUFFIX = ".needs.ts";
const MIN_DOMAINS = 2;

/** What keeps a port type from a planned file. */
export const PORT_BLOCKERS = ["needs-ruling", "refused-edge", "kept-by"] as const;
export type PortBlocker = (typeof PORT_BLOCKERS)[number];

/** One server-to-server type in contracts and its ports-tier file. */
export interface PortRow {
  /** The mover's row key, `<file>:<name>`. */
  readonly row: string;
  readonly file: string;
  readonly line: number;
  readonly name: string;
  readonly domains: readonly string[];
  readonly areas: readonly string[];
  /** The compose slots whose op has this type, `<consumer>:<slot> <- <provider> <verdict>`. */
  readonly edges: readonly string[];
  /** The ports-tier file the plan moves it to, or null when it is blocked. */
  readonly to: string | null;
  /** The files or domains a ruling picks from, or the staying readers that keep it; empty otherwise. */
  readonly options: readonly string[];
  readonly blockedBy: PortBlocker | null;
}

export interface PortsCensus {
  readonly rows: readonly PortRow[];
  /** The planned rows in DOMAIN_TIERS order of their file's domain, for `move-declarations`. */
  readonly plan: { readonly moves: readonly { readonly row: string; readonly to: string }[] };
}

interface Placement {
  readonly to: string | null;
  readonly options: readonly string[];
  readonly blockedBy: PortBlocker | null;
}

const portFile = (domain: string, suffix: string): string => `${PORTS_ROOT}${domain}${suffix}`;

// The file an edge puts its op's type in, or null for an edge the tier table refuses or cannot place.
function edgeFile({ verdict, provider, consumer }: ComposeEdge): string | null {
  switch (verdict) {
    case "use":
      return portFile(provider, USE_SUFFIX);
    case "implement":
    case "event":
      return portFile(consumer, NEEDS_SUFFIX);
    case "refused-event":
    case "refused-upward":
    case "refused-same-rank":
    case "refused-until-split":
    case "unplaced":
      return null;
  }
}

const serverOnly = ({ packages }: ContractsType): boolean => packages.every((name) => name === SERVER_PACKAGE);
const planned = (to: string): Placement => ({ to, options: [], blockedBy: null });
const blocked = (blockedBy: PortBlocker, options: readonly string[]): Placement => ({ to: null, options, blockedBy });

// An edge-carried type's file: the one its edges agree on.
function carriedPlacement(carried: readonly ComposeEdge[]): Placement {
  const files = carried.map(edgeFile);
  if (files.includes(null)) {
    return blocked("refused-edge", []);
  }
  const distinct = [...new Set(files.flatMap((file) => file ?? []))].toSorted();
  const [one] = distinct;
  return distinct.length === 1 && one !== undefined ? planned(one) : blocked("needs-ruling", distinct);
}

// The types no edge carries that travel with their readers: every reader is a type planned into one file.
function travel(types: readonly ContractsType[], placed: Map<string, Placement>): void {
  let moved = true;
  while (moved) {
    moved = false;
    for (const type of types) {
      if (placed.has(type.row) || !serverOnly(type) || type.fixed.length > 0 || type.readers.length === 0) {
        continue;
      }
      const files = new Set(type.readers.map((reader) => placed.get(reader)?.to));
      const [one] = files;
      if (files.size === 1 && typeof one === "string") {
        placed.set(type.row, planned(one));
        moved = true;
      }
    }
  }
}

// A planned type a staying contracts declaration reads stays with it, which can keep what it reads in turn.
function keep(types: readonly ContractsType[], placed: Map<string, Placement>): void {
  let kept = true;
  while (kept) {
    kept = false;
    for (const type of types) {
      const moves = (row: string): boolean => typeof placed.get(row)?.to === "string";
      const staying = [...type.fixed, ...type.readers.filter((reader) => !moves(reader))];
      if (moves(type.row) && staying.length > 0) {
        placed.set(type.row, blocked("kept-by", staying));
        kept = true;
      }
    }
  }
}

const domainOfPort = (file: string): string => file.slice(PORTS_ROOT.length).replace(NEEDS_SUFFIX, "").replace(USE_SUFFIX, "");
const rankOf = (file: string): DomainRank | null => domainRankOf(`${DOMAIN_ROOT}${domainOfPort(file)}/index.ts`);

// DOMAIN_TIERS order: the lower tier and band first, an unplaced domain last.
function byRank(a: { readonly row: string; readonly to: string }, b: { readonly row: string; readonly to: string }): number {
  const [left, right] = [rankOf(a.to), rankOf(b.to)];
  if (left === null || right === null) {
    return Number(left === null) - Number(right === null) || a.row.localeCompare(b.row);
  }
  return left.tierIndex - right.tierIndex || left.band - right.band || a.to.localeCompare(b.to) || a.row.localeCompare(b.row);
}

/** Place every server-to-server contracts type in the ports tier, from the compose edges that carry it. */
export function portsPass(types: readonly ContractsType[], edges: readonly ComposeEdge[]): PortsCensus {
  const byRow = Map.groupBy(
    edges.filter(({ typeRow }) => typeRow !== null),
    ({ typeRow }) => typeRow ?? "",
  );
  const placed = new Map<string, Placement>();
  for (const type of types) {
    const carried = byRow.get(type.row) ?? [];
    if (serverOnly(type) && carried.length > 0) {
      placed.set(type.row, carriedPlacement(carried));
    }
  }
  travel(types, placed);
  for (const type of types) {
    if (!placed.has(type.row) && serverOnly(type) && type.domains.length >= MIN_DOMAINS) {
      placed.set(type.row, blocked("needs-ruling", type.domains));
    }
  }
  keep(types, placed);
  const rows = types.flatMap((type): PortRow[] => {
    const placement = placed.get(type.row);
    return placement === undefined
      ? []
      : [
          {
            row: type.row,
            file: type.file,
            line: type.line,
            name: type.name,
            domains: type.domains,
            areas: type.areas,
            edges: (byRow.get(type.row) ?? []).map(({ slot, provider, verdict }) => `${slot} <- ${provider} ${verdict}`).toSorted(),
            ...placement,
          },
        ];
  });
  return { rows, plan: { moves: rows.flatMap(({ row, to }) => (to === null ? [] : [{ row, to }])).toSorted(byRank) } };
}
