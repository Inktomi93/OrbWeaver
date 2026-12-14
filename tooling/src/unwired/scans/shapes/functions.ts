// The contracts function census: every exported function under `packages/contracts/src`, the packages, server domains
// and server areas that read it by find-references over the whole merged program, and the one home the five-home rule
// gives it.
// - A consumer is a production reference outside an import or export statement: a barrel or a re-export only passes the
//   name on, and a test reads through whatever door it is given, so tests are listed apart. `tooling/` and `scripts/`
//   are consumer packages of their own: what they read is shared past the server. The testkit reads behind doors a
//   move keeps, so its readers are listed apart too and keep nothing in contracts.
// - A use from inside contracts is never a consumer package. Every top-level function and value is a node, private ones
//   included, and inherits from the declarations that read it as part of the move closure: a reader that leaves makes
//   its own destination a consumer, and a reader that stays keeps it in contracts (`keptBy`). A value is judged like a
//   function, so a schema the client reads keeps what it calls and a constant only server code reads leaves with it. A
//   type declaration is a node too: an exported one is a wire shape that stays and keeps what it reads, and a private
//   one follows its readers like a private helper. The homes settle by a fixed point over the readers.
// - A tuple a db schema enum column takes its members from stays in contracts: D34 makes the column derive from the
//   union's one exported home, which `tests/db/schema/enum-tuples.suite.test.ts` requires.
// - A module `let` and every function that assigns it are one piece of state: an import is a read-only binding, so a
//   writer never leaves the module that declares the state. The state reads its writers back, so a state that stays
//   keeps them in contracts and one that leaves takes them along.
// - A doc comment reads nothing: a `{@link}` names a declaration without using it, so it keeps nothing in contracts.
// - The owning domain is the domain whose contracts area holds the function's own file. A function in an area no domain
//   names is owned by the domains whose declarations its text names; several of them need a ruling.
// - A server reader outside every domain (transport, entry, infra) is an area, never a domain: a function one domain and
//   such an area read is that domain's. `function-destinations.ts` names the file each home moves into.
// - Usage is only an answer over the whole program. The shapes lens takes no `--files`, and the report header names the
//   walk it ran.
import type { Identifier, Node, SourceFile } from "@typescript/native/ast";
import {
  isArrowFunction,
  isBinaryExpression,
  isExportDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isJSDoc,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isSourceFile,
  isTypeAliasDeclaration,
  isVariableStatement,
  NodeFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol } from "@typescript/native/sync";
import { isDbSchemaFile } from "../../../floor/shared-facts/source-globs.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { eachDescendant, hasFlag, lineOf, sameNode } from "../../engine/native.ts";
import { allOf, symbolsAtOf } from "../../engine/resolve.ts";
import { isProduction } from "../../engine/worlds.ts";
import type { Consumers, Destination, FunctionHome, Home, Placed } from "./function-destinations.ts";
import { belowDoor, destinationOf } from "./function-destinations.ts";

const CONTRACTS = "packages/contracts/src/";
// The column builder option a db enum column names its member tuple by.
const ENUM_OPTION = "enum";
const SERVER_PACKAGE = "server";
const KIT_PACKAGE = "kit";
const PRIMITIVES_AREA = "primitives";
const DOMAIN_FILE = /^packages\/server\/src\/domain\/([^/]+)\//u;
const SERVER_AREA = /^packages\/server\/src\/([^/]+)\//u;
const CONTRACTS_AREA = /^packages\/contracts\/src\/([^/]+)\//u;
const PACKAGE_FILE = /^packages\/([^/]+)\//u;
// The workspaces outside `packages/` that consume contracts as a package does, each named by its folder.
const TOOL_WORKSPACE = /^(tooling|scripts)\//u;
const TESTKIT = "tests/support/";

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
  /** The testkit files that read it: a testkit-only reader, held behind the door a move keeps, never a consumer. */
  readonly testkit: readonly string[];
  /** The contracts or db types and values and the kit modules its text names, which decide kit against contracts. */
  readonly form: Form;
  /** The domains that own its vocabulary: its own file's area when a domain names it, else the domains its text names. */
  readonly vocabulary: readonly string[];
  readonly home: FunctionHome;
  /** The one package or domain, the owning domain, or the domains a ruling picks from. */
  readonly target: readonly string[];
  /** The production files outside contracts that read it, through any leaving contracts caller. */
  readonly files: readonly string[];
  /** The file the keyed plan moves it to, or null when the census alone names no file. */
  readonly to: string | null;
  /** The destinations a `needs-ruling` row picks from; empty otherwise. */
  readonly options: readonly string[];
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

/** One exported contracts type and who reads it, which the ports census places (./ports.ts). */
export interface ContractsType {
  /** The mover's row key, `<file>:<name>`. */
  readonly row: string;
  readonly file: string;
  readonly line: number;
  readonly name: string;
  /** Every package outside contracts with a production reader. */
  readonly packages: readonly string[];
  readonly domains: readonly string[];
  readonly areas: readonly string[];
  /** The contracts declarations that read it, by row. */
  readonly readers: readonly string[];
  /** The contracts statements no row declares that read it, by `<file>:<line>`. */
  readonly fixed: readonly string[];
  /** The server domain its contracts area is named for, which owns its vocabulary (5179); null for none. */
  readonly owner: string | null;
}

/** The census and the keyed plan `move-declarations` reads. */
export interface FunctionsCensus {
  /** The walk the usage came from. */
  readonly scope: string;
  readonly functions: readonly FunctionRow[];
  readonly types: readonly ContractsType[];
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

interface Readers {
  readonly outside: Set<string>;
  readonly files: Set<string>;
  readonly domains: Set<string>;
  readonly areas: Set<string>;
  readonly tests: Set<string>;
  readonly testkit: Set<string>;
  /** The function nodes that call it. */
  readonly callers: Set<string>;
  /** The contracts declarations that are no function and read it, by `<file>:<line>`. */
  readonly fixed: Set<string>;
  /** The db schema enum columns that take their members from it, by `<file>:<line>`. */
  readonly enumColumns: Set<string>;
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
  files: new Set(),
  domains: new Set(),
  areas: new Set(),
  tests: new Set(),
  testkit: new Set(),
  callers: new Set(),
  fixed: new Set(),
  enumColumns: new Set(),
});

// One reference's reader: a test file, a contracts declaration, or a package and, in the server, its domain or area.
function recordReader(
  world: NativeWorld,
  node: Node,
  { own, into, byStatement }: { readonly own: string; readonly into: Readers; readonly byStatement: ReadonlyMap<string, string> },
): void {
  const file = world.siteOf(node).file;
  if (!isProduction(file)) {
    recordUnshipped(file, into);
  } else if (file.startsWith(CONTRACTS)) {
    const top = statementOf(node);
    const caller = byStatement.get(`${file}:${String(top.pos)}`);
    if (caller === undefined) {
      into.fixed.add(`${file}:${String(lineOf(top))}`);
    } else if (caller !== own) {
      into.callers.add(caller);
    }
  } else {
    if (isDbSchemaFile(file) && isEnumOption(node)) {
      into.enumColumns.add(`${file}:${String(lineOf(node))}`);
    }
    into.outside.add(packageOf(file));
    into.files.add(file);
    const domain = DOMAIN_FILE.exec(file)?.[1];
    if (domain !== undefined) {
      into.domains.add(domain);
    } else if (packageOf(file) === SERVER_PACKAGE) {
      into.areas.add(SERVER_AREA.exec(file)?.[1] ?? file);
    }
  }
}

// A reader outside the product's sources: the testkit, a tool workspace that consumes contracts as a package, or a test.
function recordUnshipped(file: string, into: Readers): void {
  const workspace = TOOL_WORKSPACE.exec(file)?.[1];
  if (file.startsWith(TESTKIT)) {
    into.testkit.add(file);
  } else if (workspace === undefined) {
    into.tests.add(file);
  } else {
    into.outside.add(workspace);
    into.files.add(file);
  }
}

const isModuleLet = (statement: Node): boolean => isVariableStatement(statement) && hasFlag(statement.declarationList.flags, NodeFlags.Let);
const COUNTERS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.PlusPlusToken, SyntaxKind.MinusMinusToken]);

// Whether a reference assigns its name: the target of an assignment or of an increment or decrement.
function assigns(node: Node): boolean {
  const { parent } = node;
  if (isBinaryExpression(parent)) {
    const { kind } = parent.operatorToken;
    return sameNode(parent.left, node) && kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
  }
  return (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) && COUNTERS.has(parent.operator);
}

// `text("kind", { enum: NAME })`: the name is the enum option of a column builder.
const isEnumOption = (node: Node): boolean =>
  isPropertyAssignment(node.parent) && node.parent.initializer === node && isIdentifier(node.parent.name) && node.parent.name.text === ENUM_OPTION;

function* readersOf(world: NativeWorld, declared: readonly Declared[]): APIRequestGenerator<ReadonlyMap<string, Readers>> {
  // A statement declaring several functions maps to the first; a read from it stays a function caller either way.
  const byStatement = new Map(declared.toReversed().map(({ file, statement, row }) => [`${file}:${String(statement.pos)}`, row] as const));
  const groups = yield* allOf(declared.map(({ name }) => world.referencedSymbolsOf(name)));
  const handles = groups.flatMap((entries, at) => entries.flatMap(({ references }) => references.map((handle) => ({ at, handle }))));
  const nodes = yield* allOf(handles.map(({ handle }) => handle.resolve.gen()));
  const readers = new Map(declared.map(({ row }) => [row, emptyReaders()]));
  for (const [index, { at }] of handles.entries()) {
    const node = nodes[index];
    const own = declared[at];
    const into = own === undefined ? undefined : readers.get(own.row);
    if (node !== undefined && own !== undefined && into !== undefined && !readsNothing(node)) {
      recordReader(world, node, { own: own.row, into, byStatement });
      const file = world.siteOf(node).file;
      const writer = isModuleLet(own.statement) && assigns(node) ? byStatement.get(`${file}:${String(statementOf(node).pos)}`) : undefined;
      if (writer !== undefined && writer !== own.row) {
        readers.get(writer)?.callers.add(own.row);
      }
    }
  }
  return readers;
}

/** The contracts areas named apart from the server domain that owns their vocabulary. */
export const AREA_DOMAINS: Readonly<Record<string, string>> = { session: "sessions", theme: "settings" };

// The domain a file speaks for: a server domain's own file, or a contracts area named after a domain folder.
function domainOfFile(file: string, domainNames: ReadonlySet<string>): string | null {
  const area = CONTRACTS_AREA.exec(file)?.[1];
  const domain = DOMAIN_FILE.exec(file)?.[1] ?? (area === undefined ? undefined : (AREA_DOMAINS[area] ?? area));
  return domain !== undefined && domainNames.has(domain) ? domain : null;
}

/** What a row's text names outside its own closure, by the checker: the contracts or db types, which make it a
 *  wire-meaning form; the contracts or db values; and the kit modules. */
export interface Form {
  readonly types: readonly string[];
  readonly values: readonly string[];
  readonly kit: readonly string[];
}

const NO_FORM: Form = { types: [], values: [], kit: [] };
const WIRE_FILE = /^packages\/(?:contracts|db)\/src\//u;
const KIT_MODULE = /^packages\/kit\/src\/([^/]+)\//u;
// The declarations a name counts by: a member rides on the type or value that holds it, which is named too.
const TYPE_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.TypeAliasDeclaration,
  SyntaxKind.InterfaceDeclaration,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.EnumDeclaration,
]);
const VALUE_KINDS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.VariableDeclaration, SyntaxKind.FunctionDeclaration]);

// What one name a row reads counts as. In the row's own file only another exported row counts: a private declaration
// travels with the row, and a parameter, local or inline member is part of it.
function nameKind(
  world: NativeWorld,
  { file, name }: Declared,
  symbol: NativeSymbol | undefined,
  rows: ReadonlySet<string>,
): readonly [keyof Form, string] | null {
  const [handle] = symbol?.declarations ?? [];
  const at = handle === undefined ? null : world.fileOf(handle);
  if (symbol === undefined || handle === undefined || at === null || (at === file && (symbol.name === name.text || !rows.has(`${at}:${symbol.name}`)))) {
    return null;
  }
  const module = KIT_MODULE.exec(at)?.[1];
  if (module !== undefined) {
    return ["kit", module];
  }
  if (!WIRE_FILE.test(at)) {
    return null;
  }
  if (TYPE_KINDS.has(handle.kind)) {
    return ["types", symbol.name];
  }
  return VALUE_KINDS.has(handle.kind) ? ["values", symbol.name] : null;
}

// One row's form from the symbols its identifiers resolve to.
function formOf(world: NativeWorld, declared: Declared, symbols: readonly (NativeSymbol | undefined)[], rows: ReadonlySet<string>): Form {
  const named = { types: new Set<string>(), values: new Set<string>(), kit: new Set<string>() };
  for (const symbol of symbols) {
    const kind = nameKind(world, declared, symbol, rows);
    if (kind !== null) {
      named[kind[0]].add(kind[1]);
    }
  }
  return { types: [...named.types].toSorted(), values: [...named.values].toSorted(), kit: [...named.kit].toSorted() };
}

// Each function's owning vocabulary: its own file's area when a domain names that area, else the domains of every
// declaration its text names; and its form.
function* vocabularyOf(
  world: NativeWorld,
  declared: readonly Declared[],
  domainNames: ReadonlySet<string>,
): APIRequestGenerator<{ readonly vocabulary: ReadonlyMap<string, readonly string[]>; readonly forms: ReadonlyMap<string, Form> }> {
  const named = declared.map(({ statement }) => {
    const identifiers: Identifier[] = [];
    eachDescendant([statement], (child) => {
      if (isIdentifier(child)) {
        identifiers.push(child);
      }
    });
    return identifiers;
  });
  const symbols = yield* symbolsAtOf(world, named.flat());
  const rows = new Set(declared.filter(({ exported }) => exported).map(({ row }) => row));
  const vocabulary = new Map<string, readonly string[]>();
  const forms = new Map<string, Form>();
  let offset = 0;
  for (const [index, node] of declared.entries()) {
    const count = named[index]?.length ?? 0;
    const own = symbols.slice(offset, offset + count);
    const files = own.flatMap((symbol) => symbol?.declarations.flatMap((handle) => world.fileOf(handle) ?? []) ?? []);
    offset += count;
    const area = domainOfFile(node.file, domainNames);
    vocabulary.set(node.row, area === null ? [...new Set(files.flatMap((each) => domainOfFile(each, domainNames) ?? []))].toSorted() : [area]);
    forms.set(node.row, formOf(world, node, own, rows));
  }
  return { vocabulary, forms };
}

// The server-only homes: one domain owns it, or its vocabulary picks the owner of an injected op.
function serverPlaced(domains: readonly string[], vocabulary: readonly string[]): Home {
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

// The five homes, for a declaration read by `packages` and, within the server, by `domains`. What several packages read
// stays in contracts (Core-0 §2) when it is a wire-meaning form: a constant or table both sides agree on, logic that
// names a contracts or db type or reads a contracts value, or product logic the domain its vocabulary names computes
// itself. Only a function that is none of these is an engine, kit's.
function placed(
  { packages, domains, keptBy }: Consumers,
  { kind, vocabulary, form }: Pick<FunctionRow, "vocabulary" | "form"> & { readonly kind: Declared["kind"] },
): Home {
  if (keptBy.length > 0) {
    return { home: "contracts", target: [] };
  }
  if (packages.length === 0) {
    return { home: "unread", target: [] };
  }
  if (packages.length > 1) {
    const productLogic = vocabulary.some((domain) => domains.includes(domain));
    const wire = kind !== "function" || form.types.length > 0 || form.values.length > 0 || productLogic;
    return { home: wire ? "contracts" : KIT_PACKAGE, target: [] };
  }
  const [only = ""] = packages;
  return only === SERVER_PACKAGE ? serverPlaced(domains, vocabulary) : { home: "package", target: [only] };
}

const samePlace = (a: Placed | undefined, b: Placed | undefined): boolean =>
  a !== undefined && b !== undefined && a.home === b.home && a.target.join() === b.target.join() && a.files.join() === b.files.join() && a.lands === b.lands;

// What a caller's home makes of the functions it calls: the package, domain or area it lands in, `kept` while it stays,
// or nothing when it is unread or not yet settled. A caller's home before the move cannot say which edge the move
// writes, so a one-domain caller that lands below the domain door shares that area, not its domain.
function callerShare(
  home: Placed | undefined,
  domainNames: ReadonlySet<string>,
): { readonly package?: string; readonly domain?: string; readonly area?: string; readonly kept?: true } {
  const [target] = home?.target ?? [];
  if (home?.lands !== undefined) {
    return { package: SERVER_PACKAGE, area: home.lands };
  }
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
  const keptBy = new Set([...read.fixed, ...read.enumColumns]);
  const files = new Set(read.files);
  for (const caller of read.callers) {
    const home = homes.get(caller);
    const share = callerShare(home, domainNames);
    if (share.kept === true) {
      keptBy.add(caller);
    } else {
      for (const file of home?.files ?? []) {
        files.add(file);
      }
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
  return {
    packages: [...packages].toSorted(),
    domains: [...domains].toSorted(),
    areas: [...areas].toSorted(),
    keptBy: [...keptBy].toSorted(),
    files: [...files].toSorted(),
  };
}

interface Census {
  readonly readers: ReadonlyMap<string, Readers>;
  readonly vocabulary: ReadonlyMap<string, readonly string[]>;
  readonly forms: ReadonlyMap<string, Form>;
  readonly domainNames: ReadonlySet<string>;
}

// An exported type is a wire shape: it stays in contracts whoever reads it.
const WIRE_SHAPE: Placed = { home: "contracts", target: [], files: [] };

// A node's home this round, from what its readers have settled so far.
function homeOf({ row, kind, exported }: Declared, census: Census, homes: ReadonlyMap<string, Placed>): Placed | undefined {
  if (kind === "type" && exported) {
    return WIRE_SHAPE;
  }
  const read = census.readers.get(row);
  if (read === undefined) {
    return undefined;
  }
  const consumers = consumersOf(read, homes, census.domainNames);
  const facts = { kind, vocabulary: census.vocabulary.get(row) ?? [], form: census.forms.get(row) ?? NO_FORM };
  const home = placed(consumers, facts);
  const [target] = home.target;
  const lands = home.home === "package" && target !== undefined && census.domainNames.has(target) ? belowDoor(consumers) : undefined;
  return { ...home, files: consumers.files, ...(lands === undefined ? {} : { lands }) };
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

// What a leaving declaration with no planned file waits on: a destination with options waits on a ruling.
function blockerFor({ home, target }: Placed, consumers: Consumers, { options }: Destination, domainNames: ReadonlySet<string>): BlockedBy {
  if (options.length > 0) {
    return "needs-ruling";
  }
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
export function* functionsPass(world: NativeWorld): APIRequestGenerator<FunctionsCensus> {
  const production = world.files.flatMap((source) => {
    const file = world.fileOfSource(source);
    return isProduction(file) ? [{ source, file }] : [];
  });
  const domainNames = new Set(production.flatMap(({ file }) => DOMAIN_FILE.exec(file)?.[1] ?? []));
  const declared = production.filter(({ file }) => file.startsWith(CONTRACTS)).flatMap(({ source }) => declaredIn(world, source));
  const productionFiles = new Set(production.map(({ file }) => file));
  const census = { readers: yield* readersOf(world, declared), ...(yield* vocabularyOf(world, declared, domainNames)), domainNames };
  const homes = settle(declared, census);
  const placedRows = declared.map(({ row, file }) => {
    const home: Placed = homes.get(row) ?? { home: "unread", target: [], files: [] };
    const consumers = consumersOf(census.readers.get(row) ?? emptyReaders(), homes, domainNames);
    const form = census.forms.get(row) ?? NO_FORM;
    const vocabulary = census.vocabulary.get(row) ?? [];
    return { row, home, consumers, form, destination: destinationOf(file, home, consumers, { row, domainNames, productionFiles, form, vocabulary }) };
  });
  const planned = new Map(placedRows.flatMap(({ row, destination: { to } }) => (to === null ? [] : [[row, to] as const])));
  const held = movingThisRound(declared, census.readers, planned);
  const functions = declared.flatMap(({ row, file, name, kind, exported }, index): FunctionRow[] => {
    const placedRow = placedRows[index];
    if (!exported || kind === "type" || placedRow === undefined) {
      return [];
    }
    const { home, consumers, destination, form } = placedRow;
    const to = held.has(row) ? null : destination.to;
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
        testkit: [...(census.readers.get(row)?.testkit ?? [])].toSorted(),
        vocabulary: census.vocabulary.get(row) ?? [],
        form,
        home: home.home,
        target: home.target,
        to,
        options: destination.options,
        blockedBy: to !== null || !leaves ? null : (held.get(row) ?? blockerFor(home, consumers, destination, domainNames)),
      },
    ];
  });
  const sorted = (values: ReadonlySet<string> | undefined): readonly string[] => [...(values ?? [])].toSorted();
  const types = declared.flatMap(({ row, file, name, kind, exported }): ContractsType[] => {
    const readers = census.readers.get(row);
    return kind === "type" && exported
      ? [
          {
            row,
            file,
            line: lineOf(name),
            name: name.text,
            packages: sorted(readers?.outside),
            domains: sorted(readers?.domains),
            areas: sorted(readers?.areas),
            readers: sorted(readers?.callers),
            fixed: sorted(readers?.fixed),
            owner: domainOfFile(file, domainNames),
          },
        ]
      : [];
  });
  return {
    scope: `whole merged program: ${String(production.length)} production files of ${String(world.files.length)}`,
    functions,
    types,
    plan: { moves: functions.flatMap(({ row, to }) => (to === null ? [] : [{ row, to }])) },
  };
}
