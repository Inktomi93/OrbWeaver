// The ports census: every server-to-server op and port type still in @orb/contracts, and the file of the server ports
// tier it moves to (5183).
// - A candidate is an exported contracts type no package but the server reads: read by the server, by a contracts
//   function that leaves contracts, or by another candidate. A type another package reads is wire, and stays; one only
//   staying contracts declarations read is contracts' own. Every candidate yields exactly one row.
// - The compose edge decides the file. A use edge's type is the provider's own op, `ports/<provider>.ts`; an implement
//   or event edge's type is a port its consumer needs, `ports/<consumer>.needs.ts`. An edge the tier table refuses as
//   upward or same-rank is inverted the same way: the consumer's need, which its provider implements at any rank.
// - A type no edge carries travels with the contracts types that read it when they all go to one file: an op's params
//   and result go with the op.
// - Edges that offer one op from two providers put it with the lower-ranked provider, so both reach it downward. When
//   any edge is a need, the type is the need of the lowest-ranked needing consumer, a tie broken by domain name: the
//   provider fills it, and every other consumer imports it downward. A consumer that uses it and ranks at or below that
//   holder would import a need upward, so the type is held, `refused-edge`, naming the needs file and those users.
// - A type two domains read with no edge belongs to the domain its contracts area is named for (5179). Readers all
//   above that owner use it, `ports/<owner>.ts`; a reader below it can only implement it, so it is the owner's need,
//   `ports/<owner>.needs.ts`, which a higher reader also imports downward. An owner that does not read it but ranks
//   below every reader still owns it, `ports/<owner>.ts`. A type no reader owns goes to its lowest reader's
//   `ports/<reader>.ts`, the one file every reader imports downward. A tie the rules cannot break is {@link PORT_RULINGS}'.
// - Two providers tied at the lowest rank, two readers tied with no ruling, or an unplaced domain need a ruling. A type
//   carried by an edge that waits on a split or an unplaced domain waits with it. A type a staying contracts declaration reads stays
//   with it; one a leaving contracts function reads waits for that function to move. A type no two domains share is
//   no port: it belongs to its one reader.
// - A ports file imports only a strictly lower-ranked ports file, use or needs (D367), and a use file is read only by its
//   own domain and strictly higher ones. A type other planned types read settles in the one lowest file, its own or a
//   reader's, that every other reader file imports downward and every reading domain may use; with no such file it is
//   held, `needs-ruling`, unless its own file fails only its reading domains. Then a use file a domain of its own rank
//   reads becomes that caller's need, `ports/<caller>.needs.ts`, which the provider fills (D367); a reader below the
//   file holds it, `low-reader`. Settling runs until no type moves.
// - A ports file serves only the domain tier: a type infra, foundation or primitives reads stays, `read-below-ports`.
import type { DomainRank } from "../../../floor/shared-facts/domain-tiers.ts";
import { domainRankOf, ranksBelow } from "../../../floor/shared-facts/domain-tiers.ts";
import { placementOf, tierRank } from "../../../floor/shared-facts/placement.ts";
import type { ComposeEdge } from "./compose-edges.ts";
import type { ContractsType } from "./functions.ts";

const PORTS_ROOT = "packages/server/src/ports/";
const DOMAIN_ROOT = "packages/server/src/domain/";
const SERVER_PACKAGE = "server";
const USE_SUFFIX = ".ts";
const NEEDS_SUFFIX = ".needs.ts";
const MIN_DOMAINS = 2;

/**
 * The ports files owner rulings gave rows the rules leave tied, each with its reason (coordinator rulings, 5183). Only
 * a type two domains read with no edge and no owner is looked up here.
 */
export const PORT_RULINGS: ReadonlyMap<string, string> = new Map([
  // connection and embeddings tie at entities/1; a target move is an embeddings concept
  ["packages/contracts/src/inference/embed-space-facts.ts:SpaceMove", "packages/server/src/ports/embeddings.ts"],
  // discovery and refinery tie at features/0; structured output options are refinery's
  ["packages/contracts/src/role-clients/index.ts:StructuredOptions", "packages/server/src/ports/refinery.ts"],
  // embeddings and search tie at entities/1 below its feature readers; role clients are built for embeddings first
  ["packages/contracts/src/role-clients/index.ts:RoleClientsFor", "packages/server/src/ports/embeddings.ts"],
]);
const CONTRACT_FOLDER = "contract";
const DOOR_FILE = "index.ts";
const CONTRACTS_ROOT = "packages/contracts/src/";

/** The kinds of step that keep a port type from a planned file, each the prefix of its {@link PortBlocker} value. */
export const PORT_BLOCKERS = ["needs-ruling", "refused-edge", "kept-by", "one-reader", "read-below-ports", "low-reader", "reader-moves-first"] as const;
/** What keeps a port type from a planned file; `reader-moves-first` names the leaving contracts function. */
export type PortBlocker = Exclude<(typeof PORT_BLOCKERS)[number], "reader-moves-first"> | `reader-moves-first:${string}`;

/** The kind of a {@link PortBlocker} value, without the reader it names. */
export const portBlockerOf = (blocker: PortBlocker): (typeof PORT_BLOCKERS)[number] => {
  const kind = PORT_BLOCKERS.find((each) => blocker === each || blocker.startsWith(`${each}:`));
  if (kind === undefined) {
    throw new Error(`${blocker} names no port blocker kind`);
  }
  return kind;
};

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

// The file an edge puts its op's type in, or null for an edge that waits on a split or an unplaced domain. A refused use
// inverts into the consumer's need.
function edgeFile({ verdict, provider, consumer }: ComposeEdge): string | null {
  switch (verdict) {
    case "use":
      return portFile(provider, USE_SUFFIX);
    case "implement":
    case "event":
    case "refused-upward":
    case "refused-same-rank":
      return portFile(consumer, NEEDS_SUFFIX);
    case "refused-upward-need":
    case "refused-until-split":
    case "unplaced":
      return null;
  }
}

const serverOnly = ({ packages }: ContractsType): boolean => packages.every((name) => name === SERVER_PACKAGE);
const planned = (to: string): Placement => ({ to, options: [], blockedBy: null });
const blocked = (blockedBy: PortBlocker, options: readonly string[]): Placement => ({ to: null, options, blockedBy });

const domainRank = (domain: string): DomainRank | null => domainRankOf(`${DOMAIN_ROOT}${domain}/index.ts`);

// The one lowest-ranked of the domains, or null when one is unplaced or two tie at the bottom.
function lowestOf(domains: readonly string[]): string | null {
  const ranked = domains.flatMap((domain) => {
    const rank = domainRank(domain);
    return rank === null ? [] : [{ domain, rank }];
  });
  if (ranked.length < domains.length) {
    return null;
  }
  const lowest = ranked.filter(({ rank }) => ranked.every((other) => !ranksBelow(other.rank, rank)));
  const [only] = lowest;
  return lowest.length === 1 && only !== undefined ? only.domain : null;
}

// An edge-carried type's file: the one its edges agree on, or the lowest provider's when every edge is a use.
function carriedPlacement(carried: readonly ComposeEdge[]): Placement {
  const files = carried.map(edgeFile);
  if (files.includes(null)) {
    return blocked("refused-edge", []);
  }
  const distinct = [...new Set(files.flatMap((file) => file ?? []))].toSorted();
  const [one] = distinct;
  if (distinct.length === 1 && one !== undefined) {
    return planned(one);
  }
  if (distinct.every((file) => !file.endsWith(NEEDS_SUFFIX))) {
    const lowest = lowestOf([...new Set(carried.map(({ provider }) => provider))]);
    return lowest === null ? blocked("needs-ruling", distinct) : planned(portFile(lowest, USE_SUFFIX));
  }
  const needing = carried.filter((edge) => edgeFile(edge)?.endsWith(NEEDS_SUFFIX) === true).map(({ consumer }) => consumer);
  const holder = lowestByName(needing);
  if (holder === null) {
    return blocked("needs-ruling", distinct);
  }
  // a using consumer imports the holder's needs file, which it may only when the holder ranks strictly below it: a
  // needing consumer of a refused use ranks at or below the provider, but one that implements or listens may rank above
  // the user
  const holderRank = domainRank(holder);
  const upward = carried.filter(({ verdict, consumer }) => {
    const user = domainRank(consumer);
    return verdict === "use" && (holderRank === null || user === null || !ranksBelow(holderRank, user));
  });
  return upward.length > 0
    ? blocked("refused-edge", [portFile(holder, NEEDS_SUFFIX), ...upward.map(({ consumer }) => consumer)].toSorted())
    : planned(portFile(holder, NEEDS_SUFFIX));
}

// The lowest-ranked of the domains, a tie broken by domain name; null when one is unplaced.
function lowestByName(domains: readonly string[]): string | null {
  const ranked = [...new Set(domains)].map((domain) => ({ domain, rank: domainRank(domain) }));
  if (ranked.some(({ rank }) => rank === null)) {
    return null;
  }
  const lowest = ranked.filter(({ rank }) => ranked.every((other) => other.rank === null || rank === null || !ranksBelow(other.rank, rank)));
  return lowest.map(({ domain }) => domain).toSorted()[0] ?? null;
}

// A type two domains read with no edge: its owner's use or needs file, or its lowest reader's.
function readPlacement({ row, owner, domains }: ContractsType): Placement {
  const ownerRank = owner === null ? null : domainRank(owner);
  const readerRanks = domains.flatMap((domain) => domainRank(domain) ?? []);
  if (
    owner !== null &&
    ownerRank !== null &&
    !domains.includes(owner) &&
    readerRanks.length === domains.length &&
    readerRanks.every((rank) => ranksBelow(ownerRank, rank))
  ) {
    return planned(portFile(owner, USE_SUFFIX));
  }
  if (owner === null || ownerRank === null || !domains.includes(owner)) {
    const lowest = lowestOf(domains);
    const ruled = PORT_RULINGS.get(row);
    if (lowest === null) {
      return ruled === undefined ? blocked("needs-ruling", domains) : planned(ruled);
    }
    return planned(portFile(lowest, USE_SUFFIX));
  }
  const others = domains.filter((domain) => domain !== owner).flatMap((domain) => domainRank(domain) ?? []);
  if (others.length < domains.length - 1) {
    return blocked("needs-ruling", domains);
  }
  return planned(portFile(owner, others.every((rank) => ranksBelow(ownerRank, rank)) ? USE_SUFFIX : NEEDS_SUFFIX));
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

// What holds a type whose contracts readers do not all move with it: a leaving function that must move first, or a
// staying declaration that keeps it; null when every reader is a planned port type.
function heldBy(type: ContractsType, placed: ReadonlyMap<string, Placement>, leaving: ReadonlySet<string>): Placement | null {
  const moving = type.readers.find((reader) => leaving.has(reader));
  if (moving !== undefined) {
    return blocked(`reader-moves-first:${moving}`, []);
  }
  const staying = [...type.fixed, ...type.readers.filter((reader) => typeof placed.get(reader)?.to !== "string")];
  return staying.length > 0 ? blocked("kept-by", staying) : null;
}

// A planned type a contracts reader holds stays, which can hold what it reads in turn.
function keep(types: readonly ContractsType[], placed: Map<string, Placement>, leaving: ReadonlySet<string>): void {
  let kept = true;
  while (kept) {
    kept = false;
    for (const type of types) {
      const held = typeof placed.get(type.row)?.to === "string" ? heldBy(type, placed, leaving) : null;
      if (held !== null) {
        placed.set(type.row, held);
        kept = true;
      }
    }
  }
}

// No package and no contracts declaration reads it: a reader of candidates that only follows them.
const unread = (type: ContractsType): boolean => type.packages.length === 0 && type.readers.length === 0 && type.fixed.length === 0;

// The candidates: server-only types the server reads, or a leaving contracts function or another candidate reads, and
// the unread types that read a candidate.
function candidatesOf(types: readonly ContractsType[], leaving: ReadonlySet<string>): readonly ContractsType[] {
  const rows = new Set(
    types.filter((type) => serverOnly(type) && (type.packages.length > 0 || type.readers.some((reader) => leaving.has(reader)))).map(({ row }) => row),
  );
  let grew = true;
  while (grew) {
    grew = false;
    for (const type of types) {
      if (!rows.has(type.row) && serverOnly(type) && type.readers.some((reader) => rows.has(reader))) {
        rows.add(type.row);
        grew = true;
      }
    }
  }
  for (const type of types) {
    for (const reader of type.readers) {
      if (rows.has(type.row) && !rows.has(reader) && types.some((other) => other.row === reader && unread(other))) {
        rows.add(reader);
      }
    }
  }
  return types.filter(({ row }) => rows.has(row));
}

// An unread type goes where every candidate it reads is planned, when that is one file; else it waits for a ruling, and
// `keep` holds what it reads.
function follow(types: readonly ContractsType[], placed: Map<string, Placement>): boolean {
  let changed = false;
  for (const type of types.filter(unread)) {
    const files = new Set(types.filter((other) => other.readers.includes(type.row)).map((other) => placed.get(other.row)?.to ?? null));
    const [one] = files;
    const next = files.size === 1 && typeof one === "string" ? planned(one) : blocked("needs-ruling", [...files].flatMap((file) => file ?? []).toSorted());
    if (!samePlacement(next, placed.get(type.row))) {
      placed.set(type.row, next);
      changed = true;
    }
  }
  return changed;
}

// The unplaced candidates, each loop of them that reads each other planned as one: every member takes the placement its
// loop's readers decide together, since none of them keeps another in contracts. A loop is a strongly connected set of
// the reads: a one-way chain is no loop, so its head stays with its own readers. A loop a staying declaration holds is
// planned too, and `keep` then holds every member back, since each reads, through the loop, the one held.
function planLoops(types: readonly ContractsType[], placed: Map<string, Placement>): void {
  const free = new Map(types.filter(({ row }) => !placed.has(row)).map((type) => [type.row, type] as const));
  for (const loop of readLoops(free)) {
    if (loop.length > 1) {
      planLoop(loop, placed);
    }
  }
}

// The strongly connected sets of `free` under "is read by" (Tarjan), each in the order its members were met.
function readLoops(free: ReadonlyMap<string, ContractsType>): readonly ContractsType[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: ContractsType[] = [];
  const loops: ContractsType[][] = [];
  const visit = (type: ContractsType): void => {
    index.set(type.row, index.size);
    low.set(type.row, index.get(type.row) ?? 0);
    stack.push(type);
    for (const next of type.readers.flatMap((row) => free.get(row) ?? [])) {
      if (!index.has(next.row)) {
        visit(next);
        low.set(type.row, Math.min(low.get(type.row) ?? 0, low.get(next.row) ?? 0));
      } else if (stack.includes(next)) {
        low.set(type.row, Math.min(low.get(type.row) ?? 0, index.get(next.row) ?? 0));
      }
    }
    if (low.get(type.row) === index.get(type.row)) {
      const at = stack.indexOf(type);
      loops.push(stack.splice(at));
    }
  };
  for (const type of free.values()) {
    if (!index.has(type.row)) {
      visit(type);
    }
  }
  return loops;
}

// One loop's placement: from the union of its members' reading domains, under the owner every member shares.
function planLoop(loop: readonly ContractsType[], placed: Map<string, Placement>): void {
  const domains = [...new Set(loop.flatMap((member) => member.domains))].toSorted();
  const owners = new Set(loop.map((member) => member.owner));
  const [owner = null] = owners.size === 1 ? owners : [];
  for (const type of loop) {
    const together = { ...type, owner, domains };
    placed.set(type.row, domains.length >= MIN_DOMAINS ? readPlacement(together) : ownHome(together));
  }
}

// A candidate nothing above placed: what holds it, or its one reader's own home, or a ruling.
function lastPlacement(type: ContractsType, placed: ReadonlyMap<string, Placement>, leaving: ReadonlySet<string>): Placement {
  return heldBy(type, placed, leaving) ?? ownHome(type);
}

// The home of a type at most one domain reads: that domain's own contract file, or its areas'.
function ownHome(type: ContractsType): Placement {
  const [domain] = type.domains;
  if (type.domains.length === 1 && domain !== undefined) {
    // a door file's row takes its contracts area's name, as the function census names it
    const base = type.file.slice(type.file.lastIndexOf("/") + 1);
    const area = type.file.slice(CONTRACTS_ROOT.length).split("/")[0] ?? domain;
    return blocked("one-reader", [`${DOMAIN_ROOT}${domain}/${CONTRACT_FOLDER}/${base === DOOR_FILE ? `${area}.ts` : base}`]);
  }
  return type.domains.length === 0 ? blocked("one-reader", type.areas) : blocked("needs-ruling", type.domains);
}

const domainOfPort = (file: string): string => file.slice(PORTS_ROOT.length).replace(NEEDS_SUFFIX, "").replace(USE_SUFFIX, "");
const rankOf = (file: string): DomainRank | null => domainRank(domainOfPort(file));

// DOMAIN_TIERS order: the lower tier and band first, an unplaced domain last. Each move's rank is read once, before the
// sort compares it.
function byRank(moves: readonly { readonly row: string; readonly to: string }[]): readonly { readonly row: string; readonly to: string }[] {
  const ranked = moves.map((move) => ({ move, rank: rankOf(move.to) }));
  return ranked
    .toSorted(({ move: a, rank: left }, { move: b, rank: right }) => {
      if (left === null || right === null) {
        return Number(left === null) - Number(right === null) || a.row.localeCompare(b.row);
      }
      return left.tierIndex - right.tierIndex || left.band - right.band || a.to.localeCompare(b.to) || a.row.localeCompare(b.row);
    })
    .map(({ move }) => move);
}

const SERVER_SOURCE = "packages/server/src/";
const PORTS_TIER_RANK = tierRank({ pkg: SERVER_PACKAGE, tier: "ports", domain: null });

// The server areas a type is read from that rank below the ports tier: infra, foundation and primitives.
const belowPorts = (areas: readonly string[]): readonly string[] =>
  areas.filter((area) => {
    const placement = placementOf(`${SERVER_SOURCE}${area}/${DOOR_FILE}`);
    return placement !== null && tierRank(placement) < PORTS_TIER_RANK;
  });

// Whether ports file `upper` may import ports file `lower`: its domain ranks strictly above.
function importsDown(upper: string, lower: string): boolean {
  const [above, below] = [rankOf(upper), rankOf(lower)];
  return above !== null && below !== null && ranksBelow(below, above);
}

// The one file of `files` every other one imports downward, or null when two tie at the bottom or one is unplaced.
function lowestFile(files: readonly string[]): string | null {
  const [lowest, ...rest] = files.filter((file) => files.every((other) => other === file || !importsDown(file, other)));
  return lowest !== undefined && rest.length === 0 && files.every((file) => file === lowest || importsDown(file, lowest)) ? lowest : null;
}

// The reading domains a use file may not serve: any but its own at or below its rank.
function lowReaders(type: ContractsType, file: string): readonly string[] {
  if (file.endsWith(NEEDS_SUFFIX)) {
    return [];
  }
  const owner = domainOfPort(file);
  const rank = domainRank(owner);
  return type.domains.filter((domain) => {
    const reader = domainRank(domain);
    return domain !== owner && (rank === null || reader === null || !ranksBelow(rank, reader));
  });
}

// The caller whose need a use file's same-rank readers make of its type (D367: a call into a domain of the same rank
// becomes the caller's need, which the other domain fills), the first by name; null when a reader ranks below the file.
function sameRankCaller(readers: readonly string[], file: string): string | null {
  const rank = rankOf(file);
  const same = readers.every((domain) => {
    const reader = domainRank(domain);
    return rank !== null && reader !== null && !ranksBelow(reader, rank);
  });
  return same ? (readers.toSorted()[0] ?? null) : null;
}

// One type's settled placement under the import rules, or null when it already holds.
function settled(type: ContractsType, at: Placement, placed: ReadonlyMap<string, Placement>): Placement | null {
  const below = belowPorts(type.areas);
  if (below.length > 0) {
    return blocked("read-below-ports", below);
  }
  const readerFiles = [...new Set(type.readers.flatMap((row) => placed.get(row)?.to ?? []))];
  const reachedBy = (file: string): boolean => readerFiles.every((reader) => reader === file || importsDown(reader, file));
  const candidates = [...new Set([...(at.to === null ? [] : [at.to]), ...readerFiles])].toSorted();
  const lawful = candidates.filter((file) => reachedBy(file) && lowReaders(type, file).length === 0);
  if (at.to !== null && lawful.includes(at.to)) {
    return null;
  }
  const target = lawful.length === 0 ? null : lowestFile(lawful);
  if (target !== null) {
    return planned(target);
  }
  if (at.to !== null && reachedBy(at.to)) {
    const low = lowReaders(type, at.to);
    const caller = sameRankCaller(low, at.to);
    const needs = caller === null ? null : portFile(caller, NEEDS_SUFFIX);
    return needs !== null && reachedBy(needs) ? planned(needs) : blocked("low-reader", low);
  }
  return blocked("needs-ruling", candidates);
}

// Settle every planned type, and every type a tie left for a ruling that planned types read, until none moves.
function settle(types: readonly ContractsType[], placed: Map<string, Placement>): boolean {
  let changed = false;
  for (let moved = true, pass = 0; moved; pass += 1) {
    // every pass moves some type, and a type that kept moving past this many passes moves in a loop: a defect
    if (pass > types.length * types.length) {
      throw new Error("the ports census found no settled placement");
    }
    moved = false;
    for (const type of types) {
      const at = placed.get(type.row);
      const open =
        at !== undefined &&
        (typeof at.to === "string" || (at.blockedBy === "needs-ruling" && type.readers.some((row) => typeof placed.get(row)?.to === "string")));
      const next = open ? settled(type, at, placed) : null;
      if (next !== null && !samePlacement(next, at)) {
        placed.set(type.row, next);
        moved = true;
        changed = true;
      }
    }
  }
  return changed;
}

const samePlacement = (a: Placement, b: Placement | undefined): boolean =>
  b !== undefined && a.to === b.to && a.blockedBy === b.blockedBy && a.options.join() === b.options.join();

/** Place every server-to-server contracts type in the ports tier, from the compose edges that carry it. `leaving` holds
 *  the contracts functions the function census moves out. */
export function portsPass(allTypes: readonly ContractsType[], edges: readonly ComposeEdge[], leaving: ReadonlySet<string>): PortsCensus {
  const byRow = Map.groupBy(
    edges.filter(({ typeRow }) => typeRow !== null),
    ({ typeRow }) => typeRow ?? "",
  );
  const types = candidatesOf(allTypes, leaving);
  const placed = new Map<string, Placement>();
  for (const type of types) {
    const carried = byRow.get(type.row) ?? [];
    if (carried.length > 0) {
      placed.set(type.row, carriedPlacement(carried));
    }
  }
  travel(types, placed);
  for (const type of types) {
    if (!placed.has(type.row) && type.domains.length >= MIN_DOMAINS) {
      placed.set(type.row, readPlacement(type));
    }
  }
  travel(types, placed);
  planLoops(types, placed);
  // an unread type follows what it reads before `keep` reads it as a staying reader
  for (let moved = true; moved; ) {
    moved = follow(types, placed);
    keep(types, placed, leaving);
    moved = settle(types, placed) || moved;
  }
  // One row per candidate by construction: a type the rules above leave unplaced takes its last placement, never no row.
  const rows = types.map(
    (type): PortRow => ({
      row: type.row,
      file: type.file,
      line: type.line,
      name: type.name,
      domains: type.domains,
      areas: type.areas,
      edges: (byRow.get(type.row) ?? []).map(({ slot, provider, verdict }) => `${slot} <- ${provider} ${verdict}`).toSorted(),
      ...placed.getOrInsertComputed(type.row, () => lastPlacement(type, placed, leaving)),
    }),
  );
  return { rows, plan: { moves: byRank(rows.flatMap(({ row, to }) => (to === null ? [] : [{ row, to }]))) } };
}
