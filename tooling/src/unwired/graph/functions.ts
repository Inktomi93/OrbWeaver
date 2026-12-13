// The contracts function census: every exported function under `packages/contracts/src`, the packages, server domains
// and server areas that read it by find-references over the whole merged program, and the one home the five-home rule
// gives it.
// - A consumer is a production reference outside an import or export statement: a barrel or a re-export only passes the
//   name on, and a test reads through whatever door it is given, so tests are listed apart.
// - A use from inside contracts is never a consumer package. Every top-level function and value is a node, private ones
//   included, and inherits from the declarations that read it as part of the move closure: a reader that leaves makes
//   its own destination a consumer, and a reader that stays keeps it in contracts (`keptBy`). A value is judged like a
//   function, so a schema the client reads keeps what it calls and a constant only server code reads leaves with it. A
//   type declaration is a node too: an exported one is a wire shape that stays and keeps what it reads, and a private
//   one follows its readers like a private helper. The homes settle by a fixed point over the readers.
// - A doc comment reads nothing: a `{@link}` names a declaration without using it, so it keeps nothing in contracts.
// - The owning domain is the domain whose contracts area holds the function's own file. A function in an area no domain
//   names is owned by the domains whose declarations its text names; several of them need a ruling.
// - A server reader outside every domain (transport, entry, infra) is an area, never a domain: a function one domain and
//   such an area read is that domain's. An area above the domain tier reaches it through the domain's door, which the
//   mover writes; an area at or below it cannot, so the row waits on the placement rule for the lowest such area.
// - Usage is only an answer over the whole program. The shapes verb takes no `--files`, and the report header names the
//   walk it ran.
import type { Identifier, Node, SourceFile } from "@typescript/native/ast";
import {
  isArrowFunction,
  isExportDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isJSDoc,
  isSourceFile,
  isTypeAliasDeclaration,
  isVariableStatement,
  SyntaxKind,
} from "@typescript/native/ast";
import { placementOf, tierRank } from "../../floor/shared-facts/placement.ts";
import type { NativeWorld } from "../native.ts";
import { eachDescendant, lineOf } from "../native.ts";
import { isProduction } from "../worlds.ts";

const CONTRACTS = "packages/contracts/src/";
const SERVER_PACKAGE = "server";
const KIT_PACKAGE = "kit";
const PRIMITIVES_AREA = "primitives";
const DOMAIN_ROOT = "packages/server/src/domain/";
const SERVER_ROOT = "packages/server/src/";
const DOMAIN_FILE = /^packages\/server\/src\/domain\/([^/]+)\//u;
const SERVER_AREA = /^packages\/server\/src\/([^/]+)\//u;
const CONTRACTS_AREA = /^packages\/contracts\/src\/([^/]+)\//u;
const PACKAGE_FILE = /^packages\/([^/]+)\//u;
// Pure feature-local logic sits in a domain's `substrate/` (Core-0 §5), the home a one-domain function is planned into.
const DOMAIN_LOGIC = "substrate";

/** The home a function takes under the five-home rule; `package` is the one consumer package, `unread` has none. */
export const FUNCTION_HOMES = ["contracts", "kit", "primitives", "owner-injected", "package", "needs-ruling", "unread"] as const;
export type FunctionHome = (typeof FUNCTION_HOMES)[number];

/** One contracts function and where it belongs. */
export interface FunctionRow {
  /** The mover's row key, `<file>:<name>`. */
  readonly row: string;
  readonly file: string;
  readonly line: number;
  readonly name: string;
  readonly kind: DeclarationKind;
  /** Every package outside contracts with a production reader, a leaving contracts caller's destination among them. */
  readonly packages: readonly string[];
  /** The server domains with a production reader. */
  readonly domains: readonly string[];
  /** The server areas outside every domain with a production reader: `transport`, `entry`, `primitives` and the like. */
  readonly areas: readonly string[];
  /** The contracts declarations that stay and call it, which keep it in contracts. */
  readonly keptBy: readonly string[];
  /** The test files that read it: each reaches it through a door, which a move must keep or replace. */
  readonly tests: readonly string[];
  /** The domains that own its vocabulary: its own file's area when a domain names it, else the domains its text names. */
  readonly vocabulary: readonly string[];
  readonly home: FunctionHome;
  /** The one package or domain, the owning domain, or the domains a ruling picks from. */
  readonly target: readonly string[];
  /** The file the keyed plan moves it to, or null when the census alone names no file. */
  readonly to: string | null;
  /** What a declaration that leaves contracts waits on before the plan can name its file; null when it is planned or
   *  stays. A tooling or ordering step inside the plan, never a schedule. */
  readonly blockedBy: BlockedBy | null;
}

/** The kinds of step a leaving declaration waits on, each the prefix of its {@link BlockedBy} value. */
export const BLOCKERS = ["placement-rule", "ports-tier", "reader-moves-first", "needs-ruling"] as const;

/**
 * What unblocks a leaving declaration: a folder rule that places a module of that package or server area, the ports
 * tier its owner implements it through, a contracts reader that must leave first, or an owner ruling between the
 * domains its text names.
 */
export type BlockedBy = `placement-rule:${string}` | "ports-tier" | `reader-moves-first:${string}` | "needs-ruling";

/** The kind of a {@link BlockedBy} value, without the package or reader it names. */
export const blockerOf = (blocked: BlockedBy): (typeof BLOCKERS)[number] => {
  const kind = BLOCKERS.find((each) => blocked === each || blocked.startsWith(`${each}:`));
  if (kind === undefined) {
    throw new Error(`${blocked} names no blocker kind`);
  }
  return kind;
};

/** The census and the keyed plan `move-declarations` reads. */
export interface FunctionsCensus {
  /** The walk the usage came from. */
  readonly scope: string;
  readonly functions: readonly FunctionRow[];
  readonly plan: { readonly moves: readonly { readonly row: string; readonly to: string }[] };
}

/** A function, or any other value a top-level variable statement declares: a schema, a table, a constant. */
export type DeclarationKind = "function" | "value";

interface Declared {
  readonly row: string;
  readonly file: string;
  readonly name: Identifier;
  readonly statement: Node;
  /** A type declaration is a node of the closure, never a row. */
  readonly kind: DeclarationKind | "type";
  /** False for a private helper, which moves only in its caller's closure and gets no row of its own. */
  readonly exported: boolean;
}

interface Placed {
  readonly home: FunctionHome;
  readonly target: readonly string[];
}

interface Readers {
  readonly outside: Set<string>;
  readonly domains: Set<string>;
  readonly areas: Set<string>;
  readonly tests: Set<string>;
  /** The function nodes that call it. */
  readonly callers: Set<string>;
  /** The contracts declarations that are no function and read it, by `<file>:<line>`. */
  readonly fixed: Set<string>;
}

interface Consumers {
  readonly packages: readonly string[];
  readonly domains: readonly string[];
  readonly areas: readonly string[];
  readonly keptBy: readonly string[];
}

const hasExport = (node: Node): boolean =>
  (isFunctionDeclaration(node) || isVariableStatement(node) || isTypeAliasDeclaration(node) || isInterfaceDeclaration(node)) &&
  node.modifiers?.some(({ kind }) => kind === SyntaxKind.ExportKeyword) === true;

const kindOf = (initializer: Node | undefined): DeclarationKind =>
  initializer !== undefined && (isArrowFunction(initializer) || isFunctionExpression(initializer)) ? "function" : "value";

// The names a top-level statement declares, with their kinds. An overload signature has no body and declares nothing.
function namesOf(statement: Node): readonly { readonly name: Identifier; readonly kind: Declared["kind"] }[] {
  if (isFunctionDeclaration(statement)) {
    return statement.name === undefined || statement.body === undefined ? [] : [{ name: statement.name, kind: "function" }];
  }
  if (isTypeAliasDeclaration(statement) || isInterfaceDeclaration(statement)) {
    return [{ name: statement.name, kind: "type" }];
  }
  return isVariableStatement(statement)
    ? statement.declarationList.declarations.flatMap(({ name, initializer }) => (isIdentifier(name) ? [{ name, kind: kindOf(initializer) }] : []))
    : [];
}

// Each function, value and type a contracts file declares at top level, once per name: an overload's signatures share
// the body's name, and an interface's merged declarations its first.
function declaredIn(world: NativeWorld, source: SourceFile): readonly Declared[] {
  const file = world.siteOf(source).file;
  const found = new Map<string, Declared>();
  for (const statement of source.statements) {
    for (const { name, kind } of namesOf(statement)) {
      if (!(kind === "type" && found.has(name.text))) {
        found.set(name.text, { row: `${file}:${name.text}`, file, name, statement, kind, exported: hasExport(statement) });
      }
    }
  }
  return [...found.values()];
}

const packageOf = (file: string): string => PACKAGE_FILE.exec(file)?.[1] ?? file.slice(0, file.indexOf("/"));

// Whether a reference reads nothing: an import or export statement passes the name on, and a doc comment only names it.
function readsNothing(node: Node): boolean {
  for (let at = node; !isSourceFile(at); at = at.parent) {
    if (isImportDeclaration(at) || isExportDeclaration(at) || isJSDoc(at)) {
      return true;
    }
  }
  return false;
}

// The top-level statement a node sits in.
function statementOf(node: Node): Node {
  let top = node;
  while (!(isSourceFile(top) || isSourceFile(top.parent))) {
    top = top.parent;
  }
  return top;
}

const emptyReaders = (): Readers => ({
  outside: new Set(),
  domains: new Set(),
  areas: new Set(),
  tests: new Set(),
  callers: new Set(),
  fixed: new Set(),
});

// One reference's reader: a test file, a contracts declaration, or a package and, in the server, its domain or area.
function recordReader(
  world: NativeWorld,
  node: Node,
  { own, into, byStatement }: { readonly own: string; readonly into: Readers; readonly byStatement: ReadonlyMap<string, string> },
): void {
  const file = world.siteOf(node).file;
  if (!isProduction(file)) {
    into.tests.add(file);
  } else if (file.startsWith(CONTRACTS)) {
    const top = statementOf(node);
    const caller = byStatement.get(`${file}:${String(top.pos)}`);
    if (caller === undefined) {
      into.fixed.add(`${file}:${String(lineOf(top))}`);
    } else if (caller !== own) {
      into.callers.add(caller);
    }
  } else {
    into.outside.add(packageOf(file));
    const domain = DOMAIN_FILE.exec(file)?.[1];
    if (domain !== undefined) {
      into.domains.add(domain);
    } else if (packageOf(file) === SERVER_PACKAGE) {
      into.areas.add(SERVER_AREA.exec(file)?.[1] ?? file);
    }
  }
}

function readersOf(world: NativeWorld, declared: readonly Declared[]): ReadonlyMap<string, Readers> {
  // A statement declaring several functions maps to the first; a read from it stays a function caller either way.
  const byStatement = new Map(declared.toReversed().map(({ file, statement, row }) => [`${file}:${String(statement.pos)}`, row] as const));
  const groups = world.batch(declared.map(({ name }) => world.referencedSymbolsOf(name)));
  const handles = groups.flatMap((entries, at) => entries.flatMap(({ references }) => references.map((handle) => ({ at, handle }))));
  const nodes = world.batch(handles.map(({ handle }) => handle.resolve.gen()));
  const readers = new Map(declared.map(({ row }) => [row, emptyReaders()]));
  for (const [index, { at }] of handles.entries()) {
    const node = nodes[index];
    const own = declared[at];
    const into = own === undefined ? undefined : readers.get(own.row);
    if (node !== undefined && own !== undefined && into !== undefined && !readsNothing(node)) {
      recordReader(world, node, { own: own.row, into, byStatement });
    }
  }
  return readers;
}

// The domain a file speaks for: a server domain's own file, or a contracts area named after a domain folder.
function domainOfFile(file: string, domainNames: ReadonlySet<string>): string | null {
  const domain = DOMAIN_FILE.exec(file)?.[1] ?? CONTRACTS_AREA.exec(file)?.[1];
  return domain !== undefined && domainNames.has(domain) ? domain : null;
}

// Each function's owning vocabulary: its own file's area when a domain names that area, else the domains of every
// declaration its text names.
function vocabularyOf(world: NativeWorld, declared: readonly Declared[], domainNames: ReadonlySet<string>): ReadonlyMap<string, readonly string[]> {
  const named = declared.map(({ statement }) => {
    const identifiers: Identifier[] = [];
    eachDescendant([statement], (child) => {
      if (isIdentifier(child)) {
        identifiers.push(child);
      }
    });
    return identifiers;
  });
  const symbols = world.symbolsAt(named.flat());
  const vocabulary = new Map<string, readonly string[]>();
  let offset = 0;
  for (const [index, { row, file }] of declared.entries()) {
    const count = named[index]?.length ?? 0;
    const files = symbols.slice(offset, offset + count).flatMap((symbol) => symbol?.declarations.flatMap((handle) => world.fileOf(handle) ?? []) ?? []);
    offset += count;
    const own = domainOfFile(file, domainNames);
    vocabulary.set(row, own === null ? [...new Set(files.flatMap((each) => domainOfFile(each, domainNames) ?? []))].toSorted() : [own]);
  }
  return vocabulary;
}

// The server-only homes: one domain owns it, or its vocabulary picks the owner of an injected op.
function serverPlaced(domains: readonly string[], vocabulary: readonly string[]): Placed {
  if (domains.length === 1) {
    return { home: "package", target: domains };
  }
  if (vocabulary.length === 0) {
    return { home: PRIMITIVES_AREA, target: [] };
  }
  if (domains.length === 0 && vocabulary.length === 1) {
    return { home: "package", target: vocabulary };
  }
  return { home: vocabulary.length === 1 ? "owner-injected" : "needs-ruling", target: vocabulary };
}

// The five homes, for a function read by `packages` and, within the server, by `domains`.
function placed({ packages, domains, keptBy }: Consumers, vocabulary: readonly string[]): Placed {
  if (keptBy.length > 0) {
    return { home: "contracts", target: [] };
  }
  if (packages.length === 0) {
    return { home: "unread", target: [] };
  }
  if (packages.length > 1) {
    return { home: vocabulary.length > 0 ? "contracts" : KIT_PACKAGE, target: [] };
  }
  const [only = ""] = packages;
  return only === SERVER_PACKAGE ? serverPlaced(domains, vocabulary) : { home: "package", target: [only] };
}

const samePlace = (a: Placed | undefined, b: Placed | undefined): boolean =>
  a !== undefined && b !== undefined && a.home === b.home && a.target.join() === b.target.join();

// What a caller's home makes of the functions it calls: the package, domain or area it leaves for, `kept` while it
// stays, or nothing when it is unread or not yet settled.
function callerShare(
  home: Placed | undefined,
  domainNames: ReadonlySet<string>,
): { readonly package?: string; readonly domain?: string; readonly area?: string; readonly kept?: true } {
  const [target] = home?.target ?? [];
  switch (home?.home) {
    case undefined:
    case "unread":
      return {};
    case "contracts":
    case "needs-ruling":
      return { kept: true };
    case "kit":
      return { package: KIT_PACKAGE };
    case "primitives":
      return { package: SERVER_PACKAGE, area: PRIMITIVES_AREA };
    case "owner-injected":
      return { package: SERVER_PACKAGE, ...(target === undefined ? {} : { domain: target }) };
    case "package":
      return target !== undefined && domainNames.has(target)
        ? { package: SERVER_PACKAGE, domain: target }
        : { ...(target === undefined ? {} : { package: target }) };
  }
}

// A function's consumers once each contracts caller settles.
function consumersOf(read: Readers, homes: ReadonlyMap<string, Placed>, domainNames: ReadonlySet<string>): Consumers {
  const packages = new Set(read.outside);
  const domains = new Set(read.domains);
  const areas = new Set(read.areas);
  const keptBy = new Set(read.fixed);
  for (const caller of read.callers) {
    const share = callerShare(homes.get(caller), domainNames);
    if (share.kept === true) {
      keptBy.add(caller);
    }
    for (const [into, value] of [
      [packages, share.package],
      [domains, share.domain],
      [areas, share.area],
    ] as const) {
      if (value !== undefined) {
        into.add(value);
      }
    }
  }
  return { packages: [...packages].toSorted(), domains: [...domains].toSorted(), areas: [...areas].toSorted(), keptBy: [...keptBy].toSorted() };
}

interface Census {
  readonly readers: ReadonlyMap<string, Readers>;
  readonly vocabulary: ReadonlyMap<string, readonly string[]>;
  readonly domainNames: ReadonlySet<string>;
}

// An exported type is a wire shape: it stays in contracts whoever reads it.
const WIRE_SHAPE: Placed = { home: "contracts", target: [] };

// A node's home this round, from what its readers have settled so far.
function homeOf({ row, kind, exported }: Declared, { readers, vocabulary, domainNames }: Census, homes: ReadonlyMap<string, Placed>): Placed | undefined {
  if (kind === "type" && exported) {
    return WIRE_SHAPE;
  }
  const read = readers.get(row);
  return read === undefined ? undefined : placed(consumersOf(read, homes, domainNames), vocabulary.get(row) ?? []);
}

function settle(declared: readonly Declared[], census: Census): ReadonlyMap<string, Placed> {
  const homes = new Map<string, Placed>();
  // Each round settles at least one more caller chain, so a census still changing after one round per function loops.
  for (let changed = true, round = 0; changed; round += 1) {
    if (round > declared.length) {
      throw new Error(`the contracts function homes did not settle after ${String(round)} rounds`);
    }
    changed = false;
    for (const node of declared) {
      const { row } = node;
      const next = homeOf(node, census, homes);
      if (next !== undefined && !samePlace(homes.get(row), next)) {
        homes.set(row, next);
        changed = true;
      }
    }
  }
  return homes;
}

const DOMAIN_RANK = tierRank({ pkg: SERVER_PACKAGE, tier: "domain", domain: null });
const areaRank = (area: string): number => {
  const placement = placementOf(`${SERVER_ROOT}${area}/`);
  return placement === null ? DOMAIN_RANK : tierRank(placement);
};

// The lowest server area that reads it from at or below the domain tier, which no domain door can serve.
const belowDoor = ({ areas }: Consumers): string | undefined =>
  areas.filter((area) => areaRank(area) <= DOMAIN_RANK).toSorted((a, b) => areaRank(a) - areaRank(b))[0];

// A one-domain function's file in that domain's substrate, named after the contracts file it leaves. A server area above
// the domain tier reaches it through the domain's door, which the mover writes.
function destinationOf(file: string, { home, target }: Placed, consumers: Consumers, domainNames: ReadonlySet<string>): string | null {
  const [domain] = target;
  return home === "package" && target.length === 1 && domain !== undefined && domainNames.has(domain) && belowDoor(consumers) === undefined
    ? `${DOMAIN_ROOT}${domain}/${DOMAIN_LOGIC}/${file.slice(file.lastIndexOf("/") + 1)}`
    : null;
}

// What a leaving declaration with no planned file waits on: the planner writes files for one-domain server homes only.
function blockerFor({ home, target }: Placed, consumers: Consumers, domainNames: ReadonlySet<string>): BlockedBy {
  const [one] = target;
  if (home === "package" && one !== undefined && !domainNames.has(one)) {
    return `placement-rule:${one}`;
  }
  const below = belowDoor(consumers);
  if (home === "package" && below !== undefined) {
    return `placement-rule:${below}`;
  }
  if (home === "needs-ruling") {
    return "needs-ruling";
  }
  if (home === "owner-injected") {
    return "ports-tier";
  }
  return `placement-rule:${home}`;
}

// What physically leaves this round: a planned row and the private nodes in its closure, so long as each contracts
// reader of it leaves too and nothing fixed keeps it. A row whose home leaves but which stays this round holds what it
// reads in place; each node that stays is given the reason. A test reader holds nothing: its suite travels with the move.
function movingThisRound(
  declared: readonly Declared[],
  readers: ReadonlyMap<string, Readers>,
  planned: ReadonlyMap<string, string>,
): ReadonlyMap<string, BlockedBy> {
  const held = new Map<string, BlockedBy>();
  const moving = new Set(declared.filter(({ row, exported }) => !exported || planned.has(row)).map(({ row }) => row));
  const stayReason = ({ row, exported }: Declared): BlockedBy | null => {
    const read = readers.get(row) ?? emptyReaders();
    const staying = [...read.callers].find((caller) => !moving.has(caller)) ?? [...read.fixed][0];
    if (staying !== undefined) {
      return `reader-moves-first:${staying}`;
    }
    // A private node no leaving declaration reads stays where it is; the census reports no private row.
    return !(exported || [...read.callers].some((caller) => moving.has(caller))) ? "reader-moves-first:none" : null;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const node of declared.filter(({ row }) => moving.has(row))) {
      const reason = stayReason(node);
      if (reason !== null) {
        moving.delete(node.row);
        held.set(node.row, reason);
        changed = true;
      }
    }
  }
  return held;
}

/** Census every exported contracts function and value over the session's merged program. */
export function functionsPass(world: NativeWorld): FunctionsCensus {
  const production = world.files.filter((source) => isProduction(world.siteOf(source).file));
  const domainNames = new Set(production.flatMap((source) => DOMAIN_FILE.exec(world.siteOf(source).file)?.[1] ?? []));
  const declared = production.filter((source) => world.siteOf(source).file.startsWith(CONTRACTS)).flatMap((source) => declaredIn(world, source));
  const census = { readers: readersOf(world, declared), vocabulary: vocabularyOf(world, declared, domainNames), domainNames };
  const homes = settle(declared, census);
  const placedRows = declared.map(({ row, file }) => {
    const home = homes.get(row) ?? { home: "unread" as const, target: [] };
    const consumers = consumersOf(census.readers.get(row) ?? emptyReaders(), homes, domainNames);
    return { row, home, consumers, to: destinationOf(file, home, consumers, domainNames) };
  });
  const planned = new Map(placedRows.flatMap(({ row, to }) => (to === null ? [] : [[row, to] as const])));
  const held = movingThisRound(declared, census.readers, planned);
  const functions = declared.flatMap(({ row, file, name, kind, exported }, index): FunctionRow[] => {
    const placedRow = placedRows[index];
    if (!exported || kind === "type" || placedRow === undefined) {
      return [];
    }
    const { home, consumers } = placedRow;
    const to = held.has(row) ? null : placedRow.to;
    const leaves = home.home !== "contracts" && home.home !== "unread";
    return [
      {
        row,
        file,
        line: lineOf(name),
        name: name.text,
        kind,
        ...consumers,
        tests: [...(census.readers.get(row)?.tests ?? [])].toSorted(),
        vocabulary: census.vocabulary.get(row) ?? [],
        ...home,
        to,
        blockedBy: to !== null || !leaves ? null : (held.get(row) ?? blockerFor(home, consumers, domainNames)),
      },
    ];
  });
  return {
    scope: `whole merged program: ${String(production.length)} production files of ${String(world.files.length)}`,
    functions,
    plan: { moves: functions.flatMap(({ row, to }) => (to === null ? [] : [{ row, to }])) },
  };
}
