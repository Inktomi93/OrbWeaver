// The reference graph of the merged program: every name resolved to its declarations, every edge typed run, type or doc,
// and every member's roles, from one walk of each judged file and the checker passes after it.
//
// - The program is the merged in-memory program over every typecheck world (worlds.ts mergedConfigText); no tsconfig file
//   holds it. A world the merge cannot hold (worlds.ts WORLDS_APART) is walked after it as its own program into the same
//   facts, over only the files the merged program does not hold. The judged population is knip's: a workspace's `project` files, a derived root, or a root-level file.
// - Our own ambient declarations are walked like code, so each global they declare is a node its uses reach; the
//   published plugin SDK's declarations are its own surface and are read as a door (plugin-surface.ts) instead.
// - A role comes from what an occurrence's syntax does (roles.ts referenceRoles); roles.ts states the escape and bump
//   rulings, and analyse.ts the test-read ruling.

import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import process from "node:process";
import type { CallExpression, InterfaceDeclaration, Node, VariableDeclaration } from "@typescript/native/ast";
import {
  isAwaitExpression,
  isCallExpression,
  isConstructSignatureDeclaration,
  isExportDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isNonNullExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isQualifiedName,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeReferenceNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  NodeFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Checker, JSDocTagInfo, Symbol as NativeSymbol, Type } from "@typescript/native/sync";
import { SignatureKind, SymbolFlags, TypeFlags } from "@typescript/native/sync";
import { GLOBAL_OBJECT_NAMES } from "../../floor/shared-facts/cast-stand-ins.ts";
import { GUEST_CALLS, PLUGIN_SDK } from "../../floor/shared-facts/plugin-surface.ts";
import type { StoreWrite } from "./boundaries.ts";
import { copiedReads } from "./boundaries.ts";
import { Constraints } from "./constraints.ts";
import type { DeclKey } from "./decl-key.ts";
import { declKeyParts } from "./decl-key.ts";
import { declaredNameOf, nodeAt } from "./declared.ts";
import { tableCalls } from "./drizzle-rows.ts";
import type { FlowSiteAsks, HeldSends } from "./flows.ts";
import { Flows, insideGlobalScope, parseUsesOf } from "./flows.ts";
import { Keys } from "./keys.ts";
import type { LibraryNames } from "./library-names.ts";
import {
  DRIZZLE_PACKAGE,
  libraryNames,
  libraryNameVisitor,
  PLATFORM,
  REACT_TYPES,
  settleLibraryNames,
  TRPC_INPUT,
  TRPC_SERVER,
  ZOD_LITERAL,
  ZOD_PACKAGE,
  ZOD_SAFE_PARSES,
} from "./library-names.ts";
import { keySources, libraryKeySet, lostSlot, NO_KEY, packagesOf } from "./lost.ts";
import type { Spellings } from "./member-links.ts";
import { MemberLinks, spellingsVisitor } from "./member-links.ts";
import { MessageDoors } from "./message-doors.ts";
import type { PropertyName } from "./native.ts";
import {
  aliasTarget,
  constituents,
  declarationKeys,
  eachDescendant,
  hasFlag,
  isPropertyName,
  NativeWorld,
  propertyNamed,
  resolvedSymbol,
  sameNode,
  sameTextIn,
  slotProperties,
  walkNodes,
} from "./native.ts";
import { parsedColumns, schemaParses } from "./parse-reads.ts";
import type { SdkSurface } from "./plugin-surface.ts";
import { sdkSurface } from "./plugin-surface.ts";
import { rawSqlWritesOf } from "./raw-sql.ts";
import { addAll, allOf, answer, keyText, shorthandValuesOf, symbolsAtOf, typesAtOf, unwrap } from "./resolve.ts";
import { READS } from "./roles.ts";
import type { RootKind, Roots } from "./roots.ts";
import { RouteParams } from "./routes.ts";
import type { ValueSelector } from "./selectors.ts";
import { DATA, stringSelectorVisitor, valueSelectors } from "./selectors.ts";
import type { ClassFacts, FileSites, GraphKey, ModuleKey, NameSite, PatternRoute, WalkSink } from "./sites.ts";
import { collectSites, moduleKey } from "./sites.ts";
import { fileSlotWritesOf, schemaInput, settleOpaqueWrites } from "./slots.ts";
import { fileSpellingsOf } from "./spellings.ts";
import type { BuildSession, ComputedLoad, DanglingDoc, GraphFacts, LibraryLanding, LostCause, LostSlot } from "./state.ts";
import { computedKeyNames, GraphState, isPrimitive } from "./state.ts";
import type { VariantAxis } from "./variants.ts";
import { Variants } from "./variants.ts";
import type { FileVisitor } from "./walk.ts";
import { nodeVisits, walkVisitors } from "./walk.ts";
import type { WhyEntry } from "./why.ts";
import { programsApart } from "./worlds.ts";

const ZOD_TYPE = "ZodType";
// The member a zod schema's type carries its parsed value's type in.
const ZOD_OUTPUT = "_output";
// A recursive generic can instantiate a fresh type at every level, which a seen-set of type ids never stops.
const OUTPUT_DEPTH = 16;
const ANY_RECEIVER: LostSlot = "any-receiver";
// The receiver a read off `any` names: the type has no alias, symbol or declaring file.
const ANY_TYPE = "any";

const CODE_FILE = /\.(?:m|c)?[jt]sx?$/u;
const DECLARATION_FILE = /\.d\.[cm]?ts$/u;
// The hooks that hand back a `[value, setter]` tuple, confirmed against React's own declarations.
const STATE_HOOKS: ReadonlySet<string> = new Set(["useState", "useReducer", "useOptimistic", "useActionState"]);
const TYPE_DECLARATIONS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.InterfaceDeclaration, SyntaxKind.TypeAliasDeclaration]);
// The declarations a qualified doc link's first name may name a type by.
const TYPE_HOMES: ReadonlySet<SyntaxKind> = new Set([...TYPE_DECLARATIONS, SyntaxKind.ClassDeclaration]);
const BANS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.UndefinedKeyword, SyntaxKind.NeverKeyword]);

// The name read off the platform's global object: `__orb` in `window.__orb`.
const globalObjectMember = (node: Node, names: LibraryNames): boolean => {
  const { parent } = node;
  return (
    isPropertyAccessExpression(parent) &&
    sameNode(parent.name, node) &&
    isIdentifier(parent.expression) &&
    GLOBAL_OBJECT_NAMES.has(parent.expression.text) &&
    names.declaredBy(parent.expression, PLATFORM)
  );
};

// Whether a property read's receiver chain passes through one of the door names at `doors`: calls, `!` and parentheses
// on the way are part of the chain.
function throughDoor(node: Node, doors: ReadonlySet<number>): boolean {
  const { parent } = node;
  if (!(isPropertyAccessExpression(parent) && sameNode(parent.name, node))) {
    return false;
  }
  let receiver: Node = parent.expression;
  while (true) {
    if (isCallExpression(receiver) || isNonNullExpression(receiver) || isParenthesizedExpression(receiver)) {
      receiver = receiver.expression;
    } else if (isPropertyAccessExpression(receiver)) {
      if (doors.has(receiver.name.pos)) {
        return true;
      }
      receiver = receiver.expression;
    } else {
      return false;
    }
  }
}

// A declaration a published or trusted file exports, kept by that file's ruling.
// A file's name sites resolved: the symbol at each, and the declarations it reaches.
interface ResolvedNames {
  readonly symbols: readonly (NativeSymbol | undefined)[];
  readonly resolved: readonly DeclKey[][];
}

const NO_NAMES: ResolvedNames = { symbols: [], resolved: [] };

// The writes a pass's answers make, run after the batch in walk order.
type Writes = () => void;

const NO_WRITES: Writes = () => undefined;

// A walked file's sites with its name sites' symbols and declarations.
interface NamedFile extends ResolvedNames {
  readonly sites: FileSites;
}

// The pass driver `#passes` hands its sub-pass owners: one request generator per item settled in one batch, then
// `apply` over each answer in item order.
type Settled = <I, T>(name: string, items: readonly I[], pass: (item: I) => APIRequestGenerator<T>, apply?: (item: I, out: T) => void) => void;

// A file's lost reads and the bare reads a library's declaration answered.
interface LostReads {
  readonly landings: readonly LibraryLanding[];
  readonly causes: readonly LostCause[];
}

// A namespace binding used whole (`typeof schema`, `f(schema)`) uses every export; `ns.member` resolves alone.
const wholeModuleUses = ({
  sites,
  symbols,
  resolved,
}: NamedFile): readonly { readonly symbol: NativeSymbol; readonly from: GraphKey; readonly type: boolean }[] =>
  sites.names.flatMap((site, at) => {
    const symbol = symbols[at];
    return symbol !== undefined && !namesAMember(site.node) && (resolved[at] ?? []).some(isModuleDecl) ? [{ symbol, from: site.from, type: site.inType }] : [];
  });

interface KeptExport {
  readonly decl: DeclKey;
  readonly kind: RootKind;
  readonly why: string;
}

// A module a `new URL("./x", import.meta.url)` names: it runs as its own entry.
interface UrlSpawn {
  readonly module: ModuleKey;
  readonly from: string;
}

/** A built graph: the state, the settled variant tables and the facts liveness needs beyond edges. */
export interface Graph {
  readonly facts: GraphFacts;
  readonly variants: readonly VariantAxis[];
  /** Every exact data-* value selector the sheets and the product strings spell, which a variant value's row names. */
  readonly variantSelectors: readonly ValueSelector[];
  /** The data-* names a member declares that a counted reader reads by attribute name (../scans/dom/dom.ts `attributeReads`). */
  readonly readAttributes: ReadonlySet<string>;
  readonly kept: readonly KeptExport[];
  readonly sdk: SdkSurface;
  readonly urlSpawns: readonly UrlSpawn[];
  readonly files: readonly string[];
}

// What one program's build yields; the tree's sheets and the SDK's texts are read once, beside the programs.
type WorldGraph = Omit<Graph, "variantSelectors" | "readAttributes" | "sdk">;

// The type a destructuring pattern's keys read: its source's, the element type for a for-of target, then down each step
// (a tuple's element by its index, else the list's element type).
function* patternSourceType(checker: Checker, route: PatternRoute): APIRequestGenerator<Type | undefined> {
  const source = yield* checker.getTypeAtLocation.gen(route.source);
  let type: Type | undefined = route.iterated ? yield* source.getNumberIndexType.gen() : source;
  for (const step of route.steps) {
    if (type === undefined) {
      return undefined;
    }
    const named: Type | undefined = yield* checker.getTypeOfPropertyOfType.gen(type, String(step));
    type = named ?? (typeof step === "number" ? yield* type.getNumberIndexType.gen() : undefined);
  }
  return type;
}

// Which of our declaration files the graph walks: all but the published SDK's (the world keeps no library's).
const walkedDeclaration = (file: string): boolean => !file.startsWith(PLUGIN_SDK);

/** The merged program the graph reads. */
export const openGraphWorld = (root: string, timing = false): NativeWorld => NativeWorld.openMerged(root, walkedDeclaration, timing);

const isModuleDecl = (key: DeclKey): boolean => declKeyParts(key).kind === SyntaxKind.SourceFile;
const isClassKey = (key: DeclKey): boolean => declKeyParts(key).kind === SyntaxKind.ClassDeclaration;

/** A class instance or value waiting for every class to be read: the slot it went into and what it resolved to. */
interface PendingClass {
  readonly slot: Type | undefined;
  readonly decls: readonly DeclKey[];
}

/** A build's graph and the roles its `--why` targets were given on the way. */
export interface BuiltGraph {
  readonly graph: Graph;
  readonly why: readonly WhyEntry[];
}

/** Build the graph of every judged file in the world under the session's options, logging how far the walk has come.
 *  The session's `visitors` ride the merged program's walk. */
export function buildGraph(
  root: string,
  world: NativeWorld,
  roots: Roots,
  { visitors = [], ...session }: BuildSession & { readonly visitors?: readonly FileVisitor[] },
): BuiltGraph {
  // the walk, the resolver and the role readers read library names from any file, so they settle before any of them
  const spellings = prePass(world);
  const state = new GraphState(root, world, roots, session);
  const configsApart = programsApart(world.worldConfigs);
  for (const config of configsApart) {
    // opened again for its walk: holding it open would keep its compiler resident through the merged walk
    using apartWorld = world.openBeside(config);
    state.includeProductModules(apartWorld);
  }
  const strings = stringSelectorVisitor();
  const merged = new Builder(state).build(judgedFiles(state), { spellings, visitors: [...visitors, strings] });
  const apart = (): readonly WorldGraph[] => configsApart.map((config) => buildApart(state, world.openBeside(config), new Set(merged.files)));
  const parts = session.phase("apart", apart);
  state.enter(world);
  const all = [merged, ...parts];
  const graph: Graph = {
    ...merged,
    sdk: sdkSurface(root, world),
    variantSelectors: valueSelectors(root, strings.done()),
    readAttributes: session.phase("dom", () => readAttributes(() => session.attributes(root, world), state)),
    variants: all.flatMap(({ variants }) => variants),
    kept: all.flatMap(({ kept }) => kept),
    urlSpawns: all.flatMap(({ urlSpawns }) => urlSpawns),
    files: all.flatMap(({ files }) => files),
  };
  return { graph, why: state.why?.entries(state.decls) ?? [] };
}

// The data-* member names a counted reader reads: the DOM pass's reader collection, asked once per name.
function readAttributes(reader: () => (name: string) => boolean, state: GraphState): ReadonlySet<string> {
  const names = new Set([...[...state.decls.values()].map(({ name }) => name), ...state.memberKeyNames.values()].filter((name) => name.startsWith(DATA)));
  return names.size === 0 ? names : new Set([...names].filter(reader()));
}

// The files a program holds that the build judges: knip's population, a module root or a root-level file.
function judgedFiles(state: GraphState): readonly string[] {
  const { roots, world } = state;
  return world.files.map((source) => world.fileOfSource(source)).filter((file) => roots.inProject(file) || roots.modules.has(file) || dirname(file) === ".");
}

// A world the merge cannot hold (worlds.ts WORLDS_APART), walked as its own program into the same facts: only the files
// the merged program does not hold, so a file both hold is walked once, in the merged program.
function buildApart(state: GraphState, opened: NativeWorld, merged: ReadonlySet<string>): WorldGraph {
  using world = opened;
  const spellings = prePass(world);
  state.enter(world);
  const graph = new Builder(state).build(
    judgedFiles(state).filter((file) => !merged.has(file)),
    { spellings, visitors: [] },
  );
  state.peak(`node rss MB after apart program ${world.config}`, Math.round(process.memoryUsage().rss / MB));
  return graph;
}

// The first walk of a program's files, syntax alone: the library-name positions, settled into the world's library names
// in one batch, and the spellings member links match. Every later step reads both, so they settle before the build's
// own walk.
function prePass(world: NativeWorld): Spellings {
  const names = libraryNameVisitor();
  const spellings = spellingsVisitor();
  walkVisitors(
    world.files.map((source) => ({ file: world.fileOfSource(source), source })),
    [names, spellings],
  );
  settleLibraryNames(world, names.done());
  return spellings.done();
}

const MB = 1e6;

// A pass that still settles one file at a time releases the answer memo after this many files, so its answers never
// grow with the tree; a pass that asks for every file in one batch releases it once, when it ends.
const RELEASE_EVERY = 64;

// The interfaces in a declaration file, namespaces included, with a construct signature that returns the named class.
function constructingInterfaces(file: Node, className: string): readonly InterfaceDeclaration[] {
  const found: InterfaceDeclaration[] = [];
  walkNodes([file], (node) => {
    if (isInterfaceDeclaration(node)) {
      const builds = node.members.some(
        (member) =>
          isConstructSignatureDeclaration(member) &&
          member.type !== undefined &&
          isTypeReferenceNode(member.type) &&
          isIdentifier(member.type.typeName) &&
          member.type.typeName.text === className,
      );
      if (builds) {
        found.push(node);
      }
      return false;
    }
    return true;
  });
  return found;
}

// A computed load's site and the argument it loads, as the source spells it.
function computedLoad(call: CallExpression, file: string): ComputedLoad {
  const source = call.getSourceFile();
  const [argument = call] = call.arguments;
  const line = source.getLineAndCharacterOfPosition(call.getStart(source)).line + 1;
  return { file, line, argument: source.text.slice(argument.getStart(source), argument.end) };
}

// Whether a parse takes a value whose type names nothing: data from outside, which the parse validates as input.
const opaqueValue = (type: Type | undefined): boolean => type !== undefined && (hasFlag(type.flags, TypeFlags.Unknown) || hasFlag(type.flags, TypeFlags.Any));

class Builder {
  readonly #state: GraphState;
  readonly #variants: Variants;
  readonly #flows: Flows;
  // Whether each asked member is a `z.literal` schema key (`#literalKey`).
  readonly #literalKeys = new Map<DeclKey, boolean>();
  readonly #keys: Keys;
  readonly #classes = new Map<DeclKey, ClassFacts>();
  readonly #doors: MessageDoors;
  readonly #routes: RouteParams;
  readonly #constraints: Constraints;
  readonly #links: MemberLinks;
  readonly #staticSideCache = new Map<number, readonly Type[]>();
  // Each walked file's binding readers, filled by its name, doc and shorthand passes and read by its binding pass; the
  // table is dropped when the walk ends.
  readonly #fileReaders = new Map<string, { readonly readers: Map<DeclKey, Set<GraphKey>>; readonly written: Set<DeclKey> }>();
  readonly #pendingSlots: PendingClass[] = [];
  readonly #pendingValues: PendingClass[] = [];
  readonly #urlSpawns: UrlSpawn[] = [];
  // Each schema-side declaration with the checked types' members it pairs with, settled once every file is walked.
  readonly #twinPartners = new Map<DeclKey, Set<DeclKey>>();
  // The qualified doc links nothing in their file's scope resolves, read through their first name's type once every
  // file's declarations are known.
  readonly #qualifiedDocs: { readonly doc: Omit<DanglingDoc, "typed">; readonly from: GraphKey }[] = [];

  constructor(state: GraphState) {
    this.#state = state;
    this.#variants = new Variants(state.session);
    this.#doors = new MessageDoors(this.#state);
    this.#flows = new Flows(this.#state, this.#doors);
    this.#routes = new RouteParams(this.#state);
    this.#constraints = new Constraints(this.#state);
    this.#keys = new Keys(this.#state);
    this.#links = new MemberLinks(this.#state, this.#flows);
  }

  /** Walk `files` into the graph and settle it. `visitors` ride the same walk over every file of the program, a file
   *  the graph does not judge included, in the program's order. */
  build(files: readonly string[], { spellings, visitors }: { readonly spellings: Spellings; readonly visitors: readonly FileVisitor[] }): WorldGraph {
    const state = this.#state;
    this.#links.spell(spellings);
    const walk = (): void => this.#walk(files, [...visitors, this.#links.visitor(new Set(files))]);
    const settle = (): readonly VariantAxis[] => {
      state.spans.pass("fixpoint.doors", () => this.#doors.settle(this.#flows));
      state.unpairedReceivers.push(...this.#doors.unpaired);
      state.spans.pass("fixpoint.classes", () => this.#settleClasses());
      state.spans.pass("fixpoint.keys", () => this.#keys.finish(this.#flows));
      this.#settleTwins();
      state.spans.pass("fixpoint.typedDocs", () => this.#typedDocs());
      this.#links.settle();
      state.spans.pass("fixpoint.flows", () => this.#flows.settle());
      settleOpaqueWrites(state, this.#variants);
      return this.#variants.finish();
    };
    state.session.phase("walk", walk);
    const variants = state.session.phase("fixpoint", settle);
    for (const line of state.spans.drain()) {
      state.session.log(line);
    }
    return { facts: state, variants, kept: this.#kept(files), urlSpawns: this.#urlSpawns, files };
  }

  #walk(files: readonly string[], visitors: readonly FileVisitor[]): void {
    const state = this.#state;
    const { world, session } = state;
    const sink = this.#sink();
    // A merged file outside the judged population (a showcase bundle, a drizzle config) still calls and reads what it
    // names, so it is walked for its uses; it declares nothing and pins nothing, so none of its own members is a row.
    const readerSink: WalkSink = { ...sink, declare: (): void => undefined, pin: (): void => undefined };
    const judged = new Set(files);
    const order = world.files.map((source) => world.fileOfSource(source));
    const began = performance.now();
    // every file's sites, and so every declaration of ours, are known before the first checker pass reads them
    const sites = state.spans.pass("collectSites", () =>
      order.flatMap((file) => this.#collect(file, judged.has(file) ? { sink, judged: true } : { sink: readerSink, judged: false }, visitors)),
    );
    this.#passes(sites);
    world.releaseAnswers();
    // every file meets every pass together, so each takes an even share of the walk's time
    const share = (performance.now() - began) / Math.max(judged.size, 1);
    for (const file of files) {
      session.profile?.file(file, share);
    }
    for (const line of state.spans.drain()) {
      session.log(line);
    }
  }

  // One file's sites, gathered through `sink`; a declaration file outside the judged population only rides the visitors.
  #collect(file: string, { sink, judged }: { readonly sink: WalkSink; readonly judged: boolean }, visitors: readonly FileVisitor[]): readonly FileSites[] {
    const state = this.#state;
    const source = state.world.source(file);
    const visit = nodeVisits(visitors, file);
    if (source === undefined) {
      return [];
    }
    if (judged || !DECLARATION_FILE.test(file)) {
      return [collectSites(source, file, sink, { product: state.product(file), visit })];
    }
    if (visit !== null) {
      eachDescendant([source], visit);
    }
    return [];
  }

  #sink(): WalkSink {
    const state = this.#state;
    return {
      keyOf: (node): DeclKey => state.resolver.keyOf(node),
      declare: (key, info): void => {
        state.decls.set(key, info);
      },
      edge: (map, from, to): void => state.edge(map, from, to),
      role: (key, role, file, at): void => state.role(key, role, file, at),
      pin: (key): void => {
        state.pins.push(key);
      },
      unseenCall: (key): void => {
        state.unseenCalls.add(key);
      },
      urlModule: (from, specifier): string | null => {
        const target = normalize(join(dirname(from), specifier));
        return CODE_FILE.test(target) && existsSync(join(state.root, target)) ? target : null;
      },
      isTable: tableCalls(state.world),
      names: libraryNames(state.world),
    };
  }

  // Every pass of the walk over every file, in the walk's pass order: a pass runs over the whole tree before the next
  // starts. A pass that asks through one batch for every file costs the rounds of its deepest chain, whatever the tree.
  #passes(all: readonly FileSites[]): void {
    const state = this.#state;
    const { spans, world } = state;
    const release = (at: number): void => {
      if ((at + 1) % RELEASE_EVERY === 0) {
        world.releaseAnswers();
      }
    };
    const each = (name: string, pass: (sites: FileSites) => void): void => {
      spans.pass(name, () => {
        for (const [at, sites] of all.entries()) {
          pass(sites);
          release(at);
        }
      });
      world.releaseAnswers();
    };
    // A pass as one request generator per item, every item in one batch, then `apply` over each answer in item order.
    // A write inside the generator must give the same facts whichever item resumes first (a set add, a count, a
    // kept-least choice); a list a fact appends to is written in `apply`, so it keeps the walk's order.
    const settled = <I, T>(name: string, items: readonly I[], pass: (item: I) => APIRequestGenerator<T>, apply?: (item: I, out: T) => void): void => {
      spans.pass(name, () => {
        const outs = state.batch(
          items.map(function* (item): APIRequestGenerator<{ readonly item: I; readonly out: T }> {
            return { item, out: yield* pass(item) };
          }),
        );
        for (const { item, out } of outs) {
          apply?.(item, out);
        }
      });
      world.releaseAnswers();
    };
    const batched = (name: string, pass: (sites: FileSites) => APIRequestGenerator<void>): void => {
      settled(name, all, pass);
    };
    // a pass whose writes append to a list or read what an earlier file's writes left: its asks batch, its writes run in
    // walk order once every file's asks are answered
    const deferred = (name: string, pass: (sites: FileSites) => APIRequestGenerator<Writes>): void => {
      settled(name, all, pass, (_, write) => {
        write();
      });
    };
    // A pass's own inputs and answers are locals of a function that returns when the pass ends: V8 keeps a dead local
    // of a running frame reachable, so one held in this frame would live until the last pass.
    this.#names(all, settled);
    batched("stores", (sites) => this.#storesOf(sites));
    batched("rawSqlWrites", (sites) => rawSqlWritesOf(state, sites.file));
    batched("fileSlotWrites", (sites) => fileSlotWritesOf(state, this.#variants, sites));
    batched("narrowingAssertions", (sites) => this.#narrowingAssertionsOf(sites));
    this.#flowPasses(all);
    deferred("variants.readTables", (sites) => this.#variants.readTablesOf(state, sites.tvCalls, sites.file));
    batched("keys.file", (sites) => this.#keys.fileOf(sites, this.#flows));
    deferred("zodTwins", (sites) => this.#zodTwinsOf(sites));
    deferred("overrides", (sites) => this.#overridesOf(sites));
    this.#flows.readyLinks();
    deferred("links.file", (sites) => this.#links.fileOf(sites.file));
    batched("parses", (sites) => this.#parsesOf(sites));
    batched("literalInputKeys", (sites) => this.#literalInputKeysOf(sites));
    batched("parameterHomes", (sites) => this.#parameterHomesOf(sites));
    deferred("memberKeyNames", (sites) => this.#memberKeyNamesOf(sites));
    deferred("hookTuples", (sites) => this.#hookTuplesOf(sites));
    deferred("docs", (sites) => this.#docsOf(sites));
    batched("shorthands", (sites) => this.#shorthandsOf(sites));
    each("bindings", (sites) => this.#bindings(sites));
    batched("patterns", (sites) => this.#patternsOf(sites));
    batched("specifiers", (sites) => this.#specifiersOf(sites));
    deferred("classFacts", (sites) => this.#classFactsOf(sites));
    batched("literals", (sites) => this.#literalsOf(sites));
    batched("tags", (sites) => this.#tagsOf(sites));
    deferred("fileSpellings", (sites) => fileSpellingsOf(state, sites));
    each("fileEdges", (sites) => this.#fileEdges(sites));
  }

  // What a file's sites hand on as they are: CSS names, modules loaded by path, and computed loads.
  #fileEdges(sites: FileSites): void {
    const state = this.#state;
    state.cssNames.push(...sites.cssNames);
    // a module a require function loads by a literal path runs as an import's does
    for (const { target, from } of sites.requiredModules) {
      state.edge("run", from, moduleKey(target));
    }
    state.computedLoads.push(...sites.computedLoads.map((call) => computedLoad(call, sites.file)));
    // a module loaded by path (a Worker, a child process) runs as its own entry, kept alive by what spawns it
    for (const { target, from } of sites.urlModules) {
      state.edge("run", from, moduleKey(target));
      this.#urlSpawns.push({ module: moduleKey(target), from: sites.file });
    }
  }

  // A Drizzle write, once its builder methods resolve to Drizzle's, writes and fills its table's columns (sites.ts holds
  // the ruling). Each key a stored literal sets writes its column at the key, and flows the reads it copies into that
  // column. A whole or spread value writes the columns of its required members at the builder method, and flows each
  // member into the same-named column, so a column read back reads the member and an optional member is written where
  // the value that sets it is built.
  *#storesOf(sites: FileSites): APIRequestGenerator<void> {
    if (sites.stores.length === 0) {
      return;
    }
    const state = this.#state;
    const { world } = state;
    const symbols = yield* symbolsAtOf(
      world,
      sites.stores.flatMap(({ at, opener }) => [at, opener]),
    );
    const drizzle = yield* world.fromPackageOf(
      symbols.map((symbol) => symbol?.declarations ?? []),
      DRIZZLE_PACKAGE,
    );
    const stores = sites.stores.filter((_, x) => drizzle[2 * x] === true && drizzle[2 * x + 1] === true);
    const tables = yield* typesAtOf(
      world,
      stores.map(({ table }) => table),
    );
    const { keys, wholes } = storedParts(stores);
    const keyColumns = yield* state.declarationsOf(yield* allOf(keys.map(({ at, name }) => columnOf(world.checker, tables[at], name.text))));
    const copies = keys.flatMap(({ reads }, y) => reads.map((read) => ({ y, read })));
    const sources = yield* state.declarationsOf(
      yield* symbolsAtOf(
        world,
        copies.map(({ read }) => read),
      ),
    );
    const values = yield* typesAtOf(
      world,
      wholes.map(({ value }) => value),
    );
    const found = yield* allOf(wholes.map(({ at }, y) => storedMembers(state, tables[at], values[y])));
    const members = wholes.flatMap(({ method }, y) => (found[y] ?? []).map((pair) => ({ ...pair, method })));
    const memberKeys = yield* state.declarationsOf(members.map(({ member }) => member));
    const memberColumns = yield* state.declarationsOf(members.map(({ column }) => column));
    const pairs = [
      ...copies.map(({ y }, x) => ({ columns: keyColumns[y] ?? [], sources: sources[x] ?? [] })),
      ...members.map((_, y) => ({ columns: memberColumns[y] ?? [], sources: memberKeys[y] ?? [] })),
    ];
    const written = [
      ...keys.map(({ name }, y) => ({ columns: keyColumns[y] ?? [], at: name.pos })),
      ...members.flatMap(({ member, method }, y) => (hasFlag(member.flags, SymbolFlags.Optional) ? [] : [{ columns: memberColumns[y] ?? [], at: method.pos }])),
    ];
    for (const { columns, at } of written) {
      state.roleAll(columns, "write", sites.file, at);
    }
    for (const pair of pairs) {
      for (const column of pair.columns) {
        for (const source of pair.sources) {
          state.columnFlow(column, source);
        }
      }
    }
    state.count("drizzle stores", stores.length);
  }

  // Every file's flow sites are asked together, then every file's pairs link together, level by level.
  #flowPasses(all: readonly FileSites[]): void {
    const state = this.#state;
    const flowSites = state.spans.pass("flowSites", () => state.batch(all.map((file) => this.#flowSitesOf(file))));
    state.spans.pass("flows.files", () => this.#flows.files(flowSites));
    state.world.releaseAnswers();
  }

  // Every file's name sites: their symbols and declarations settle together, one round per hop for the whole tree, then
  // each sub-pass settles across the whole tree before the next starts.
  #names(all: readonly FileSites[], settled: Settled): void {
    const state = this.#state;
    const named = state.spans.pass("resolvedNames", () => state.batch(all.map((sites) => this.#resolvedNames(sites))));
    state.world.releaseAnswers();
    const files: readonly NamedFile[] = all.map((sites, at) => ({ sites, ...(named[at] ?? NO_NAMES) }));
    for (const { sites, resolved } of files) {
      for (const [at, site] of sites.names.entries()) {
        this.#use(site, resolved[at] ?? [], sites.file);
      }
    }
    const guests = state.batch([guestCallTypesOf(state)])[0] ?? [];
    const ties: GuestTie[] = [];
    settled(
      "names.guestCalls",
      files,
      (file) => this.#guestCallsOf(file, guests),
      (_, found) => ties.push(...found),
    );
    state.untiedGuestCalls.push(...(state.batch([untiedCalls(guests, ties)])[0] ?? []));
    settled("names.doorReads", files, (file) => this.#doorReadsOf(file));
    settled("names.bindingReads", files, (file) => this.#bindingReadsOf(file));
    settled("names.doors.file", files, ({ sites, symbols, resolved }) => this.#doors.fileOf(sites, symbols, resolved));
    this.#doors.orderSites();
    settled(
      "names.routes.file",
      files,
      ({ sites }) => this.#routes.fileOf(sites.routeCalls, sites.file),
      (_, unread) => state.unreadRouteParams.push(...unread),
    );
    settled(
      "names.constraints.file",
      files,
      ({ sites }) => this.#constraints.fileOf(sites, sites.file),
      (_, checks) => state.checks.push(...checks),
    );
    this.#flows.readyLinks();
    settled("names.inferredPairs", files, ({ sites }) => this.#inferredPairsOf(sites));
    settled(
      "names.bareReads",
      files,
      (file) => this.#lostReadsOf(file),
      (_, { landings, causes }) => {
        state.libraryLandings.push(...landings);
        state.lostReads.push(...causes.map(({ read }) => read));
        state.lostCauses.push(...causes);
      },
    );
    settled("names.wholeModule", files, (file) => this.#wholeModuleOf(wholeModuleUses(file)));
    settled(
      "names.classValues",
      files,
      (file) => this.#classValuesOf(file),
      (_, pending) => this.#pendingValues.push(...pending),
    );
  }

  // A guest calls the published host functions by name from outside the tree, so a handler a typed binding ties to a
  // guest call runs from the guest-call module: a record keyed by a guest call type holds a handler under every call,
  // and a literal whose string sits in a guest call type's slot names the call the functions beside it handle. Only
  // the binding's type ties a handler, never a name's text.
  *#guestCallsOf({ sites, resolved }: NamedFile, guests: readonly GuestType[]): APIRequestGenerator<readonly GuestTie[]> {
    const state = this.#state;
    const { checker } = state.world;
    if (guests.length === 0 || sites.keyedRecords.length + sites.callSpecs.length === 0) {
      return [];
    }
    const guestRoot = moduleKey(GUEST_CALLS.file);
    const keys = yield* allOf(sites.keyedRecords.map(({ key }) => checker.getTypeFromTypeNode.gen(key)));
    const refs = yield* allOf(sites.callSpecs.map(({ ref }) => checker.getContextualType.gen(ref)));
    const keyGuests = keys.map((type) => guestOf(guests, type));
    const refGuests = refs.map((type) => guestOf(guests, type));
    const ties: GuestTie[] = [];
    for (const [at, { holder }] of sites.keyedRecords.entries()) {
      const guest = keyGuests[at];
      if (guest !== null && guest !== undefined) {
        state.edge("run", guestRoot, holder);
        state.guestHandled.add(holder);
        ties.push({ ...guest, call: null });
      }
    }
    for (const [at, { ref, handlers }] of sites.callSpecs.entries()) {
      const guest = refGuests[at];
      if (guest !== null && guest !== undefined) {
        this.#runFromGuest({ sites, resolved }, handlers);
        ties.push({ ...guest, call: ref.text });
      }
    }
    return ties;
  }

  // Every declaration a name inside the handlers resolves to runs from the guest-call module.
  #runFromGuest({ sites, resolved }: Pick<NamedFile, "sites" | "resolved">, handlers: readonly Node[]): void {
    const guestRoot = moduleKey(GUEST_CALLS.file);
    for (const [at, site] of sites.names.entries()) {
      if (!site.inType && handlers.some((handler) => handler.pos <= site.node.pos && site.node.end <= handler.end)) {
        for (const decl of resolved[at] ?? []) {
          this.#state.edge("run", guestRoot, decl);
          this.#state.guestHandled.add(decl);
        }
      }
    }
  }

  // A value an inferred type argument is bound from flows into the constraint, linked in the file's own scope.
  *#inferredPairsOf(sites: FileSites): APIRequestGenerator<void> {
    yield* this.#flows.linkFileOf(yield* this.#constraints.inferredPairsOf(sites.inferredCalls), sites.file);
  }

  // A class handed on as a value, with the slot its contextual type gives it, settled once every file is walked.
  *#classValuesOf({ sites, resolved }: NamedFile): APIRequestGenerator<readonly PendingClass[]> {
    const classValues = sites.names.flatMap(({ node, handed }, at) =>
      handed && isIdentifier(node) && (resolved[at] ?? []).some(isClassKey) ? [{ node, decls: (resolved[at] ?? []).filter(isClassKey) }] : [],
    );
    const slots = yield* this.#state.contextualTypesOf(classValues.map(({ node }) => node));
    return classValues.map(({ decls }, at) => ({ slot: slots[at], decls }));
  }

  *#flowSitesOf(sites: FileSites): APIRequestGenerator<{ readonly sites: FileSites; readonly held: HeldSends; readonly flowSites: FlowSiteAsks }> {
    const held = this.#doors.held(sites.file);
    return { sites, held, flowSites: yield* this.#flows.flowSites(sites, held.node) };
  }

  *#resolvedNames(sites: FileSites): APIRequestGenerator<ResolvedNames> {
    const symbols = yield* symbolsAtOf(
      this.#state.world,
      sites.names.map(({ node }) => node),
    );
    return { symbols, resolved: yield* this.#state.declarationsOf(symbols) };
  }

  // Who reads each of the file's bindings: a name that is not the binding's own and does more than write, in a type
  // position too. A use of an import resolves past it to what it imports, so a name spelled as one of the file's
  // imports, or a shorthand that is, asks the checker again for the symbol before its alias is followed.
  *#bindingReadsOf({ sites, resolved }: NamedFile): APIRequestGenerator<void> {
    const state = this.#state;
    const { checker } = state.world;
    const imported = new Set(sites.bindings.flatMap(({ kind, name }) => (kind === "import" ? [name] : [])));
    const asked = sites.names.flatMap((site, at) => (!site.declares && imported.has(nameText(site.node)) ? [{ site, at }] : []));
    const shorthands = sites.shorthands.filter(({ node }) => imported.has(nameText(node.name)));
    // a doc comment's link reads an import binding it names, as tsc counts it
    const docs = sites.docNames.filter(({ node }) => imported.has(nameText(node)));
    const aliasKeys = yield* allOf(
      [
        ...asked.map(({ site }) => checker.getSymbolAtLocation.gen(site.node)),
        ...shorthands.map(({ node }) => checker.getShorthandAssignmentValueSymbol.gen(node)),
        ...docs.map(({ node }) => checker.getSymbolAtLocation.gen(node)),
      ].map(function* (ask): APIRequestGenerator<readonly DeclKey[]> {
        const symbol = yield* ask;
        if (symbol === undefined || !hasFlag(symbol.flags, SymbolFlags.Alias)) {
          return [];
        }
        return (yield* allOf(symbol.declarations.map((handle) => state.resolver.handleKey(handle)))).flatMap((key) => (key === null ? [] : [key]));
      }),
    );
    const aliasOf = new Map(asked.map(({ at }, y) => [at, aliasKeys[y] ?? []]));
    const { readers, written } = nameReaders(sites.names, (at) => [...(resolved[at] ?? []), ...(aliasOf.get(at) ?? [])]);
    for (const [y, { from }] of [...shorthands, ...docs].entries()) {
      for (const key of aliasKeys[asked.length + y] ?? []) {
        addAll(readers, key, [from]);
      }
    }
    this.#fileReaders.set(sites.file, { readers, written });
  }

  // The binding readers of a walked file, which its name pass records first.
  #readersOf(file: string): { readonly readers: Map<DeclKey, Set<GraphKey>>; readonly written: Set<DeclKey> } {
    return this.#fileReaders.getOrInsert(file, { readers: new Map(), written: new Set() });
  }

  // Each binding the file declares, with its readers: a shorthand `{ x }` reads x too, and an export specifier the name.
  // This pass is the readers' last reader, so the file's table goes with it.
  #bindings(sites: FileSites): void {
    const { readers, written } = this.#readersOf(sites.file);
    this.#fileReaders.delete(sites.file);
    for (const binding of sites.bindings) {
      const exported = binding.kind !== "parameter" && sites.exportedLocals.has(binding.name);
      this.#state.bindings.push({
        ...binding,
        file: sites.file,
        readers: exported ? [moduleKey(sites.file)] : [...(readers.get(binding.key) ?? [])],
        written: written.has(binding.key),
      });
    }
  }

  // A read whose receiver chain passes through a global our own `declare global` declares, read off a global object
  // (`window.__orb.x`), reaches its member through the dev-bridge door. A read of the same member off an imported value
  // is no door read.
  *#doorReadsOf({ sites, symbols, resolved }: NamedFile): APIRequestGenerator<void> {
    const state = this.#state;
    const names = libraryNames(state.world);
    const asks = sites.names.flatMap(({ node }, at) =>
      globalObjectMember(node, names)
        ? (symbols[at]?.declarations ?? []).filter((handle) => state.resolver.ours(handle)).map((handle) => ({ node, handle }))
        : [],
    );
    const declared = yield* allOf(asks.map(({ handle }) => handle.resolve.gen()));
    const doors = new Set(asks.flatMap(({ node }, y) => (insideGlobalScope(declared[y]) ? [node.pos] : [])));
    if (doors.size === 0) {
      return;
    }
    for (const [at, site] of sites.names.entries()) {
      if (site.roles.some((role) => READS.has(role)) && throughDoor(site.node, doors)) {
        state.doorRead(resolved[at] ?? [], sites.file);
      }
    }
  }

  #use(site: NameSite, decls: readonly DeclKey[], file: string): void {
    for (const decl of decls) {
      this.#state.edge(site.inType ? "typ" : "run", site.from, decl);
      if (site.loads) {
        this.#state.edge("run", moduleKey(file), decl);
      }
      for (const role of site.roles) {
        this.#state.role(decl, role, file, site.node.pos);
      }
    }
  }

  // A file's lost reads and the bare reads a library answered, for the caller to record in walk order.
  *#lostReadsOf(file: NamedFile): APIRequestGenerator<LostReads> {
    const bare = yield* this.#bareReadsOf(file);
    return { landings: bare.landings, causes: [...bare.causes, ...(yield* this.#anyReceiverReadsOf(file))] };
  }

  // A property read the checker answers with a declaration-less member: its receiver's type is walked back to the
  // origin; a read the type walk loses is asked of the receiver's declaration syntax; what has no home by design is
  // counted apart, and what is left is a lost read.
  *#bareReadsOf({ sites, symbols, resolved }: NamedFile): APIRequestGenerator<LostReads> {
    const state = this.#state;
    const bare = sites.names.flatMap((site, at) => {
      const { parent } = site.node;
      const symbol = symbols[at];
      return symbol !== undefined && (resolved[at]?.length ?? 0) === 0 && isPropertyAccessExpression(parent) && sameNode(parent.name, site.node)
        ? [{ site, receiver: parent.expression, symbol }]
        : [];
    });
    const types = yield* typesAtOf(
      state.world,
      bare.map(({ receiver }) => receiver),
    );
    const asks = bare.flatMap((item, at) => {
      const type = types[at];
      return type === undefined ? [] : [{ ...item, type, name: nameText(item.site.node) }];
    });
    const walks = yield* state.originsOf(asks);
    const lost = asks.flatMap((entry, at) => ((walks[at]?.decls.length ?? 0) > 0 ? [] : [{ ...entry, at }]));
    for (const [at, entry] of asks.entries()) {
      this.#use(entry.site, walks[at]?.decls ?? [], sites.file);
    }
    const annotated = yield* allOf(lost.map(({ receiver, name }) => state.resolver.annotationOrigin(receiver, name)));
    const still = lost.filter(({ site, at }, y) => {
      const decls = annotated[y]?.decls ?? [];
      this.#use(site, decls, sites.file);
      if (decls.length > 0) {
        state.count("origin recovered through a receiver's declaration");
      }
      return decls.length === 0 && walks[at]?.end !== "library" && annotated[y]?.end !== "library";
    });
    const landed = lost.flatMap(({ site, at }, y) => {
      const walk = (annotated[y]?.decls.length ?? 0) === 0 ? [walks[at], annotated[y]].find((candidate) => candidate?.end === "library") : undefined;
      return walk === undefined ? [] : [{ site, stops: walk.stops }];
    });
    const stoppedAt = yield* allOf(landed.map(({ stops }) => packagesOf(state.world, stops)));
    const keyed = yield* allOf(still.map(({ symbol, type }) => libraryKeySet(state.world, symbol, type)));
    const landing = (site: NameSite, packages: readonly string[]): LibraryLanding => ({
      where: `${sites.file}:${String(sites.lineOf(site.node))}`,
      member: nameText(site.node),
      packages,
    });
    const landings = [
      ...landed.map(({ site }, y) => landing(site, stoppedAt[y] ?? [])),
      ...still.flatMap(({ site }, y) => ((keyed[y]?.length ?? 0) > 0 ? [landing(site, keyed[y] ?? [])] : [])),
    ];
    const unkeyed = still.filter((_, y) => (keyed[y]?.length ?? 0) === 0);
    const reasons = yield* allOf(unkeyed.map(({ type, name, symbol }) => state.resolver.unbackedReason(type, name, symbol)));
    const unplaced = unkeyed.filter((_, y) => reasons[y] === null || reasons[y] === undefined);
    for (const reason of reasons) {
      if (reason !== null) {
        state.count(`no home by design: ${reason}`);
      }
    }
    return { landings, causes: yield* this.#lostCausesOf(sites, unplaced) };
  }

  // Each lost read with its key's source, one key-source walk per receiver type carrying every name lost on it, and the
  // slot it lands in.
  *#lostCausesOf(
    sites: FileSites,
    unplaced: readonly { readonly site: NameSite; readonly symbol: NativeSymbol; readonly type: Type; readonly name: string }[],
  ): APIRequestGenerator<readonly LostCause[]> {
    const state = this.#state;
    const byType = [...Map.groupBy(unplaced, ({ type }) => type.id).values()].flatMap((reads) =>
      reads[0] === undefined ? [] : [{ type: reads[0].type, reads }],
    );
    const found = yield* allOf(byType.map(({ type, reads }) => keySources(state, type, [...new Set(reads.map(({ name }) => name))])));
    const keys = new Map(byType.flatMap(({ reads }, at) => reads.map(({ site, name }) => [site, found[at]?.get(name) ?? NO_KEY] as const)));
    const slotted = yield* allOf(
      unplaced.map(function* (read): APIRequestGenerator<{
        readonly read: (typeof unplaced)[number];
        readonly slot: Pick<LostCause, "slot" | "detail" | "receiver">;
      }> {
        return { read, slot: yield* lostSlot(state.world, read.symbol, read.type) };
      }),
    );
    return slotted.map(({ read: { site, name }, slot }) => ({
      read: `${sites.file}:${String(site.node.pos)} .${name}`,
      where: `${sites.file}:${String(sites.lineOf(site.node))}`,
      ...(keys.get(site) ?? NO_KEY),
      ...slot,
    }));
  }

  // A property read off a receiver typed `any` names no member, so no step places it: it is a lost read whose key is its
  // name alone, and a member of that name anywhere could be what it reads. A write through `any` is not listed.
  *#anyReceiverReadsOf({ sites, symbols }: NamedFile): APIRequestGenerator<readonly LostCause[]> {
    const reads = sites.names.flatMap((site, at) => {
      const { parent } = site.node;
      return symbols[at] === undefined &&
        !site.inType &&
        site.roles.some((role) => READS.has(role)) &&
        isPropertyAccessExpression(parent) &&
        sameNode(parent.name, site.node)
        ? [{ site, receiver: parent.expression }]
        : [];
    });
    const types = yield* typesAtOf(
      this.#state.world,
      reads.map(({ receiver }) => receiver),
    );
    return reads.flatMap(({ site }, at) => {
      const type = types[at];
      return type !== undefined && hasFlag(type.flags, TypeFlags.Any)
        ? [
            {
              read: `${sites.file}:${String(site.node.pos)} .${nameText(site.node)}`,
              where: `${sites.file}:${String(sites.lineOf(site.node))}`,
              ...NO_KEY,
              slot: ANY_RECEIVER,
              detail: null,
              receiver: ANY_TYPE,
            },
          ]
        : [];
    });
  }

  // A module used whole: every value export it has is used. A type export is only ever named on its own
  // (`schema.Row`), so it stays judged by its own uses.
  *#wholeModuleOf(uses: readonly { readonly symbol: NativeSymbol; readonly from: GraphKey; readonly type: boolean }[]): APIRequestGenerator<void> {
    const state = this.#state;
    const exports = yield* allOf(uses.map(({ symbol }) => state.world.checker.getExportsOfModule.gen(symbol)));
    const flat = uses.flatMap((use, x) => (exports[x] ?? []).map((symbol) => ({ symbol, use })));
    const decls = yield* state.declarationsOf(flat.map(({ symbol }) => symbol));
    for (const [y, { use }] of flat.entries()) {
      for (const decl of (decls[y] ?? []).filter((key) => !TYPE_DECLARATIONS.has(declKeyParts(key).kind))) {
        state.edge(use.type ? "typ" : "run", use.from, decl);
      }
    }
    state.count("whole-module uses", uses.length);
  }

  // `z.strictObject({ … }) satisfies z.ZodType<T>`: the schema's keys are T's members, one member each. The twin holds
  // where the reference means zod's own ZodType, imports and renames followed; a local type of that name twins nothing.
  // A schema checked so (by `satisfies`, an annotated binding or a declared return) holds its output to T at every
  // depth: each member its output declares pairs with the same-named member of T at the same path, so a member a
  // transform's annotation spells is T's member, and the check breaks when either is deleted (`#settleTwins`).
  *#zodTwinsOf(sites: FileSites): APIRequestGenerator<Writes> {
    const state = this.#state;
    if (state.session.options.ablate.has("zod-twins") || sites.zodChecks.length === 0) {
      return NO_WRITES;
    }
    const twins = yield* this.#zodTypesOf(sites.zodTwins);
    const shapes = yield* typesAtOf(
      state.world,
      twins.map(({ shape }) => shape),
    );
    const asks = twins.flatMap(({ keys }, at) => {
      const type = shapes[at];
      return type === undefined ? [] : keys.map((key) => ({ type, name: key.name, decl: key.decl }));
    });
    const members = yield* state.slotMembersOf(asks);
    const checks = yield* this.#zodTypesOf(sites.zodChecks);
    const declared = yield* typesAtOf(
      state.world,
      checks.map(({ shape }) => shape),
    );
    const schemas = yield* typesAtOf(
      state.world,
      checks.map(({ schema }) => schema),
    );
    const pairs = yield* allOf(
      checks.map((_, at) => {
        const [schema, type] = [schemas[at], declared[at]];
        return schema === undefined || type === undefined ? answer([]) : this.#outputPairs(schema, type);
      }),
    );
    const flat = pairs.flat();
    const outputs = yield* state.declarationsOf(flat.map(([output]) => output));
    const targets = yield* state.declarationsOf(flat.map(([, target]) => target));
    // A declaration the walk pairs with itself sits where the declared type is the schema's own output (`z.infer` of
    // it): nothing there is checked, and the union cross product would pair one option's key with a sibling's.
    const own = new Set(outputs.flatMap((output, y) => output.filter((decl) => targets[y]?.includes(decl) === true)));
    const paired = [
      ...asks.flatMap(({ decl }, y) => (members[y] ?? []).map((member) => [decl, member] as const)),
      ...outputs.flatMap((output, y) =>
        output
          .filter((decl) => state.decls.has(decl) && !own.has(decl))
          .flatMap((from) => (targets[y] ?? []).filter((decl) => decl !== from && state.decls.has(decl)).map((to) => [from, to] as const)),
      ),
    ];
    return (): void => {
      for (const [schema, member] of paired) {
        this.#pair(schema, member);
      }
    };
  }

  // The sites whose checked reference means zod's own ZodType, imports and renames followed.
  *#zodTypesOf<T extends { readonly type: Node }>(sites: readonly T[]): APIRequestGenerator<readonly T[]> {
    const { world } = this.#state;
    const named = yield* symbolsAtOf(
      world,
      sites.map(({ type }) => type),
    );
    const meant = yield* allOf(named.map((symbol) => aliasTarget(world.checker, symbol)));
    const zod = yield* world.fromPackageOf(
      meant.map((symbol) => (symbol?.name === ZOD_TYPE ? symbol.declarations : [])),
      ZOD_PACKAGE,
    );
    return sites.filter((_, at) => zod[at] === true);
  }

  #pair(schema: DeclKey, member: DeclKey): void {
    const partners = this.#twinPartners.get(schema) ?? new Set<DeclKey>();
    partners.add(member);
    this.#twinPartners.set(schema, partners);
  }

  // A schema declaration with one partner is that member: a twin, carrying reads both ways. One a check holds to several
  // members (a sub-schema reused under two keys, a union output's key under each arm of T) only passes its own reads to
  // each, as a `satisfies` check does: a twin there would carry one member's read through it to another, and a delete of
  // that other member still compiles.
  #settleTwins(): void {
    const state = this.#state;
    for (const [schema, partners] of this.#twinPartners) {
      for (const member of partners) {
        if (partners.size === 1) {
          state.twins.push([schema, member]);
        } else {
          state.checks.push([schema, member]);
        }
      }
    }
    this.#twinPartners.clear();
  }

  // A checked schema's output members beside the declared type's same-named members, at every depth: through null and
  // undefined, a list's elements, a record's index values, a library generic's type arguments (a `z.map` output's
  // `Map<K, V>`) and each union arm of the declared type.
  *#outputPairs(schema: Type, declared: Type): APIRequestGenerator<readonly (readonly [NativeSymbol, NativeSymbol])[]> {
    const state = this.#state;
    const { checker } = state.world;
    // zod declares `_output`: a library member, so no resolver lookup
    const output = yield* checker.getPropertyOfType.gen(schema, ZOD_OUTPUT);
    if (output === undefined) {
      return [];
    }
    const out: (readonly [NativeSymbol, NativeSymbol])[] = [];
    const seen = new Set<string>();
    // the values a list's or a record's index signature or a library generic's type arguments hold, beside the declared type's
    const heldValues = function* (from: Type, to: Type): APIRequestGenerator<readonly (readonly [Type, Type])[]> {
      const pairs: (readonly [Type, Type])[] = [];
      const fromIndexes = yield* checker.getIndexInfosOfType.gen(from);
      for (const info of yield* checker.getIndexInfosOfType.gen(to)) {
        const match = fromIndexes.find(({ keyType }) => keyType.id === info.keyType.id);
        if (match !== undefined) {
          pairs.push([match.valueType, info.valueType]);
        }
      }
      if (from.isTypeReference() && to.isTypeReference()) {
        const [fromTarget, toTarget] = [yield* from.getTarget.gen(), yield* to.getTarget.gen()];
        const symbol = yield* toTarget.getSymbol.gen();
        if (fromTarget.id === toTarget.id && symbol !== undefined && !symbol.declarations.some((handle) => state.resolver.ours(handle))) {
          const [fromArguments, toArguments] = [yield* checker.getTypeArguments.gen(from), yield* checker.getTypeArguments.gen(to)];
          pairs.push(...toArguments.flatMap((argument, at) => (fromArguments[at] === undefined ? [] : [[fromArguments[at], argument] as const])));
        }
      }
      return pairs;
    };
    const walk = function* (value: Type, target: Type, depth: number): APIRequestGenerator<void> {
      const [from, to] = [yield* checker.getNonNullableType.gen(value), yield* checker.getNonNullableType.gen(target)];
      const pair = `${String(from.id)}>${String(to.id)}`;
      if (depth > OUTPUT_DEPTH || seen.has(pair) || isPrimitive(to)) {
        return;
      }
      seen.add(pair);
      for (const [fromHeld, toHeld] of yield* heldValues(from, to)) {
        yield* walk(fromHeld, toHeld, depth + 1);
      }
      // a list holds its elements and nothing of ours beside them
      if ((yield* checker.isArrayLikeType.gen(from)) && (yield* checker.isArrayLikeType.gen(to))) {
        return;
      }
      for (const member of yield* state.membersOf(to)) {
        for (const filled of yield* slotProperties(state.world.checker, from, member.name)) {
          out.push([filled, member]);
          yield* walk(yield* checker.getTypeOfSymbol.gen(filled), yield* checker.getTypeOfSymbol.gen(member), depth + 1);
        }
      }
    };
    yield* walk(yield* checker.getTypeOfSymbol.gen(output), declared, 0);
    return out;
  }

  // `interface Leaf extends Base { readonly title: string }`, or `Base & { readonly title: Title }`: a member that
  // redeclares a member of an extended or intersected type holds the same field, so the analysis carries a read of
  // either to the other (analyse.ts roleLinks). A ban over the rest of a type's keys, `{ [K in Exclude<keyof Wire, "f">]?:
  // never }`, links nothing: it says the value lacks those keys, never that the value came from the type.
  *#overridesOf(sites: FileSites): APIRequestGenerator<Writes> {
    const state = this.#state;
    const own = (members: readonly Node[]): readonly { readonly name: string; readonly key: DeclKey }[] =>
      members.flatMap((member) => {
        const name = isPropertySignatureDeclaration(member) ? keyText(member.name) : undefined;
        return name === undefined ? [] : [{ name, key: state.resolver.keyOf(member) }];
      });
    const asks = [
      ...sites.extendingInterfaces.flatMap((node) => {
        const members = own(node.members);
        return (node.heritageClauses ?? []).flatMap((clause) => clause.types.flatMap((base) => members.map((member) => ({ ...member, base }))));
      }),
      ...sites.intersectedLiterals.flatMap(({ literal, others }) => {
        // a ban, `when?: undefined`, holds no field of the type it intersects: it refuses the key
        const members = own(
          literal.members.filter((member) => !(isPropertySignatureDeclaration(member) && member.type !== undefined && BANS.has(member.type.kind))),
        );
        return others.flatMap((base) => members.map((member) => ({ ...member, base })));
      }),
    ];
    const bases = yield* typesAtOf(
      state.world,
      asks.map(({ base }) => base),
    );
    const { decls } = yield* namedDeclarationsOf(
      state,
      asks.map(({ name }, at) => ({ type: bases[at], name })),
    );
    const shared = yield* this.#sharedBasesOf(sites);
    return (): void => {
      for (const [at, { key }] of asks.entries()) {
        for (const base of (decls[at] ?? []).filter((decl) => decl !== key && state.decls.has(decl))) {
          state.overrides.push([key, base]);
        }
      }
      shared();
    };
  }

  // `interface Detail extends Authored, Resolved`, both declaring `name`: the checker resolves `detail.name` to one
  // base's declaration, yet a Detail value holds both, so a read of either reads the other, as a redeclared member's does.
  *#sharedBasesOf(sites: FileSites): APIRequestGenerator<Writes> {
    const state = this.#state;
    const joins = sites.extendingInterfaces
      .map((node) => (node.heritageClauses ?? []).flatMap((clause) => [...clause.types]))
      .filter((bases) => bases.length > 1);
    if (joins.length === 0) {
      return NO_WRITES;
    }
    const types = yield* typesAtOf(state.world, joins.flat());
    const members = yield* allOf(types.map((type) => state.membersOf(type)));
    const keys = yield* state.declarationsOf(members.flat());
    return (): void => {
      let next = 0;
      const declared = members.map((list) => list.map((member) => ({ name: member.name, keys: keys[next++] ?? [] })));
      let base = 0;
      for (const bases of joins) {
        const byName = Map.groupBy(declared.slice(base, base + bases.length).flat(), ({ name }) => name);
        base += bases.length;
        for (const [first, ...others] of byName.values()) {
          for (const a of (first?.keys ?? []).filter((key) => state.decls.has(key))) {
            for (const b of others.flatMap((other) => other.keys).filter((key) => key !== a && state.decls.has(key))) {
              state.overrides.push([a, b]);
            }
          }
        }
      }
    };
  }

  // A zod parse of a Drizzle row copies out the columns its output names, so it reads them at the parse method.
  *#parsesOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const parses = schemaParses(state.world, sites.parses);
    const columns = yield* allOf(parses.map((call) => parsedColumns(state.world, call)));
    const read = yield* allOf(columns.map((symbols) => state.declarationsOf(symbols)));
    for (const [y, call] of parses.entries()) {
      state.roleAll((read[y] ?? []).flat(), "read", sites.file, call.expression.end);
    }
  }

  // A `z.literal` key of a schema that validates input is read where the validation runs: the parse compares the value
  // with the literal. Input validation is a tRPC procedure's `.input(schema)` or a zod parse of an opaque value; a
  // literal key of a schema that only describes output keeps the receiver-read rule.
  *#literalInputKeysOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const names = libraryNames(state.world);
    const parses = schemaParses(state.world, sites.parses).filter((call) => call.arguments[0] !== undefined);
    const handed = yield* typesAtOf(
      state.world,
      parses.map((call) => call.arguments[0] ?? call),
    );
    // a parse whose answer the site never takes compares nothing anyone acts on, as the validator rule holds
    const uses = yield* parseUsesOf(
      state,
      parses.map((call) => ({ call, safe: isPropertyAccessExpression(call.expression) && ZOD_SAFE_PARSES.has(call.expression.name.text) })),
    );
    const inputs = sites.inferredCalls.filter(
      (call) => isPropertyAccessExpression(call.expression) && call.expression.name.text === TRPC_INPUT && names.declaredBy(call.expression.name, TRPC_SERVER),
    );
    const asks = [
      ...parses.flatMap((call, at) =>
        opaqueValue(handed[at]) && uses[at] !== "none" && isPropertyAccessExpression(call.expression)
          ? [{ schema: call.expression.expression, at: call.expression.end }]
          : [],
      ),
      ...inputs.flatMap((call) => (call.arguments[0] === undefined ? [] : [{ schema: call.arguments[0], at: call.expression.end }])),
    ];
    const schemas = yield* typesAtOf(
      state.world,
      asks.map(({ schema }) => schema),
    );
    const validated = yield* allOf(schemas.map((schema) => schemaInput(state, schema)));
    const members = yield* allOf(validated.map((input) => (input === undefined ? answer<readonly DeclKey[]>([]) : this.#flows.deepMembersOf(input, false))));
    for (const [y, { at }] of asks.entries()) {
      state.roleAll(
        (members[y] ?? []).filter((key) => this.#literalKey(key, names)),
        "read",
        sites.file,
        at,
      );
    }
  }

  // An assertion that narrows a value of ours, `node as { items?: Schema }`, holds the operand as the asserted type, as a
  // type predicate does: a read through the assertion's own value, `(x as T).a.b`, or through a `const` bound to it or
  // destructured from it, reads the operand's members of the same names, at each depth. A read of the asserted type
  // anywhere else reads another value, so it credits nothing here. Only a narrowing pairs: the asserted type must be
  // assignable to the operand's, so a widening or sideways cast pairs nothing. The operand is the assertion's own, so
  // `x as unknown as T` pairs `T` with `unknown`, which has no members. A `satisfies` checks a value and pairs through
  // `#checkedPairs` instead.
  *#narrowingAssertionsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const { checker } = state.world;
    const { assertions } = sites;
    if (assertions.length === 0) {
      return;
    }
    const asserted = yield* typesAtOf(state.world, assertions);
    const operands = yield* typesAtOf(
      state.world,
      assertions.map(({ expression }) => expression),
    );
    const candidates = assertions.flatMap((assertion, at) => {
      const target = asserted[at];
      const operand = operands[at];
      // `any` is assignable to every type but names no member, so a cast to it reads through to nothing
      return target === undefined || operand === undefined || hasFlag(target.flags, TypeFlags.Any) || target.id === operand.id
        ? []
        : [{ assertion, target, operand }];
    });
    const narrowing = yield* allOf(candidates.map(({ target, operand }) => checker.isTypeAssignableTo.gen(target, operand)));
    const narrowed = candidates.filter((_, at) => narrowing[at] === true);
    const chains = yield* this.#castChainsOf(narrowed.map(({ assertion }) => assertion));
    const reads = narrowed.flatMap(({ operand }, at) => (chains[at] ?? []).map((chain) => ({ operand, chain })));
    const found = yield* allOf(reads.map(({ operand, chain }) => this.#chainMembers(operand, chain.names)));
    const decls = yield* allOf(found.map((symbols) => state.declarationsOf(symbols)));
    for (const [at, { chain }] of reads.entries()) {
      state.roleAll((decls[at] ?? []).flat(), "read", sites.file, chain.at);
    }
  }

  // The member-name chains read off each assertion's own value: off the assertion, off each use of a `const` bound to
  // it, and the keys a `const` pattern destructures from it.
  *#castChainsOf(assertions: readonly Node[]): APIRequestGenerator<readonly (readonly { readonly names: readonly string[]; readonly at: number }[])[]> {
    const state = this.#state;
    const outers = assertions.map((assertion) => {
      let outer = assertion;
      while (isParenthesizedExpression(outer.parent) || isNonNullExpression(outer.parent)) {
        outer = outer.parent;
      }
      return outer;
    });
    const bindings = outers.map((outer) => constBindingOf(outer));
    const named = bindings.flatMap((binding, at) =>
      binding !== undefined && isIdentifier(binding.name) ? [{ at, name: binding.name, uses: sameTextIn(binding.name) }] : [],
    );
    const keyOf = (symbol: NativeSymbol | undefined): string => (symbol === undefined ? "" : declarationKeys(symbol).join(","));
    const symbols = yield* allOf(named.map(({ name, uses }) => symbolsAtOf(state.world, [name, ...uses])));
    // a use is the binding's only where its symbol is the binding's: a nested scope may reuse the name
    const usesOf = new Map(
      named.map(({ at, uses }, y) => {
        const [own, ...others] = (symbols[y] ?? []).map(keyOf);
        return [at, uses.filter((_, z) => own !== undefined && own !== "" && others[z] === own)] as const;
      }),
    );
    return outers.map((outer, at) => {
      const binding = bindings[at];
      const picked =
        binding !== undefined && isObjectBindingPattern(binding.name)
          ? binding.name.elements.flatMap((element) => {
              const name = element.dotDotDotToken === undefined ? keyText(element.propertyName ?? element.name) : undefined;
              return name === undefined ? [] : [{ names: [name], at: element.pos }];
            })
          : [];
      return [...[outer, ...(usesOf.get(at) ?? [])].flatMap((start) => readChain(start)), ...picked];
    });
  }

  // The operand's members along a chain of names, every segment's, through each union option that declares it.
  *#chainMembers(operand: Type, names: readonly string[]): APIRequestGenerator<readonly NativeSymbol[]> {
    const state = this.#state;
    const out: NativeSymbol[] = [];
    let level: readonly Type[] = [operand];
    for (const name of names) {
      const members: NativeSymbol[] = [];
      for (const type of level) {
        members.push(...(yield* state.membersOf(yield* state.world.checker.getNonNullableType.gen(type))).filter((member) => member.name === name));
      }
      out.push(...members);
      const types: Type[] = [];
      for (const member of members) {
        types.push(yield* state.world.checker.getTypeOfSymbol.gen(member));
      }
      level = types;
    }
    return out;
  }

  // Whether a member is a schema key a `z.literal` builds, by its declaration's syntax.
  #literalKey(key: DeclKey, names: LibraryNames): boolean {
    const known = this.#literalKeys.get(key);
    if (known !== undefined) {
      return known;
    }
    const parts = declKeyParts(key);
    const source = this.#state.world.source(parts.file);
    const node = source === undefined ? undefined : nodeAt(source, parts);
    const value = node !== undefined && isPropertyAssignment(node) ? unwrap(node.initializer) : undefined;
    const literal =
      value !== undefined &&
      isCallExpression(value) &&
      isPropertyAccessExpression(value.expression) &&
      value.expression.name.text === ZOD_LITERAL &&
      names.declaredBy(value.expression.name, ZOD_PACKAGE);
    this.#literalKeys.set(key, literal);
    return literal;
  }

  // The types a production parameter is annotated with: a caller may leave their optional members unset.
  *#parameterHomesOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    for (const keys of yield* state.declarationsOf(yield* symbolsAtOf(state.world, sites.parameterTypes))) {
      for (const key of keys) {
        state.parameterHomes.add(key);
      }
    }
  }

  // A member under a computed key is named at run time by the literal its key's type names. A key type of several
  // literals names no one member.
  *#memberKeyNamesOf(sites: FileSites): APIRequestGenerator<Writes> {
    const state = this.#state;
    const types = yield* typesAtOf(
      state.world,
      sites.computedMembers.map(({ key }) => key),
    );
    const names = yield* allOf(types.map((type) => computedKeyNames(type)));
    return (): void => {
      for (const [at, { decl }] of sites.computedMembers.entries()) {
        const [name, ...more] = names[at] ?? [];
        if (name !== undefined && more.length === 0) {
          state.memberKeyNames.set(decl, name);
        }
      }
    };
  }

  // `const [value, setValue] = useState(…)`: the tuple a React state hook hands back.
  *#hookTuplesOf(sites: FileSites): APIRequestGenerator<Writes> {
    const state = this.#state;
    // an import alias (`import { useState as useLocal }`) resolves to React's own hook; a local one is no hook
    const callees = yield* allOf(
      sites.hookTuples.map(({ call }) => resolvedSymbol(state.world, isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression)),
    );
    const reacts = yield* state.world.fromPackageOf(
      callees.map((callee) => callee?.declarations ?? []),
      REACT_TYPES,
    );
    return (): void => {
      for (const [x, { elements }] of sites.hookTuples.entries()) {
        const callee = callees[x];
        if (callee === undefined || !STATE_HOOKS.has(callee.name) || reacts[x] !== true) {
          continue;
        }
        const [value, setter] = elements;
        for (const [part, element] of [
          ["value", value],
          ["setter", setter],
        ] as const) {
          if (element !== undefined && element.kind === SyntaxKind.BindingElement) {
            state.stateParts.push({ decl: state.resolver.keyOf(element), part, file: sites.file, line: sites.lineOf(element) });
          }
        }
      }
    };
  }

  // A doc reference is an edge of its own, never liveness; a name that resolves to nothing is a dangling link.
  *#docsOf(sites: FileSites): APIRequestGenerator<Writes> {
    const state = this.#state;
    const symbols = yield* symbolsAtOf(
      state.world,
      sites.docNames.map(({ node }) => node),
    );
    const decls = yield* state.declarationsOf(symbols);
    return (): void => {
      for (const [at, { node, from }] of sites.docNames.entries()) {
        for (const decl of decls[at] ?? []) {
          state.edge("doc", from, decl);
          addAll(this.#readersOf(sites.file).readers, decl, [from]);
        }
        if (symbols[at] === undefined) {
          const doc = { file: sites.file, line: sites.lineOf(node), text: nameText(node), path: docPath(node) };
          if (doc.path.length > 1) {
            this.#qualifiedDocs.push({ doc, from });
          } else {
            state.danglingDocs.push({ ...doc, typed: 0 });
          }
        }
      }
    };
  }

  // A qualified doc link names a member through a type: `{@link Capability.ceiling}` names the member of the type
  // `Capability` is, which a schema's key declares when the type is the schema's inferred output. Each type the first
  // name declares is walked down the path by the checker, and the members the path ends at are the link's targets.
  #typedDocs(): void {
    const state = this.#state;
    const { checker } = state.world;
    if (this.#qualifiedDocs.length === 0) {
      return;
    }
    const types = new Map<string, DeclKey[]>();
    for (const [key, info] of state.decls) {
      if (TYPE_HOMES.has(info.kind)) {
        types.set(info.name, [...(types.get(info.name) ?? []), key]);
      }
    }
    const asks = this.#qualifiedDocs.flatMap(({ doc }, at) =>
      (types.get(doc.path[0] ?? "") ?? []).flatMap((key) => {
        const name = declaredNameOf(state.world, key);
        return name === undefined ? [] : [{ at, name, rest: doc.path.slice(1) }];
      }),
    );
    const { world } = state;
    const ends = state.batch(
      asks.map(function* ({ name, rest }): APIRequestGenerator<readonly DeclKey[]> {
        let [symbol] = yield* symbolsAtOf(world, [name]);
        for (const [step, member] of rest.entries()) {
          if (symbol === undefined) {
            return [];
          }
          const type = step === 0 ? yield* checker.getDeclaredTypeOfSymbol.gen(symbol) : yield* world.typeOfSymbolOf(symbol);
          symbol = yield* world.propertyNamedOf(type, member);
        }
        return (yield* state.declarationsOf([symbol]))[0] ?? [];
      }),
    );
    const targets = this.#qualifiedDocs.map((): Set<DeclKey> => new Set());
    for (const [x, { at }] of asks.entries()) {
      for (const decl of ends[x] ?? []) {
        targets[at]?.add(decl);
      }
    }
    for (const [at, { doc, from }] of this.#qualifiedDocs.entries()) {
      const reached = targets[at] ?? new Set<DeclKey>();
      for (const decl of reached) {
        state.edge("doc", from, decl);
      }
      state.danglingDocs.push({ ...doc, typed: reached.size });
    }
    this.#qualifiedDocs.length = 0;
  }

  // `{ x }` reads the binding x, not only the property x; `{ schema }` hands a namespace binding on whole.
  *#shorthandsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const values = yield* shorthandValuesOf(
      state.world,
      sites.shorthands.map(({ node }) => node),
    );
    const decls = yield* state.declarationsOf(values);
    for (const [at, { node, from }] of sites.shorthands.entries()) {
      for (const decl of decls[at] ?? []) {
        state.edge("run", from, decl);
        state.role(decl, "read", sites.file, node.pos);
        addAll(this.#readersOf(sites.file).readers, decl, [from]);
      }
    }
    yield* this.#wholeModuleOf(
      sites.shorthands.flatMap(({ from }, at) => {
        const symbol = values[at];
        return symbol !== undefined && (decls[at] ?? []).some(isModuleDecl) ? [{ symbol, from, type: false }] : [];
      }),
    );
  }

  // Destructuring reads each named property of the source's type, a computed key's by the names its type gives.
  *#patternsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const types = yield* allOf(sites.patterns.map((site) => patternSourceType(state.world.checker, site)));
    const keyTypes = yield* typesAtOf(
      state.world,
      sites.patterns.flatMap(({ computed }) => computed),
    );
    const keyNames = yield* allOf(keyTypes.map((type) => computedKeyNames(type)));
    let keyAt = 0;
    const asks = sites.patterns.flatMap((site, x) => {
      const type = types[x];
      const computed = site.computed.flatMap(() => keyNames[keyAt++] ?? []);
      return type === undefined ? [] : [...site.names, ...computed].map((name) => ({ site, type, name }));
    });
    const hits = yield* allOf(asks.map(({ type, name }) => slotProperties(state.world.checker, type, name)));
    const decls = (yield* allOf(hits.map((symbols) => state.declarationsOf(symbols)))).map((lists) => lists.flat());
    const bare = asks.filter((_, y) => (hits[y]?.length ?? 0) > 0 && (decls[y]?.length ?? 0) === 0);
    const walks = yield* state.originsOf(bare);
    const read = (site: { readonly pattern: Node; readonly from: GraphKey }, keys: readonly DeclKey[]): void => {
      for (const decl of keys) {
        state.edge("run", site.from, decl);
        state.role(decl, "read", sites.file, site.pattern.pos);
      }
    };
    for (const [y, { site }] of asks.entries()) {
      read(site, decls[y] ?? []);
    }
    for (const [y, { site }] of bare.entries()) {
      read(site, walks[y]?.decls ?? []);
    }
  }

  // An import runs its module; a re-export forwards names and runs nothing for the importer. An `import()` whose
  // result is not destructured may pick any export (by a string, a spread, a namespace walk).
  *#specifiersOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const { world } = state;
    const symbols = yield* symbolsAtOf(
      world,
      sites.specifiers.map(({ node }) => node),
    );
    const whole: { readonly symbol: NativeSymbol; readonly from: GraphKey }[] = [];
    for (const [at, { node, from, inType }] of sites.specifiers.entries()) {
      const symbol = symbols[at];
      for (const handle of symbol?.declarations ?? []) {
        const file = world.fileOf(handle);
        if (file !== null && !inType && !isExportDeclaration(node.parent)) {
          state.edge("run", from, moduleKey(file));
        }
      }
      if (symbol !== undefined && isCallExpression(node.parent) && !destructured(node.parent)) {
        whole.push({ symbol, from });
      }
    }
    const exports = yield* allOf(whole.map(({ symbol }) => world.checker.getExportsOfModule.gen(symbol)));
    const flat = whole.flatMap(({ from }, x) => (exports[x] ?? []).map((symbol) => ({ symbol, from })));
    const decls = yield* state.declarationsOf(flat.map(({ symbol }) => symbol));
    for (const [y, { from }] of flat.entries()) {
      for (const decl of decls[y] ?? []) {
        state.edge("run", from, decl);
      }
    }
  }

  // A class member that fills a heritage member is called through it: the type side of a heritage clause is the base's
  // instance type, its value side the base constructor holding the statics. An instance created into a typed slot is
  // used through that slot's type once every class is read.
  *#classFactsOf(sites: FileSites): APIRequestGenerator<Writes> {
    const state = this.#state;
    for (const facts of sites.classes) {
      this.#classes.set(facts.key, facts);
    }
    // every class with heritage dispatches together: in turn, a file's rounds would grow with its classes
    yield* allOf(sites.classes.filter(({ heritage }) => heritage.length > 0).map((facts) => this.#heritageOf(facts)));
    const slots = yield* state.contextualTypesOf(sites.newExpressions);
    const targets = yield* state.declarationsOf(
      yield* symbolsAtOf(
        state.world,
        sites.newExpressions.map(({ expression }) => expression),
      ),
    );
    return (): void => {
      for (const [at, slot] of slots.entries()) {
        if (slot !== undefined) {
          this.#pendingSlots.push({ slot, decls: targets[at] ?? [] });
        }
      }
    };
  }

  // A class's members filled through its heritage: the instance side's types, the bases' constructors and the library
  // interfaces that type a base's static side.
  *#heritageOf(facts: ClassFacts): APIRequestGenerator<void> {
    const state = this.#state;
    yield* this.#dispatchOf(yield* typesAtOf(state.world, facts.heritage), facts, "instance");
    const bases = yield* typesAtOf(
      state.world,
      facts.bases.map(({ expression }) => expression),
    );
    yield* this.#dispatchOf(bases, facts, "static");
    yield* this.#dispatchOf((yield* allOf(bases.map((base) => this.#staticSides(base)))).flat(), facts, "static");
  }

  // The library interfaces that type a library class's static side: each one in the class's own declaration file with a
  // construct signature that builds the class (@types/react's `ComponentClass` builds `Component`, and its
  // `StaticLifecycle` members are the statics React calls). Our own base declares its statics itself.
  *#staticSides(base: Type): APIRequestGenerator<readonly Type[]> {
    const state = this.#state;
    const { checker } = state.world;
    const symbol = yield* base.getSymbol.gen();
    const handle = symbol?.declarations.find((at) => !state.resolver.ours(at));
    if (symbol === undefined || handle === undefined) {
      return [];
    }
    const known = this.#staticSideCache.get(symbol.id);
    if (known !== undefined) {
      return known;
    }
    const declaration = yield* handle.resolve.gen();
    const builders = declaration === undefined ? [] : constructingInterfaces(declaration.getSourceFile(), symbol.name);
    const types: Type[] = [];
    for (const builder of builders) {
      types.push(yield* checker.getTypeAtLocation.gen(builder.name));
    }
    this.#staticSideCache.set(symbol.id, types);
    return types;
  }

  // A class member that fills a member of these types is used through it, and supplies that member as a literal's key
  // does; one whose filled member is the platform's (declared outside the tree), or a generic slot inferred from the class
  // itself, is called by code we do not see.
  *#dispatchOf(types: readonly (Type | undefined)[], facts: ClassFacts, side: "instance" | "static"): APIRequestGenerator<void> {
    const state = this.#state;
    const members = [...(side === "instance" ? facts.members : facts.statics)];
    const asks = types.flatMap((type) => (type === undefined ? [] : members.map(([name, key]) => ({ type, name, key }))));
    const { found, decls } = yield* namedDeclarationsOf(state, asks);
    for (const [y, { key }] of asks.entries()) {
      const others = (decls[y] ?? []).filter((decl) => decl !== key);
      const ours = others.filter((decl) => state.decls.has(decl));
      for (const other of ours) {
        state.edge("run", other, key);
        state.role(other, "write", declKeyParts(key).file, declaredNameOf(state.world, key)?.pos ?? declKeyParts(key).pos);
        state.count("dispatch edges");
      }
      // a slot member found with no declaration at all is the platform's to call; the class's own member is no such slot
      if (ours.length < others.length || ((decls[y]?.length ?? 0) === 0 && found[y] === true)) {
        state.edge("run", facts.key, key);
        state.unseenCalls.add(key);
        state.count("platform-called members");
      }
    }
  }

  // Object literal methods: filled for a contextual type's member, or the platform's to call, or reached by their name;
  // a library member's declaration is no node the walk reaches, so the literal's container carries the edge.
  // A member its slot does not name (an excess property, a slot the checker cannot read) lives with its container.
  *#literalsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const literals = sites.literals.filter(({ members }) => members.size > 0);
    const slots = yield* state.contextualTypesOf(literals.map(({ node }) => node));
    const asks = literals.flatMap((literal, x) => [...literal.members].map(([name, key]) => ({ literal, type: slots[x], name, key })));
    const { decls } = yield* namedDeclarationsOf(state, asks);
    for (const [y, { literal, key }] of asks.entries()) {
      const filled = (decls[y] ?? []).filter((decl) => decl !== key);
      const ours = filled.filter((decl) => state.decls.has(decl));
      for (const other of ours) {
        state.edge("run", other, key);
      }
      if (ours.length === 0) {
        state.edge("run", literal.container, key);
      }
      // a member that fills a library's declared member (Node's `WritableOptions.write`) is the library's to call
      if (ours.length < filled.length) {
        state.unseenCalls.add(key);
        state.count("platform-called members");
      }
    }
  }

  // JSDoc tags as the checker reads them: a knip keep tag is a ruling.
  *#tagsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const { checker } = state.world;
    // getSymbolOfNode, not getSymbolOfDeclaration: a declaration that binds a pattern (`const { a } = …`) has no symbol,
    // and getSymbolOfDeclaration hands back null there although its type says it never does
    const symbols = yield* allOf(sites.tagged.map((node) => checker.getSymbolOfNode.gen(node)));
    const tags = yield* allOf(symbols.map((symbol) => (symbol === undefined ? answer<readonly JSDocTagInfo[]>([]) : checker.getJsDocTagsOfSymbol.gen(symbol))));
    for (const [at, node] of sites.tagged.entries()) {
      const info = state.decls.get(state.resolver.keyOf(node));
      if (info !== undefined) {
        info.docTags = (tags[at] ?? []).map(({ name }) => name);
      }
    }
  }

  // A class handed on as a value: through a typed slot its statics fill the slot and its instances fill what the slot
  // constructs; with no type to fill, or a slot that does not say what it constructs, anything may call its members.
  #settleClasses(): void {
    const state = this.#state;
    const { checker } = state.world;
    const factsOf = (decls: readonly DeclKey[]): readonly ClassFacts[] => decls.flatMap((decl) => this.#classes.get(decl) ?? []);
    state.batch(this.#pendingSlots.flatMap(({ slot, decls }) => factsOf(decls).map((facts) => this.#dispatchOf([slot], facts, "instance"))));
    const typed = this.#pendingValues.filter(({ slot }) => slot !== undefined);
    const constructs = state.batch(typed.map(({ slot }) => (slot === undefined ? answer([]) : checker.getSignaturesOfType.gen(slot, SignatureKind.Construct))));
    const instances = state.batch(
      constructs.map(([signature]) => (signature === undefined ? answer(undefined) : checker.getReturnTypeOfSignature.gen(signature))),
    );
    const routed = new Set(typed.filter((pending, at) => instances[at] !== undefined && factsOf(pending.decls).length > 0));
    state.batch(
      typed.flatMap((pending, at) =>
        factsOf(pending.decls).flatMap((facts) => [
          this.#dispatchOf([pending.slot], facts, "static"),
          ...(instances[at] === undefined ? [] : [this.#dispatchOf([instances[at]], facts, "instance")]),
        ]),
      ),
    );
    for (const pending of this.#pendingValues.filter((entry) => !routed.has(entry))) {
      for (const facts of pending.decls.flatMap((decl) => this.#classes.get(decl) ?? [])) {
        for (const member of [...facts.members.values(), ...facts.statics.values()]) {
          state.edge("run", facts.key, member);
        }
        state.count("class values escaped");
      }
    }
  }

  // Files whose every export is kept, resolved through their export aliases to the declarations they publish.
  #kept(files: readonly string[]): readonly KeptExport[] {
    const state = this.#state;
    const { checker } = state.world;
    const judged = new Set(files);
    const keptFiles = [...state.roots.exportsKept].filter(([file]) => judged.has(file));
    const modules = state.batch(keptFiles.map(([file]) => checker.getSymbolOfSourceFile.gen(join(state.root, file))));
    const exports = state.batch(modules.map((symbol) => (symbol === undefined ? answer([]) : checker.getExportsOfModule.gen(symbol))));
    return keptFiles.flatMap(([, reason], at) =>
      state
        .declarations(exports[at] ?? [])
        .flat()
        .map((decl) => ({ decl, kind: reason.kind, why: reason.why })),
    );
  }
}

// A guest call type the guest-call module exports, by name, with its declared type.
interface GuestType {
  readonly type: Type;
  readonly name: string;
}

// The guest call type a binding is typed by; `call` is the one call a literal's string names, null for a record that
// holds a handler under every call.
interface GuestTie extends GuestType {
  readonly call: string | null;
}

// The guest call types the guest-call module exports, each with its declared type; none when the program does not hold
// the module.
function* guestCallTypesOf(state: GraphState): APIRequestGenerator<readonly GuestType[]> {
  const { checker } = state.world;
  if (!state.world.has(GUEST_CALLS.file)) {
    return [];
  }
  const module = yield* checker.getSymbolOfSourceFile.gen(join(state.root, GUEST_CALLS.file));
  const exported = module === undefined ? [] : yield* checker.getExportsOfModule.gen(module);
  const named: ReadonlySet<string> = new Set(GUEST_CALLS.types);
  const symbols = exported.filter((symbol) => named.has(symbol.name));
  const types = yield* allOf(symbols.map((symbol) => checker.getDeclaredTypeOfSymbol.gen(symbol)));
  return symbols.flatMap((symbol, at) => {
    const type = types[at];
    return type === undefined ? [] : [{ type, name: symbol.name }];
  });
}

// The guest call type a binding's type is, by type identity: a union is interned, so a slot typed by the guest call
// type, however its alias is spelled, holds that same type.
const guestOf = (guests: readonly GuestType[], type: Type | undefined): GuestType | null =>
  type === undefined ? null : (guests.find((guest) => guest.type.id === type.id) ?? null);

// Each call of a guest call type no binding ties, as `type\tcall`; a type no binding ties at all is named whole.
function* untiedCalls(guests: readonly GuestType[], ties: readonly GuestTie[]): APIRequestGenerator<readonly string[]> {
  const untied: string[] = [];
  for (const { name } of guests) {
    const mine = ties.filter((tie) => tie.name === name);
    const [first] = mine;
    if (first === undefined) {
      untied.push(`${name}\t(no handler tied)`);
      continue;
    }
    if (mine.some((tie) => tie.call === null)) {
      continue;
    }
    const tied = new Set(mine.map((tie) => tie.call));
    const members = first.type.isUnionType() ? yield* first.type.getTypes.gen() : [first.type];
    for (const member of members) {
      if (member.isStringLiteralType() && !tied.has(member.value)) {
        untied.push(`${name}\t${member.value}`);
      }
    }
  }
  return untied.toSorted();
}

// Each binding a name site resolves to, as read by the site's declaration, or written when the site only writes.
function nameReaders(
  names: readonly NameSite[],
  declsAt: (at: number) => readonly DeclKey[],
): { readonly readers: Map<DeclKey, Set<GraphKey>>; readonly written: Set<DeclKey> } {
  const readers = new Map<DeclKey, Set<GraphKey>>();
  const written = new Set<DeclKey>();
  for (const [at, site] of names.entries()) {
    if (site.declares) {
      continue;
    }
    const reads = site.inType || site.roles.some((role) => role !== "write");
    for (const decl of declsAt(at)) {
      if (reads) {
        addAll(readers, decl, [site.from]);
      } else {
        written.add(decl);
      }
    }
  }
  return { readers, written };
}

const nameText = (node: Node): string => ("text" in node && typeof node.text === "string" ? node.text : "");

// A doc link's whole name, qualifiers first.
function docPath(node: Node): readonly string[] {
  let at = node;
  while (isQualifiedName(at.parent)) {
    at = at.parent;
  }
  const path: string[] = [];
  while (isQualifiedName(at)) {
    path.unshift(nameText(at.right));
    at = at.left;
  }
  return [nameText(at), ...path];
}

// `ns.member` and `ns.Type` resolve alone; only a bare use hands the namespace on.
function namesAMember(node: Node): boolean {
  const { parent } = node;
  return (isPropertyAccessExpression(parent) && sameNode(parent.expression, node)) || (isQualifiedName(parent) && sameNode(parent.left, node));
}

// `const { a } = await import("./x")` picks names; any other use of the module object may pick any export.
function destructured(call: Node): boolean {
  const up = isAwaitExpression(call.parent) ? call.parent.parent : call.parent;
  return isVariableDeclaration(up) && isObjectBindingPattern(up.name);
}

// A key a stored literal sets, by its write's index, with the reads its value copies into the column the key names.
interface StoredKey {
  readonly at: number;
  readonly name: PropertyName;
  readonly reads: readonly Node[];
}

// A whole value a Drizzle write stores, by the write's index, with the builder method that stores it.
interface StoredWhole {
  readonly at: number;
  readonly value: Node;
  readonly method: Node;
}

// What each Drizzle write stores, by the write's index: the keys its literal sets, and the whole values it stores, a
// spread into the literal among them.
function storedParts(stores: readonly StoreWrite[]): { readonly keys: readonly StoredKey[]; readonly wholes: readonly StoredWhole[] } {
  const keys: StoredKey[] = [];
  const wholes: StoredWhole[] = [];
  for (const [at, { value, at: method }] of stores.entries()) {
    if (!isObjectLiteralExpression(value)) {
      wholes.push({ at, value: isSpreadElement(value) ? value.expression : value, method });
      continue;
    }
    wholes.push(...value.properties.flatMap((property) => (isSpreadAssignment(property) ? [{ at, value: property.expression, method }] : [])));
    keys.push(...value.properties.flatMap((property) => storedKey(at, property)));
  }
  return { keys, wholes };
}

// A stored literal's key and the reads it copies; a shorthand key copies a local binding, which is no member.
function storedKey(at: number, property: Node): readonly StoredKey[] {
  if (isShorthandPropertyAssignment(property) && isPropertyName(property.name)) {
    return [{ at, name: property.name, reads: [] }];
  }
  return isPropertyAssignment(property) && isPropertyName(property.name) ? [{ at, name: property.name, reads: copiedReads(property.initializer) }] : [];
}

// The declarations of the members each name names on its type, as the resolver names them (a union's arms when the
// whole union has none), and whether it named any member at all.
function* namedDeclarationsOf(
  state: GraphState,
  asks: readonly { readonly type: Type | undefined; readonly name: string }[],
): APIRequestGenerator<{ readonly found: readonly boolean[]; readonly decls: readonly DeclKey[][] }> {
  const named = yield* allOf(asks.map(({ type, name }) => (type === undefined ? answer<readonly NativeSymbol[]>([]) : state.resolver.named(type, name))));
  const declared = yield* state.declarationsOf(named.flat());
  let next = 0;
  return {
    found: named.map((members) => members.length > 0),
    decls: named.map((members) => [...new Set(members.flatMap(() => declared[next++] ?? []))]),
  };
}

// The column a stored key names on its table.
function* columnOf(checker: Checker, table: Type | undefined, name: string): APIRequestGenerator<NativeSymbol | undefined> {
  return table === undefined ? undefined : yield* propertyNamed(checker, table, name);
}

// Each member of a stored value, a list's through its element type, beside the same-named column of the table.
function* storedMembers(
  state: GraphState,
  table: Type | undefined,
  value: Type | undefined,
): APIRequestGenerator<readonly { readonly member: NativeSymbol; readonly column: NativeSymbol }[]> {
  if (table === undefined || value === undefined) {
    return [];
  }
  const { checker } = state.world;
  const type = yield* checker.getNonNullableType.gen(value);
  const element = (yield* checker.isArrayType.gen(type)) && type.isTypeReference() ? (yield* checker.getTypeArguments.gen(type))[0] : undefined;
  const out: { readonly member: NativeSymbol; readonly column: NativeSymbol }[] = [];
  for (const arm of yield* constituents(element ?? type)) {
    for (const member of yield* state.membersOf(arm)) {
      const column = yield* propertyNamed(checker, table, member.name);
      if (column !== undefined) {
        out.push({ member, column });
      }
    }
  }
  return out;
}

// The `const` declaration a value initializes, through `satisfies` but no other hop.
function constBindingOf(value: Node): VariableDeclaration | undefined {
  const { parent } = value;
  if (!(isVariableDeclaration(parent) && parent.initializer !== undefined && sameNode(parent.initializer, value))) {
    return undefined;
  }
  const list = parent.parent;
  return isVariableDeclarationList(list) && hasFlag(list.flags, NodeFlags.Const) ? parent : undefined;
}

// The member names read off a value, `start.a?.b`, as one chain at the start's position; none for a value not read.
function readChain(start: Node): readonly { readonly names: readonly string[]; readonly at: number }[] {
  const names: string[] = [];
  let at = start;
  while (true) {
    const { parent } = at;
    if (isPropertyAccessExpression(parent) && sameNode(parent.expression, at)) {
      names.push(parent.name.text);
      at = parent;
    } else if (isParenthesizedExpression(parent) || isNonNullExpression(parent)) {
      at = parent;
    } else {
      break;
    }
  }
  return names.length === 0 ? [] : [{ names, at: start.pos }];
}
