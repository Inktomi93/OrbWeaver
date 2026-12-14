// The back-edge census: inside each ruled folder scope, the import edges between its units (each direct child, file or
// folder) that point up its order, what each carries, and the plan that moves the carried declarations down.
// - An edge is an import or re-export statement from one unit's file naming another unit's module; it carries each name
//   the statement brings in, resolved by the checker to the file that declares it.
// - A scope with a ruled order judges every edge by it: up, level (`same-rank`) or `unranked` is reported. A scope
//   with none takes, in each strongly connected set of units, the order that carries the fewest names up: exact over
//   the set's subsets up to {@link EXACT_LIMIT} units, greedy above it, and a greedy set is counted so no reader takes
//   it for the least.
// - An up edge's declaration moves into the importing unit: the unit's file, or a file of its own base name in the
//   unit's folder. Importers in two units take the lower one; a tie needs a ruling (`shared-down`). A name declared
//   at or below the importer is reached through a higher barrel: import it from its own file instead (`reimport`). A
//   whole-module import carries no declaration to move (`whole-module`).
import type { Identifier, Node, SourceFile } from "@typescript/native/ast";
import {
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isNamedExports,
  isNamedImports,
  isNamespaceImport,
  isStringLiteral,
} from "@typescript/native/ast";
import type { APIRequestGenerator } from "@typescript/native/sync";
import { domainRankOf } from "../../../floor/shared-facts/domain-tiers.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { symbolsAtOf } from "../../engine/resolve.ts";
import { isProduction } from "../../engine/worlds.ts";
import { AREA_DOMAINS } from "./functions.ts";

/** A unit's place in its scope's order, compared element by element; null for a unit the order does not rank. */
type Rank = readonly number[] | null;

interface ScopeRule {
  readonly scope: string;
  /** The work items whose done line the scope answers. */
  readonly items: readonly string[];
  /** The scope's ruled order, or null for the order that carries the fewest names up. */
  readonly rank: ((unit: string) => Rank) | null;
}

const SERVER_DOMAIN_ROOT = "packages/server/src/domain/";
// 5164: boot builds compose, compose builds http, and app wires them, so each imports only what it builds.
const ENTRY_ORDER = ["http", "compose", "boot", "app.ts"];
// 5170: the fixed base of the contracts cake; every other area named for a server domain takes that domain's rank above it.
const CONTRACTS_BASE = ["identity", "inference", "preset", "chat"];
const BASE_TIER = 0;
const DOMAIN_TIER = 1;

function contractsRank(area: string): Rank {
  const base = CONTRACTS_BASE.indexOf(area);
  if (base !== -1) {
    return [BASE_TIER, base];
  }
  const rank = domainRankOf(`${SERVER_DOMAIN_ROOT}${AREA_DOMAINS[area] ?? area}/index.ts`);
  return rank === null ? null : [DOMAIN_TIER, rank.tierIndex, rank.band];
}

const entryRank = (unit: string): Rank => (ENTRY_ORDER.includes(unit) ? [ENTRY_ORDER.indexOf(unit)] : null);

/** The scopes the plan's back-edge items rule. */
export const BACK_EDGE_SCOPES: readonly ScopeRule[] = [
  { scope: "packages/client/src/data/", items: ["5162"], rank: null },
  { scope: "packages/contracts/src/inference/", items: ["5163"], rank: null },
  { scope: "packages/server/src/entry/", items: ["5164"], rank: entryRank },
  { scope: "packages/contracts/src/", items: ["5169", "5170"], rank: contractsRank },
];

/** How an edge sits against its scope's order. */
export const EDGE_SLOPES = ["up", "same-rank", "unranked"] as const;
export type EdgeSlope = (typeof EDGE_SLOPES)[number];

/** One name a statement brings in, and the file that declares it. */
export interface Carried {
  readonly name: string;
  readonly declaredIn: string;
}

/** The import edges from one unit to another that its order refuses. */
export interface UnitEdge {
  readonly from: string;
  readonly to: string;
  readonly slope: EdgeSlope;
  readonly importers: readonly string[];
  readonly carried: readonly Carried[];
}

/** What keeps a carried declaration from a planned file. */
export const BACK_EDGE_BLOCKERS = ["shared-down", "reimport", "whole-module"] as const;
export type BackEdgeBlocker = (typeof BACK_EDGE_BLOCKERS)[number];

export interface BackEdgeRow {
  /** The mover's row key, `<file>:<name>`. */
  readonly row: string;
  readonly to: string | null;
  readonly blockedBy: BackEdgeBlocker | null;
  /** The units a `shared-down` row picks between, or the importers a `reimport` or `whole-module` row names. */
  readonly options: readonly string[];
}

export interface ScopeCensus {
  readonly scope: string;
  readonly items: readonly string[];
  /** Each strongly connected set of units, two or more, in the order the census judged it by. */
  readonly sets: readonly (readonly string[])[];
  /** The sets above {@link EXACT_LIMIT} units, ordered greedily rather than exactly. */
  readonly greedySets: number;
  readonly edges: readonly UnitEdge[];
  readonly rows: readonly BackEdgeRow[];
  /** The mover's plan; `greedyOrder` says a set above {@link EXACT_LIMIT} units ordered it, so its moves may not be the
   *  fewest. */
  readonly plan: { readonly greedyOrder: boolean; readonly moves: readonly { readonly row: string; readonly to: string }[] };
}

const WHOLE_MODULE = "*";
const DOOR_FILE = "index.ts";

const unitOf = (scope: string, file: string): string | null => (file.startsWith(scope) ? (file.slice(scope.length).split("/")[0] ?? null) : null);

// The name nodes a statement brings in from its module, and whether it takes the whole module.
function namesOf(statement: Node): { readonly names: readonly Identifier[]; readonly whole: boolean } | null {
  if (isImportDeclaration(statement)) {
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    const named = bindings !== undefined && isNamedImports(bindings) ? bindings.elements.map(({ name }) => name) : [];
    return { names: [...(clause?.name === undefined ? [] : [clause.name]), ...named], whole: bindings !== undefined && isNamespaceImport(bindings) };
  }
  if (isExportDeclaration(statement) && statement.moduleSpecifier !== undefined) {
    const clause = statement.exportClause;
    return clause !== undefined && isNamedExports(clause)
      ? { names: clause.elements.flatMap(({ name }) => (isIdentifier(name) ? [name] : [])), whole: false }
      : { names: [], whole: true };
  }
  return null;
}

interface Statement {
  readonly file: string;
  readonly specifier: Node;
  readonly names: readonly Identifier[];
  readonly whole: boolean;
}

// A statement with the file its module names and what it carries.
type Resolved = Statement & { readonly target: string | null; readonly carried: readonly Carried[] };

// Every import and re-export statement of the production files under the widest scope, with its names resolved.
function* statementsIn(world: NativeWorld, sources: readonly SourceFile[]): APIRequestGenerator<readonly Resolved[]> {
  const statements = sources.flatMap((source) =>
    source.statements.flatMap((statement): Statement[] => {
      const named = namesOf(statement);
      const specifier = isImportDeclaration(statement) || isExportDeclaration(statement) ? statement.moduleSpecifier : undefined;
      return named === null || specifier === undefined || !isStringLiteral(specifier) ? [] : [{ file: world.siteOf(source).file, specifier, ...named }];
    }),
  );
  const modules = yield* symbolsAtOf(
    world,
    statements.map(({ specifier }) => specifier),
  );
  const symbols = yield* symbolsAtOf(
    world,
    statements.flatMap(({ names }) => names),
  );
  let offset = 0;
  return statements.map((statement, index) => {
    const [module] = modules[index]?.declarations ?? [];
    const target = module === undefined ? null : world.fileOf(module);
    const carried = symbols.slice(offset, offset + statement.names.length).flatMap((symbol): Carried[] => {
      const [handle] = symbol?.declarations ?? [];
      const declaredIn = handle === undefined ? null : world.fileOf(handle);
      return symbol === undefined || declaredIn === null ? [] : [{ name: symbol.name, declaredIn }];
    });
    offset += statement.names.length;
    return { ...statement, target, carried: statement.whole && target !== null ? [{ name: WHOLE_MODULE, declaredIn: target }] : carried };
  });
}

// The units each unit reaches through one or more edges.
function reachOf(unit: string, next: ReadonlyMap<string, ReadonlySet<string>>): ReadonlySet<string> {
  const reached = new Set<string>();
  const pending = [...(next.get(unit) ?? [])];
  for (let to = pending.pop(); to !== undefined; to = pending.pop()) {
    if (!reached.has(to)) {
      reached.add(to);
      pending.push(...(next.get(to) ?? []));
    }
  }
  return reached;
}

// The strongly connected sets of two or more units: units that reach each other. A scope holds a few dozen units, so
// reachability from each is cheap.
function stronglyConnected(units: readonly string[], next: ReadonlyMap<string, ReadonlySet<string>>): readonly (readonly string[])[] {
  const reach = new Map(units.map((unit) => [unit, reachOf(unit, next)]));
  const sets = units.map((unit) => units.filter((other) => other === unit || (reach.get(unit)?.has(other) === true && reach.get(other)?.has(unit) === true)));
  return [...new Map(sets.filter((set) => set.length > 1).map((set) => [set.join(), set])).values()];
}

/** The most units a set is ordered exactly; the subset table doubles with each unit. */
export const EXACT_LIMIT = 18;

// Whether the subset `mask`, one binary digit per unit, holds the unit whose digit is `bit`.
const holds = (mask: number, bit: number): boolean => Math.floor(mask / bit) % 2 === 1;

// What each unit carries up into each other when it sits below it, by position: `[other * size + place]`.
function weightTable(set: readonly string[], weight: (from: string, to: string) => number): Float64Array {
  const table = new Float64Array(set.length * set.length);
  for (const [other, from] of set.entries()) {
    for (const [place, to] of set.entries()) {
      table[other * set.length + place] = weight(from, to);
    }
  }
  return table;
}

// What the units of `below` carry up into each unit, each held unit's carry added in turn.
function carriedInto(below: number, bits: readonly number[], weights: Float64Array, into: Float64Array): void {
  into.fill(0);
  for (const [other, bit] of bits.entries()) {
    if (holds(below, bit)) {
      for (let place = 0; place < bits.length; place += 1) {
        into[place] = (into[place] ?? 0) + (weights[other * bits.length + place] ?? 0);
      }
    }
  }
}

// The order of a set, lowest first, that carries the fewest names up, by the least cost of each subset placed lowest.
// The weights are read once into a table, and each subset's carry into every unit is summed once over the units it
// holds, so each of the 2^n subsets costs n steps per held unit rather than a keyed lookup per pair.
function leastCarry(set: readonly string[], weight: (from: string, to: string) => number): readonly string[] {
  const full = 2 ** set.length - 1;
  const bits = set.map((_, place) => 2 ** place);
  const weights = weightTable(set, weight);
  const cost = new Float64Array(full + 1).fill(Number.POSITIVE_INFINITY);
  const top = new Int8Array(full + 1).fill(-1);
  const into = new Float64Array(set.length);
  cost[0] = 0;
  for (let below = 0; below < full; below += 1) {
    carriedInto(below, bits, weights, into);
    for (const [place, bit] of bits.entries()) {
      const total = (cost[below] ?? 0) + (into[place] ?? 0);
      if (!holds(below, bit) && total < (cost[below + bit] ?? 0)) {
        cost[below + bit] = total;
        top[below + bit] = place;
      }
    }
  }
  const order: string[] = [];
  for (let placed = full; placed > 0; placed -= bits[top[placed] ?? 0] ?? 1) {
    order.unshift(set[top[placed] ?? 0] ?? "");
  }
  return order;
}

// A set too large to order exactly: each step places lowest the unit that carries the fewest names up to the rest.
function greedyCarry(set: readonly string[], weight: (from: string, to: string) => number): readonly string[] {
  const rest = [...set];
  const order: string[] = [];
  while (rest.length > 0) {
    const carries = rest.map((unit) => rest.reduce((sum, other) => sum + weight(unit, other), 0));
    const at = carries.indexOf(Math.min(...carries));
    order.push(...rest.splice(at, 1));
  }
  return order;
}

function compareRanks(a: readonly number[], b: readonly number[]): number {
  for (const [at, value] of a.entries()) {
    const other = b[at] ?? 0;
    if (value !== other) {
      return value - other;
    }
  }
  return a.length - b.length;
}

function slopeOf(from: Rank, to: Rank): EdgeSlope | null {
  if (from === null || to === null) {
    return "unranked";
  }
  const compared = compareRanks(from, to);
  if (compared === 0) {
    return "same-rank";
  }
  return compared < 0 ? "up" : null;
}

// The file a declaration lands in inside a unit: the unit itself when it is a file, else a file of the declaration's
// own base name in the unit's folder, a door file taking its unit's name.
function landing(scope: string, unit: string, declaredIn: string): string {
  if (unit.includes(".")) {
    return `${scope}${unit}`;
  }
  const base = declaredIn.slice(declaredIn.lastIndexOf("/") + 1);
  return `${scope}${unit}/${base === DOOR_FILE ? `${unitOf(scope, declaredIn) ?? unit}.ts` : base}`;
}

// What one carried name of an up edge asks: a blocked row, or null when its declaration moves down to the importer.
function blockedRow(scope: string, edge: UnitEdge, { name, declaredIn }: Carried, rankOf: (unit: string) => Rank): BackEdgeRow | null {
  const row = `${declaredIn}:${name}`;
  if (name === WHOLE_MODULE) {
    return { row, to: null, blockedBy: "whole-module", options: edge.importers };
  }
  const declaredUnit = unitOf(scope, declaredIn);
  const declaredRank = declaredUnit === null ? null : rankOf(declaredUnit);
  const importerRank = rankOf(edge.from);
  const below = declaredRank === null || (importerRank !== null && compareRanks(declaredRank, importerRank) <= 0);
  return below ? { row, to: null, blockedBy: "reimport", options: edge.importers } : null;
}

// The rows of a scope's up edges: each carried declaration moves to its lowest importing unit.
function rowsOf(scope: string, edges: readonly UnitEdge[], rankOf: (unit: string) => Rank): readonly BackEdgeRow[] {
  const importers = new Map<string, Set<string>>();
  const rows: BackEdgeRow[] = [];
  for (const edge of edges.filter(({ slope }) => slope === "up")) {
    for (const carried of edge.carried) {
      const blocked = blockedRow(scope, edge, carried, rankOf);
      if (blocked === null) {
        importers.getOrInsertComputed(`${carried.declaredIn}:${carried.name}`, () => new Set()).add(edge.from);
      } else {
        rows.push(blocked);
      }
    }
  }
  for (const [row, units] of importers) {
    const ranked = [...units].toSorted((a, b) => compareRanks(rankOf(a) ?? [], rankOf(b) ?? []) || a.localeCompare(b));
    const [lowest, next] = ranked;
    const tied = lowest !== undefined && next !== undefined && compareRanks(rankOf(lowest) ?? [], rankOf(next) ?? []) === 0;
    rows.push(
      lowest === undefined || tied
        ? { row, to: null, blockedBy: "shared-down", options: ranked }
        : { row, to: landing(scope, lowest, row.slice(0, row.lastIndexOf(":"))), blockedBy: null, options: [] },
    );
  }
  return oneRowEach(rows);
}

// One row per declaration. A move down or a tie outranks the advice to import from its own file, since the move changes
// that file; a declaration two edges reach through barrels keeps every importer they name.
function oneRowEach(rows: readonly BackEdgeRow[]): readonly BackEdgeRow[] {
  return [...Map.groupBy(rows, ({ row }) => row)]
    .map(([row, same]): BackEdgeRow => {
      const decided = same.find(({ blockedBy }) => blockedBy !== "reimport");
      return decided ?? { row, to: null, blockedBy: "reimport", options: [...new Set(same.flatMap(({ options }) => options))].toSorted() };
    })
    .toSorted((a, b) => a.row.localeCompare(b.row));
}

function scopeCensus(rule: ScopeRule, statements: readonly Resolved[]): ScopeCensus {
  const { scope, items } = rule;
  const edges = new Map<string, { from: string; to: string; importers: Set<string>; carried: Map<string, Carried> }>();
  for (const { file, target, carried } of statements) {
    const from = unitOf(scope, file);
    const to = target === null ? null : unitOf(scope, target);
    if (from !== null && to !== null && from !== to) {
      const edge = edges.getOrInsertComputed(`${from}>${to}`, () => ({ from, to, importers: new Set(), carried: new Map() }));
      edge.importers.add(file);
      for (const each of carried) {
        edge.carried.set(`${each.declaredIn}:${each.name}`, each);
      }
    }
  }
  const units = [...new Set([...edges.values()].flatMap(({ from, to }) => [from, to]))].toSorted();
  const next = new Map(units.map((unit) => [unit, new Set([...edges.values()].filter(({ from }) => from === unit).map(({ to }) => to))]));
  const sets = stronglyConnected(units, next);
  const weight = (from: string, to: string): number => edges.get(`${from}>${to}`)?.carried.size ?? 0;
  // A scope with no ruled order ranks each unit by its place in its set's least-carry order; units outside every set
  // have no back edge to judge.
  const orders = rule.rank === null ? sets.map((set) => (set.length > EXACT_LIMIT ? greedyCarry : leastCarry)(set, weight)) : sets;
  const inSet = new Map(orders.flatMap((order, set) => order.map((unit, place) => [unit, [set, place]] as const)));
  const rankOf = rule.rank ?? ((unit: string): Rank => inSet.get(unit) ?? null);
  const judged = [...edges.values()].flatMap((edge): UnitEdge[] => {
    const [fromSet] = inSet.get(edge.from) ?? [];
    const [toSet] = inSet.get(edge.to) ?? [];
    if (rule.rank === null && (fromSet === undefined || fromSet !== toSet)) {
      return [];
    }
    const slope = slopeOf(rankOf(edge.from), rankOf(edge.to));
    return slope === null
      ? []
      : [
          {
            from: edge.from,
            to: edge.to,
            slope,
            importers: [...edge.importers].toSorted(),
            carried: [...edge.carried.values()].toSorted((a, b) => a.name.localeCompare(b.name)),
          },
        ];
  });
  const sorted = judged.toSorted((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const rows = rowsOf(scope, sorted, rankOf);
  const greedySets = rule.rank === null ? sets.filter((set) => set.length > EXACT_LIMIT).length : 0;
  return {
    scope,
    items,
    sets: orders,
    greedySets,
    edges: sorted,
    rows,
    plan: { greedyOrder: greedySets > 0, moves: rows.flatMap(({ row, to }) => (to === null ? [] : [{ row, to }])) },
  };
}

/** Census the up edges of every ruled scope over the session's merged program. */
export function* backEdgesPass(world: NativeWorld): APIRequestGenerator<readonly ScopeCensus[]> {
  const sources = world.files.filter((source) => {
    const file = world.siteOf(source).file;
    return isProduction(file) && BACK_EDGE_SCOPES.some(({ scope }) => file.startsWith(scope));
  });
  const statements = yield* statementsIn(world, sources);
  return BACK_EDGE_SCOPES.map((rule) => scopeCensus(rule, statements));
}
