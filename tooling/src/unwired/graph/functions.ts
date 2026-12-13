// The contracts function census: every exported function under `packages/contracts/src`, the packages and server
// domains that read it by find-references over the whole merged program, and the one home the five-home rule gives it.
// - A consumer is a production reference outside an import or export statement: a barrel or a re-export only passes the
//   name on, and a test reads through whatever door it is given, so tests are listed apart.
// - A read from another contracts function counts only while that function stays: two functions that leave for one
//   home take their reads with them, so the homes are settled by a fixed point over the contracts readers.
// - A function's vocabulary is the domains whose declarations its own text names: a file under a server domain, or a
//   contracts area named after a server domain folder. Its own file counts, so an rpg helper speaks rpg.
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
  isSourceFile,
  isVariableStatement,
  SyntaxKind,
} from "@typescript/native/ast";
import type { NativeWorld } from "../native.ts";
import { eachDescendant, lineOf } from "../native.ts";
import { isProduction } from "../worlds.ts";

const CONTRACTS = "packages/contracts/src/";
const CONTRACTS_PACKAGE = "contracts";
const SERVER_PACKAGE = "server";
const DOMAIN_ROOT = "packages/server/src/domain/";
const DOMAIN_FILE = /^packages\/server\/src\/domain\/([^/]+)\//u;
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
  /** Every package with a production reader; `contracts` while a contracts declaration that stays reads it, and a
   *  leaving reader's own destination in its place. */
  readonly packages: readonly string[];
  /** The server domains with a production reader; `server` is a server reader outside every domain. */
  readonly domains: readonly string[];
  /** The test files that read it: each reaches it through a door, which a move must keep or replace. */
  readonly tests: readonly string[];
  /** The domains whose declarations its text names. */
  readonly vocabulary: readonly string[];
  readonly home: FunctionHome;
  /** The one package or domain, the owning domain, or the domains a ruling picks from. */
  readonly target: readonly string[];
  /** The file the keyed plan moves it to, or null when the census alone names no file. */
  readonly to: string | null;
}

/** The census and the keyed plan `move-declarations` reads. */
export interface FunctionsCensus {
  /** The walk the usage came from. */
  readonly scope: string;
  readonly functions: readonly FunctionRow[];
  readonly plan: { readonly moves: readonly { readonly row: string; readonly to: string }[] };
}

interface Declared {
  readonly row: string;
  readonly file: string;
  readonly name: Identifier;
  readonly statement: Node;
}

interface Placed {
  readonly home: FunctionHome;
  readonly target: readonly string[];
}

interface Readers {
  readonly outside: Set<string>;
  readonly domains: Set<string>;
  readonly tests: Set<string>;
  /** The census rows that read it, or `contracts` for a contracts declaration that is no census row. */
  readonly contracts: Set<string>;
}

const isExported = (node: Node): boolean =>
  (isFunctionDeclaration(node) || isVariableStatement(node)) && node.modifiers?.some(({ kind }) => kind === SyntaxKind.ExportKeyword) === true;

// Each exported function a contracts file declares, once per name: an overload's signatures share the body's name.
function declaredIn(world: NativeWorld, source: SourceFile): readonly Declared[] {
  const file = world.siteOf(source).file;
  const found = new Map<string, Declared>();
  const add = (name: Identifier, statement: Node): void => {
    found.set(name.text, { row: `${file}:${name.text}`, file, name, statement });
  };
  for (const statement of source.statements.filter(isExported)) {
    if (isFunctionDeclaration(statement) && statement.name !== undefined && statement.body !== undefined) {
      add(statement.name, statement);
    } else if (isVariableStatement(statement)) {
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (isIdentifier(name) && initializer !== undefined && (isArrowFunction(initializer) || isFunctionExpression(initializer))) {
          add(name, statement);
        }
      }
    }
  }
  return [...found.values()];
}

const packageOf = (file: string): string => PACKAGE_FILE.exec(file)?.[1] ?? file.slice(0, file.indexOf("/"));

// Whether a reference only passes the name on: an import or export statement names it without reading it.
function passesOn(node: Node): boolean {
  for (let at = node; !isSourceFile(at); at = at.parent) {
    if (isImportDeclaration(at) || isExportDeclaration(at)) {
      return true;
    }
  }
  return false;
}

// The census row whose statement holds a contracts reference, or null for any other contracts declaration.
function enclosingRow(world: NativeWorld, node: Node, byStatement: ReadonlyMap<string, string>): string | null {
  let top = node;
  while (!(isSourceFile(top) || isSourceFile(top.parent))) {
    top = top.parent;
  }
  return byStatement.get(`${world.siteOf(top).file}:${String(top.pos)}`) ?? null;
}

// One reference's reader: a test file, a contracts declaration, or a package and, in the server, its domain.
function recordReader(
  world: NativeWorld,
  node: Node,
  { own, into, byStatement }: { readonly own: string; readonly into: Readers; readonly byStatement: ReadonlyMap<string, string> },
): void {
  const file = world.siteOf(node).file;
  if (!isProduction(file)) {
    into.tests.add(file);
  } else if (file.startsWith(CONTRACTS)) {
    const reader = enclosingRow(world, node, byStatement);
    if (reader !== own) {
      into.contracts.add(reader ?? CONTRACTS_PACKAGE);
    }
  } else {
    into.outside.add(packageOf(file));
    if (packageOf(file) === SERVER_PACKAGE) {
      into.domains.add(DOMAIN_FILE.exec(file)?.[1] ?? SERVER_PACKAGE);
    }
  }
}

function readersOf(world: NativeWorld, declared: readonly Declared[]): ReadonlyMap<string, Readers> {
  const byStatement = new Map(declared.map(({ file, statement, row }) => [`${file}:${String(statement.pos)}`, row] as const));
  const groups = world.batch(declared.map(({ name }) => world.referencedSymbolsOf(name)));
  const handles = groups.flatMap((entries, at) => entries.flatMap(({ references }) => references.map((handle) => ({ at, handle }))));
  const nodes = world.batch(handles.map(({ handle }) => handle.resolve.gen()));
  const readers = new Map(
    declared.map(({ row }) => [row, { outside: new Set<string>(), domains: new Set<string>(), tests: new Set<string>(), contracts: new Set<string>() }]),
  );
  for (const [index, { at }] of handles.entries()) {
    const node = nodes[index];
    const own = declared[at];
    const into = own === undefined ? undefined : readers.get(own.row);
    if (node !== undefined && own !== undefined && into !== undefined && !passesOn(node)) {
      recordReader(world, node, { own: own.row, into, byStatement });
    }
  }
  return readers;
}

// The domains a file speaks for: a server domain's own file, or a contracts area named after a domain folder.
function domainOfFile(file: string, domainNames: ReadonlySet<string>): string | null {
  const domain = DOMAIN_FILE.exec(file)?.[1] ?? CONTRACTS_AREA.exec(file)?.[1];
  return domain !== undefined && domainNames.has(domain) ? domain : null;
}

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
    vocabulary.set(row, [...new Set([file, ...files].flatMap((each) => domainOfFile(each, domainNames) ?? []))].toSorted());
  }
  return vocabulary;
}

// The five homes, for a function read by `packages` and, within the server, by `domains`.
function placed(packages: readonly string[], domains: readonly string[], vocabulary: readonly string[]): Placed {
  if (packages.length === 0) {
    return { home: "unread", target: [] };
  }
  if (packages.length > 1) {
    return { home: vocabulary.length > 0 || packages.includes(CONTRACTS_PACKAGE) ? "contracts" : "kit", target: [] };
  }
  const [only = ""] = packages;
  if (only === CONTRACTS_PACKAGE) {
    return { home: "contracts", target: [] };
  }
  if (only !== SERVER_PACKAGE) {
    return { home: "package", target: [only] };
  }
  if (domains.length === 1 && domains[0] !== SERVER_PACKAGE) {
    return { home: "package", target: domains };
  }
  if (vocabulary.length === 0) {
    return { home: "primitives", target: [] };
  }
  return { home: vocabulary.length === 1 ? "owner-injected" : "needs-ruling", target: vocabulary };
}

const samePlace = (a: Placed | undefined, b: Placed | undefined): boolean =>
  a !== undefined && b !== undefined && a.home === b.home && a.target.join() === b.target.join();

interface Consumers {
  readonly packages: readonly string[];
  readonly domains: readonly string[];
}

// A function's consumers once each contracts reader settles: a reader that stays keeps contracts a consumer, and a reader
// that leaves for one package, or one server domain, makes that package and domain the consumer in its place.
function consumersOf(read: Readers, homes: ReadonlyMap<string, Placed>, domainNames: ReadonlySet<string>): Consumers {
  const packages = new Set(read.outside);
  const domains = new Set(read.domains);
  for (const reader of read.contracts) {
    const theirs = homes.get(reader);
    const [target] = theirs?.target ?? [];
    if (theirs?.home !== "package" || target === undefined || target === CONTRACTS_PACKAGE) {
      packages.add(CONTRACTS_PACKAGE);
    } else if (domainNames.has(target)) {
      packages.add(SERVER_PACKAGE);
      domains.add(target);
    } else {
      packages.add(target);
    }
  }
  return { packages: [...packages].toSorted(), domains: [...domains].toSorted() };
}

function settle(
  declared: readonly Declared[],
  census: {
    readonly readers: ReadonlyMap<string, Readers>;
    readonly vocabulary: ReadonlyMap<string, readonly string[]>;
    readonly domainNames: ReadonlySet<string>;
  },
): ReadonlyMap<string, Placed> {
  const homes = new Map<string, Placed>();
  // Each round settles at least one more reader chain, so a census that has not settled after one round per row loops.
  for (let changed = true, round = 0; changed; round += 1) {
    if (round > declared.length) {
      throw new Error(`the contracts function homes did not settle after ${String(round)} rounds`);
    }
    changed = false;
    for (const { row } of declared) {
      const read = census.readers.get(row);
      if (read !== undefined) {
        const { packages, domains } = consumersOf(read, homes, census.domainNames);
        const next = placed(packages, domains, census.vocabulary.get(row) ?? []);
        if (!samePlace(homes.get(row), next)) {
          homes.set(row, next);
          changed = true;
        }
      }
    }
  }
  return homes;
}

// A one-domain function's file in that domain's substrate, named after the contracts file it leaves.
function destinationOf(file: string, { home, target }: Placed, domainNames: ReadonlySet<string>): string | null {
  const [domain] = target;
  return home === "package" && target.length === 1 && domain !== undefined && domainNames.has(domain)
    ? `${DOMAIN_ROOT}${domain}/${DOMAIN_LOGIC}/${file.slice(file.lastIndexOf("/") + 1)}`
    : null;
}

/** Census every exported contracts function over the session's merged program. */
export function functionsPass(world: NativeWorld): FunctionsCensus {
  const production = world.files.filter((source) => isProduction(world.siteOf(source).file));
  const domainNames = new Set(production.flatMap((source) => DOMAIN_FILE.exec(world.siteOf(source).file)?.[1] ?? []));
  const declared = production.filter((source) => world.siteOf(source).file.startsWith(CONTRACTS)).flatMap((source) => declaredIn(world, source));
  const readers = readersOf(world, declared);
  const vocabulary = vocabularyOf(world, declared, domainNames);
  const homes = settle(declared, { readers, vocabulary, domainNames });
  const functions = declared.map(({ row, file, name }): FunctionRow => {
    const read = readers.get(row);
    const home = homes.get(row) ?? { home: "unread", target: [] };
    const consumers = read === undefined ? { packages: [], domains: [] } : consumersOf(read, homes, domainNames);
    return {
      row,
      file,
      line: lineOf(name),
      name: name.text,
      ...consumers,
      tests: [...(read?.tests ?? [])].toSorted(),
      vocabulary: vocabulary.get(row) ?? [],
      ...home,
      to: destinationOf(file, home, domainNames),
    };
  });
  return {
    scope: `whole merged program: ${String(production.length)} production files of ${String(world.files.length)}`,
    functions,
    plan: { moves: functions.flatMap(({ row, to }) => (to === null ? [] : [{ row, to }])) },
  };
}
