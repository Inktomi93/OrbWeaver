// The reference graph under construction and the checker helpers every pass shares: one program, one resolver, one
// set of caches. A pass reads sites a file's walk collected and writes edges and roles here.
//
// A role is kept by world: what product code does to a member decides the product buckets; what tests, tooling and
// scripts do only annotates them, so a field only a test reads is still unread by the product.
// - Owner ruling: snap (tooling/src/snap/) drives the product as its user does, so its read of a member is a product
//   read, as a dev-bridge read is (analyse.ts); its other roles, and every other tool's, only annotate. The floor
//   instruments (tooling/src/floor/instrument/) are the probe code snap drives, so their reads count the same way.

import { basename, relative } from "node:path";
import type { Expression, Node } from "@typescript/native/ast";
import {
  isExportDeclaration,
  isExternalModuleReference,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isLiteralTypeNode,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol, Type } from "@typescript/native/sync";
import { TypeFlags } from "@typescript/native/sync";
import { looksLikeTestFilename } from "../../floor/testing/test-kinds.ts";
import { moduleSpecifiers } from "../../floor/typescript/import-graph.ts";
import type { DeclKey } from "./decl-key.ts";
import { declKeyParts } from "./decl-key.ts";
import { takeRowTally } from "./drizzle-rows.ts";
import type { NativeWorld } from "./native.ts";
import { constituents, hasFlag, slotProperties, symbolMemberName } from "./native.ts";
import type { Destination } from "./open-sends.ts";
import type { GraphOptions } from "./options.ts";
import { PassSpans } from "./pass-watch.ts";
import type { GraphProfile, ProfilePhase } from "./profile.ts";
import type { OriginWalk } from "./resolve.ts";
import { allOf, answer, EXHAUSTED, Resolver } from "./resolve.ts";
import type { Role, RoleSet } from "./roles.ts";
import { NO_ROLES, READS, withRoles } from "./roles.ts";
import type { Roots } from "./roots.ts";
import type { DeclInfo, GraphKey, LocalBinding } from "./sites.ts";
import { isDeclKey, MEMBER_KINDS } from "./sites.ts";
import { siteLine, textOrder, WhyTracker } from "./why.ts";
import { isProduction, isProductSource } from "./worlds.ts";

/** What the code does to one member: the product's roles, every other world's, the product's first write and the first
 *  read outside the product, each `file:line`. */
export interface MemberRoles {
  product: RoleSet;
  other: RoleSet;
  write: string | null;
  outsideRead: string | null;
}

const LITERAL_KEY_KINDS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.PropertyAssignment, SyntaxKind.ShorthandPropertyAssignment]);

/** A send no destination was found for, or one made at no position. */
export const UNCLASSIFIED: Destination = { destination: "unclassified", receiver: null };

/** One role a declaration was given and the site that gave it; an escape site names where the value went. */
export type RoleSite =
  | { readonly role: Exclude<Role, "escape">; readonly file: string; readonly at: number }
  | ({ readonly role: "escape"; readonly file: string; readonly at: number } & Destination);

/** Where snap lives: it drives the product as its user does, so its reads and its requests are the product's. */
export const SNAP_SOURCE = "tooling/src/snap/";
const TEST_SOURCE = "tests/";

// Where the floor's browser instruments live: the probe code snap drives, so what it reads off the app it reads as snap does (D357).
const INSTRUMENT_SOURCE = "tooling/src/floor/instrument/";

// The seed tooling builds the composition root itself, as the server does, and joins its background work before it
// exits. That join is the one member of a seed read this tool credits as the product's; any other seed read only
// annotates, since the seed is no outside reader D360 names (docs/law/unwired-graph-member-rows.md).
const SEED_SOURCE = "tooling/src/seed/";
const SEED_JOIN = { file: "packages/server/src/entry/contract/services.ts", home: "ServicesResult", member: "settleBackground" } as const;

/** Whether a read at a repository-relative file counts as the product's: the product's own, a showcase plugin's, or
 *  snap's. */
export const productReader = (file: string): boolean => isProductSource(file) || file.startsWith(SNAP_SOURCE);

const EMPTY_ARGUMENTS: ReadonlyMap<string, readonly Expression[]> = new Map();
// A file in a package outside its source tree, such as packages/client/owner-css-surface.ts.
const PACKAGE_ROOT_FILE = /^packages\/[^/]+\/(?!src\/|node_modules\/)/u;

// The package-root modules product source imports, and those they import in turn: they load with the product, so they
// are product code. A root module no product file imports, such as a build script, stays outside, and so does one only
// an `import type`, a type-only export or an `import("…")` type names: nothing loads it.
function productRootModules(root: string, world: NativeWorld): ReadonlySet<string> {
  const found = new Set<string>();
  const imports = world.resolvedImports();
  for (let importers = world.files.filter((source) => isProduction(world.fileOfSource(source))); importers.length > 0; ) {
    const resolved = importers.flatMap((source) => {
      const targets = imports.get(source.fileName) ?? [];
      return moduleSpecifiers(source).flatMap((specifier, at) => {
        const target = targets[at];
        return loadsModule(specifier) && target !== undefined ? [target] : [];
      });
    });
    const fresh = [...new Set(resolved.map((file) => relative(root, file)))].filter(
      (file) => PACKAGE_ROOT_FILE.test(file) && !found.has(file) && world.has(file),
    );
    for (const file of fresh) {
      found.add(file);
    }
    importers = fresh.flatMap((file) => world.source(file) ?? []);
  }
  return found;
}

// Whether a module specifier loads its module at run time. Under verbatimModuleSyntax `import { type A } from` keeps an
// empty import, so only a statement marked type-only as a whole loads nothing.
function loadsModule(specifier: Node): boolean {
  const holder = specifier.parent;
  if (isImportDeclaration(holder)) {
    return holder.importClause?.phaseModifier !== SyntaxKind.TypeKeyword;
  }
  if (isExportDeclaration(holder)) {
    return !holder.isTypeOnly;
  }
  if (isExternalModuleReference(holder)) {
    return !(isImportEqualsDeclaration(holder.parent) && holder.parent.isTypeOnly);
  }
  return !isLiteralTypeNode(holder);
}

/** Whether a repository-relative file ships in the product: a product source, or a package-root module one imports. */
export const inProduct = (facts: Pick<GraphFacts, "productModules">, file: string): boolean => isProduction(file) || facts.productModules.has(file);

/** Whether a repository-relative file is one of the tree's tests or their testkit: anything under the tests tree, and a
 *  test the floor's test kinds name wherever it is filed. */
export const testSource = (file: string): boolean => file.startsWith(TEST_SOURCE) || looksLikeTestFilename(basename(file));

/** Directed edges between graph nodes. */
export type Edges = Map<GraphKey, Set<GraphKey>>;
/** Edges as the analysis reads them. */
export type ReadonlyEdges = ReadonlyMap<GraphKey, ReadonlySet<GraphKey>>;

/** An axis's home: an `as const` tuple or a literal-union alias, by its sorted members. */
export interface UnionHome {
  readonly members: readonly string[];
  readonly where: string;
}

/** A string-literal union of more members than a two-state alias, written inline in a product type position. */
export interface InlineUnion {
  readonly members: readonly string[];
  readonly file: string;
  readonly line: number;
  /** The nearest named declaration around it. */
  readonly context: string;
}

/** The registry sites the graph reads: a function a rule exempts, or a ruled joint-batch op. */
export const REGISTRY_KINDS = ["site", "op"] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];

/** A site an ESLint rule names: a function by its file and name, or a ruled op by its owning domain and name. */
export interface RegistrySite {
  readonly kind: RegistryKind;
  readonly file: string;
  readonly line: number;
  /** The file a function site names, or the domain that owns an op. */
  readonly target: string;
  readonly name: string;
}

const LOST_SOURCES = ["named-union", "inline-union", "no-literal-key"] as const;

/**
 * Where a lost read lands, read off the read's own symbol and its receiver's type, first match wins: a receiver typed
 * any or unknown, a receiver that is a type parameter, a member bound late from a computed key, an index signature's
 * member, a member a call inferred through a mapped type (reverse-mapped), a mapped type's member, a member only a
 * library declares, a union's or intersection's merged member, an instantiated member with no declaration, and the rest.
 */
const LOST_SLOTS = [
  "any-receiver",
  "type-parameter",
  "late-bound",
  "index-signature",
  "reverse-mapped",
  "mapped-member",
  "library-member",
  "synthetic",
  "instantiated",
  "no-declaration",
] as const;
export type LostSlot = (typeof LOST_SLOTS)[number];

/** What a lost read's key source walk found: a named literal union (an axis with a home), an inline literal set, or nothing. */
export interface LostKey {
  readonly source: (typeof LOST_SOURCES)[number];
  readonly alias: string | null;
  readonly members: readonly string[];
}

/** Why a read was lost: its key's source, the slot it lands in, and the receiver it was read from. */
export interface LostCause extends LostKey {
  readonly read: string;
  /** `file:line`, for a sample a reader can open. */
  readonly where: string;
  readonly slot: LostSlot;
  /** The packages that declare the read's member, joined; null when the tree or nothing declares it. */
  readonly detail: string | null;
  /** The receiver's type by its alias or symbol name, then the package or file that declares it. */
  readonly receiver: string;
}

/** A read whose walk ended at a library's own declaration: the library owns the member, so the read is not lost. */
export interface LibraryLanding {
  readonly where: string;
  readonly member: string;
  /** The packages whose declarations ended the walk. */
  readonly packages: readonly string[];
}

/** One half of a React state tuple, at the site that holds it. */
export interface StatePart {
  readonly decl: DeclKey;
  readonly part: "value" | "setter";
  readonly file: string;
  readonly line: number;
}

/** A custom-property name a script holds, with the member that holds it and the entry it was read from. */
export interface CssName {
  readonly holder: DeclKey;
  readonly entry: DeclKey | null;
  readonly name: string;
}

/** A doc link whose target is declared nowhere in its file's scope. */
export interface DanglingDoc {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  /** The link's whole name, qualifiers first: `["Box", "size"]` for `Box.size`. */
  readonly path: readonly string[];
  /** How many members the path reaches through the type each declaration of its first name declares; 0 for a bare name. */
  readonly typed: number;
}

/** The doors a message can cross (message-doors.ts): the names {@link MessageReceiver.door} reports. */
const MESSAGE_DOORS = ["worker", "ipc", "broadcast", "emitter", "diagnostics", "window"] as const;
export type MessageDoor = (typeof MESSAGE_DOORS)[number];

/** A module load no edge follows: `import(x)` or a createRequire function called with a computed path. */
export interface ComputedLoad {
  readonly file: string;
  readonly line: number;
  readonly argument: string;
}

/** A route path's `:name` segment no handler of the route reads. */
export interface RouteParam {
  readonly file: string;
  readonly line: number;
  readonly path: string;
  readonly param: string;
}

/** A receiver no send reaches through its door. */
export interface MessageReceiver {
  readonly file: string;
  readonly line: number;
  readonly door: MessageDoor;
}

/** A binding as binding-unread and binding-read-only-by-dead judge it: where it sits, what holds it, which
 *  declarations' code reads it, and whether anything writes it. */
export interface BindingFact extends LocalBinding {
  readonly file: string;
  readonly holder: GraphKey;
  readonly readers: readonly GraphKey[];
  readonly written: boolean;
}

/** The data a built graph hands its analysis: no world and no method, so a dump (./dump.ts) carries it whole. */
export interface GraphFacts {
  readonly decls: ReadonlyMap<DeclKey, DeclInfo>;
  readonly run: ReadonlyEdges;
  readonly typ: ReadonlyEdges;
  readonly doc: ReadonlyEdges;
  readonly roles: ReadonlyMap<DeclKey, MemberRoles>;
  /** For each key a declaring home holds and names at its own sites, its roles without those sites, or null when it has
   *  no other; {@link BuildSession.declaringHomes}' verb settles from these, every other verb from {@link roles}. */
  readonly homeFreeRoles: ReadonlyMap<DeclKey, MemberRoles | null>;
  /** The files outside every product reader and the test tree that read each key: an analysis credits a read from such
   *  a file once its reach is known, whatever role sites the build kept. */
  readonly buildReads: ReadonlyMap<DeclKey, ReadonlySet<string>>;
  /** Every role site of a declaration whose file starts with one of the build's {@link BuildSession.siteFiles}, for a verb that counts and inspects sites. */
  readonly roleSites: ReadonlyMap<DeclKey, readonly RoleSite[]>;
  /** The types a production parameter is annotated with: a caller may leave their optional members unset. */
  readonly parameterHomes: ReadonlySet<DeclKey>;
  /** The name a member declared under a computed key carries at run time, `readonly [KEY]: T` with `KEY = "data-x"`: the
   *  one literal its key's type names. Its label keeps the source spelling. */
  readonly memberKeyNames: ReadonlyMap<DeclKey, string>;
  /** Members every product write of which is a key beside a spread, `{ ...value, key }`: the copy builds no home, so
   *  such a write leaves its home's optional members unset by nobody. */
  readonly copyOnlyWrites: ReadonlySet<DeclKey>;
  /** Members a later spread merges over an earlier spread's value, `{ ...TABLE[row.from].limits, ...row.overrides }`:
   *  an unset one reads the earlier value, so its read sees no default the tree chose. */
  readonly mergedOver: ReadonlySet<DeclKey>;
  readonly flows: ReadonlyMap<DeclKey, ReadonlySet<DeclKey>>;
  /** Drizzle column hand-offs, column to the stored member: a read of the column reads the member, and a send of the
   *  column, which hands the library its definition, sends no stored value. */
  readonly columnFlows: ReadonlyMap<DeclKey, ReadonlySet<DeclKey>>;
  /** Members read through our own global door (`window.__orb`), in code or a script's text, with a file that reads each. */
  readonly doorReads: ReadonlyMap<DeclKey, string>;
  /** Members code we do not see calls: a platform-dispatched override, a runtime protocol member. */
  readonly unseenCalls: ReadonlySet<DeclKey>;
  /** Members of a local stand-in for a platform object, the type the platform's own global is asserted to: the platform
   *  reads what the product writes and writes what it reads, so any product use is a whole use. */
  readonly hostSupplied: ReadonlySet<DeclKey>;
  /** Each local binding, parameter and import binding with the declarations whose code reads it. */
  readonly bindings: readonly BindingFact[];
  /** Message receivers no send reaches through their door (message-doors.ts). */
  readonly unpairedReceivers: readonly MessageReceiver[];
  readonly computedLoads: readonly ComputedLoad[];
  readonly unreadRouteParams: readonly RouteParam[];
  readonly twins: readonly (readonly [DeclKey, DeclKey])[];
  /** An interface member and the member of an extended type it redeclares, `[member, base]`. */
  readonly overrides: readonly (readonly [DeclKey, DeclKey])[];
  /** A value member and the member of the type a `satisfies` holds it to, `[value, checked]`: a read of the value's
   *  member reads the checked type's. */
  readonly checks: readonly (readonly [DeclKey, DeclKey])[];
  /** A member or binding typed `Owner["m"]` that holds that member's value, and the member, `[holder, member]`: a read of
   *  the holder reads the member (member-links.ts). */
  readonly derivations: readonly (readonly [DeclKey, DeclKey])[];
  readonly stateParts: readonly StatePart[];
  readonly cssNames: readonly CssName[];
  readonly pins: readonly DeclKey[];
  readonly danglingDocs: readonly DanglingDoc[];
  readonly lostReads: readonly string[];
  readonly counts: ReadonlyMap<string, number>;
  /** The largest value each measure reached, such as the deepest level an origin walk found its home on. */
  readonly peaks: ReadonlyMap<string, number>;
  readonly roots: Pick<Roots, "modules" | "keepTags">;
  readonly unionHomes: readonly UnionHome[];
  readonly inlineUnions: readonly InlineUnion[];
  readonly registrySites: readonly RegistrySite[];
  /** Every name the server's source spells, declared or used: what a ruled op can be keyed by. */
  readonly serverNames: ReadonlySet<string>;
  /** Each lost read's key source, in {@link GraphFacts.lostReads} order. */
  readonly lostCauses: readonly LostCause[];
  /** The bare reads whose walk ended at a library's own declaration. */
  readonly libraryLandings: readonly LibraryLanding[];
  /** Each type whose member names spell a table's columns but that the checker ties to no table, as `file\ttype`
   *  (./drizzle-rows.ts). */
  readonly rowRefusals: readonly string[];
  /** Each guest call no typed binding ties to a handler, as `type\tcall` (build.ts `#guestCallsOf`): a guest reaches its
   *  handler through code the graph does not tie, so nothing keeps that handler for the guest. */
  readonly untiedGuestCalls: readonly string[];
  /** The declarations a typed binding ties to a guest call: a guest runs them from outside the tree. */
  readonly guestHandled: ReadonlySet<DeclKey>;
  /** The package-root modules product source imports, at any depth: product code outside the packages' source trees. */
  readonly productModules: ReadonlySet<string>;
}

/** What one build runs under: the session's options, its log, and its profile when one is asked for. */
export interface BuildSession {
  readonly options: GraphOptions;
  readonly log: (line: string) => void;
  readonly profile: GraphProfile | null;
  /** Run `work` as a phase of the session: its start and end logged, and timed under {@link BuildSession.profile}. */
  readonly phase: <T>(phase: ProfilePhase, work: () => T) => T;
  /** The file prefixes whose declarations keep every role site. */
  readonly siteFiles: readonly string[];
  /** Keep every role site of each production member too: the sites a member row's sort and literal search read. */
  readonly memberSites: boolean;
  /** Declaring homes: a site in one on a declaration the same home holds gives its verb no role, since the home declares
   *  what it names there. A Drizzle schema file's table definition declares its columns and never reads or writes them.
   *  The build still records the site for every other verb, and tallies the home's key apart
   *  ({@link GraphFacts.homeFreeRoles}). */
  readonly declaringHomes: readonly string[];
  /** Whether a reader whose read counts reads a data-* attribute by name over the tree (../scans/dom/dom.ts `attributeReads`). The
   *  session hands it in, since the DOM pass reads the owner-CSS surface, whose module reads the graph. */
  readonly attributes: (root: string, world: NativeWorld) => (name: string) => boolean;
}

/** The value types whose apparent type is a lib wrapper interface: they carry no member of ours. */
const PRIMITIVE_FLAGS = [
  TypeFlags.StringLike,
  TypeFlags.NumberLike,
  TypeFlags.BigIntLike,
  TypeFlags.BooleanLike,
  TypeFlags.ESSymbolLike,
  TypeFlags.Void,
  TypeFlags.Undefined,
  TypeFlags.Null,
  TypeFlags.Never,
] as const;

export const isPrimitive = (type: Type): boolean => PRIMITIVE_FLAGS.some((flag) => hasFlag(type.flags, flag));

// Sites order by file path, then position, then role, so a key's kept sites and its first write or outside read name the
// same place whatever order the build reached them in.
const siteOrder = (a: { readonly file: string; readonly at: number; readonly role: Role }, b: typeof a): number =>
  textOrder(a.file, b.file) || a.at - b.at || textOrder(a.role, b.role);

// The earlier of two `file:line` places, by the same order.
const earliestPlace = (held: string | null, place: string): string => {
  if (held === null) {
    return place;
  }
  const split = (text: string): readonly [string, number] => [text.slice(0, text.lastIndexOf(":")), Number(text.slice(text.lastIndexOf(":") + 1))];
  const [[file, line], [heldFile, heldLine]] = [split(place), split(held)];
  return (textOrder(file, heldFile) || line - heldLine) < 0 ? place : held;
};

const addEdge = <K extends GraphKey>(edges: Map<K, Set<K>>, from: K, to: K): void => {
  if (from === to) {
    return;
  }
  const out = edges.get(from) ?? new Set<K>();
  out.add(to);
  edges.set(from, out);
};

/** The graph a build writes and its analysis reads. */
export class GraphState implements GraphFacts {
  readonly root: string;
  #world: NativeWorld;
  #resolver: Resolver;
  readonly roots: Roots;
  readonly session: BuildSession;
  readonly why: WhyTracker | null;
  /** What each pass of the walk costs, on whichever program the build walks now. */
  readonly spans = new PassSpans(
    () => this.world,
    (line) => this.session.log(line),
  );
  readonly decls = new Map<DeclKey, DeclInfo>();
  readonly run: Edges = new Map();
  readonly typ: Edges = new Map();
  readonly doc: Edges = new Map();
  readonly roles = new Map<DeclKey, MemberRoles>();
  readonly homeFreeRoles = new Map<DeclKey, MemberRoles | null>();
  readonly buildReads = new Map<DeclKey, Set<string>>();
  readonly roleSites = new Map<DeclKey, RoleSite[]>();
  // Per program, the arguments its calls hand each parameter: an argument is a node of the program that walked it, which
  // another program's checker cannot read.
  readonly #parameterArguments = new Map<NativeWorld, Map<string, Expression[]>>();
  // Per declaration, once: whether its sites are kept, and the declaring home that holds it.
  readonly #keeps = new Map<DeclKey, boolean>();
  readonly #homes = new Map<DeclKey, string | null>();
  readonly parameterHomes = new Set<DeclKey>();
  readonly memberKeyNames = new Map<DeclKey, string>();
  readonly copyOnlyWrites = new Set<DeclKey>();
  readonly mergedOver = new Set<DeclKey>();
  // Members some product write builds a value of, and the `file:at` of each key beside a spread in this build.
  readonly #builtWrites = new Set<DeclKey>();
  readonly #copyKeys = new Set<string>();
  /** Member flows, slot member to the value member that fills it. */
  readonly flows = new Map<DeclKey, Set<DeclKey>>();
  readonly columnFlows = new Map<DeclKey, Set<DeclKey>>();
  readonly doorReads = new Map<DeclKey, string>();
  readonly unseenCalls = new Set<DeclKey>();
  readonly hostSupplied = new Set<DeclKey>();
  readonly bindings: BindingFact[] = [];
  readonly unpairedReceivers: MessageReceiver[] = [];
  readonly computedLoads: ComputedLoad[] = [];
  readonly unreadRouteParams: RouteParam[] = [];
  /** A zod schema key and the member of the type it `satisfies z.ZodType<T>`: one member, roles merged both ways. */
  readonly twins: (readonly [DeclKey, DeclKey])[] = [];
  readonly overrides: (readonly [DeclKey, DeclKey])[] = [];
  readonly checks: (readonly [DeclKey, DeclKey])[] = [];
  readonly derivations: (readonly [DeclKey, DeclKey])[] = [];
  readonly stateParts: StatePart[] = [];
  readonly cssNames: CssName[] = [];
  readonly pins: DeclKey[] = [];
  readonly danglingDocs: DanglingDoc[] = [];
  readonly lostReads: string[] = [];
  readonly counts = new Map<string, number>();
  readonly peaks = new Map<string, number>();
  readonly unionHomes: UnionHome[] = [];
  readonly inlineUnions: InlineUnion[] = [];
  readonly registrySites: RegistrySite[] = [];
  readonly serverNames = new Set<string>();
  readonly lostCauses: LostCause[] = [];
  readonly libraryLandings: LibraryLanding[] = [];
  readonly rowRefusals: string[] = [];
  readonly untiedGuestCalls: string[] = [];
  readonly guestHandled = new Set<DeclKey>();
  readonly #product = new Map<string, boolean>();
  readonly #productModules = new Set<string>();
  readonly #origins = new Map<string, OriginWalk>();
  readonly #members = new Map<number, readonly DeclKey[]>();

  constructor(root: string, world: NativeWorld, roots: Roots, session: BuildSession) {
    this.root = root;
    this.#world = world;
    this.#resolver = new Resolver(world, { spelling: !session.options.ablate.has("spelling") });
    this.roots = roots;
    this.session = session;
    this.why = session.options.why.length > 0 ? new WhyTracker(world, session.options.why) : null;
    this.includeProductModules(world);
  }

  get productModules(): ReadonlySet<string> {
    return this.#productModules;
  }

  /** Add the package-root modules another program's product source loads. A role records product or not when the walk
   *  meets it, so every program the build walks adds its modules before the first walk. */
  includeProductModules(world: NativeWorld): void {
    for (const file of productRootModules(this.root, world)) {
      this.#productModules.add(file);
    }
    this.#product.clear();
  }

  /** The program the build walks now. */
  get world(): NativeWorld {
    return this.#world;
  }

  get resolver(): Resolver {
    return this.#resolver;
  }

  /** Walk another program into the same facts: a declaration keeps its key across programs, as a key is its file and
   *  position, while every cache keyed by a type or symbol id belongs to the program that answered it. The program
   *  left hands its row ties' counts and refusals to the facts. */
  enter(world: NativeWorld): void {
    const rows = takeRowTally(this.#world);
    for (const [name, by] of rows.counts) {
      this.count(name, by);
    }
    this.rowRefusals.push(...rows.refusals);
    this.#world = world;
    this.#resolver = new Resolver(world, { spelling: !this.session.options.ablate.has("spelling") });
    this.#origins.clear();
    this.#members.clear();
  }

  /** Whether a repository-relative file ships in the product ({@link inProduct}). */
  product(file: string): boolean {
    return this.#product.getOrInsertComputed(file, () => inProduct(this, file));
  }

  edge(map: "run" | "typ" | "doc", from: GraphKey, to: GraphKey): void {
    addEdge(this[map], from, to);
  }

  flow(slot: DeclKey, value: DeclKey): void {
    addEdge(this.flows, slot, value);
  }

  columnFlow(column: DeclKey, member: DeclKey): void {
    addEdge(this.columnFlows, column, member);
  }

  role(key: DeclKey, role: Role, file: string, at: number): void {
    this.#record(key, role === "escape" ? { role, file, at, ...UNCLASSIFIED } : { role, file, at });
  }

  /** Every key escapes at one site, sent where `send` names. */
  escapeAll(keys: Iterable<DeclKey>, site: { readonly file: string; readonly at: number }, send: Destination): void {
    for (const key of keys) {
      this.#record(key, { role: "escape", ...site, ...send });
    }
  }

  /** Mark each key at `ats` in `file` as one beside a spread: its write copies a value rather than build one. */
  copyKeys(file: string, ats: readonly number[]): void {
    for (const at of ats) {
      this.#copyKeys.add(`${file}:${String(at)}`);
    }
  }

  #noteBuild(key: DeclKey, file: string, at: number): void {
    if (this.#builtWrites.has(key)) {
      return;
    }
    if (this.#copyKeys.has(`${file}:${String(at)}`)) {
      this.copyOnlyWrites.add(key);
      return;
    }
    this.#builtWrites.add(key);
    this.copyOnlyWrites.delete(key);
  }

  #record(key: DeclKey, site: RoleSite): void {
    const { role, file, at } = site;
    this.#recordHome(key, site);
    if (READS.has(role) && !productReader(file) && !testSource(file)) {
      this.buildReads.getOrInsertComputed(key, () => new Set()).add(file);
    }
    this.why?.note(key, role, file, at);
    if (this.keepsSites(key)) {
      const sites = this.roleSites.getOrInsertComputed(key, () => []);
      const after = sites.findLastIndex((kept) => siteOrder(kept, site) <= 0);
      sites.splice(after + 1, 0, site);
    }
    if (role === "write" && this.product(file)) {
      this.#noteBuild(key, file, at);
    }
    this.roles.set(key, this.#tally(this.roles.get(key) ?? { product: NO_ROLES, other: NO_ROLES, write: null, outsideRead: null }, site, this.#seedJoin(key)));
  }

  // A key a declaring home holds: a site in the same home declares it and adds nothing to its home-free roles; any other
  // site tallies there too.
  #recordHome(key: DeclKey, site: RoleSite): void {
    const home = this.#homes.getOrInsertComputed(key, () => this.session.declaringHomes.find((each) => key.startsWith(each)) ?? null);
    if (home === null) {
      return;
    }
    const held = this.homeFreeRoles.get(key) ?? null;
    if (site.file.startsWith(home)) {
      this.homeFreeRoles.set(key, held);
      return;
    }
    this.homeFreeRoles.set(key, this.#tally(held ?? { product: NO_ROLES, other: NO_ROLES, write: null, outsideRead: null }, site, this.#seedJoin(key)));
  }

  // Whether `key` is the composition root's background join, the one member a seed read credits.
  #seedJoin(key: DeclKey): boolean {
    const info = this.decls.get(key);
    const holder = info === undefined || !isDeclKey(info.holder) ? undefined : this.decls.get(info.holder);
    return info?.name === SEED_JOIN.member && info.file === SEED_JOIN.file && holder?.name === SEED_JOIN.home;
  }

  #line(file: string, at: number): string {
    return `${file}:${String(siteLine(this.world, file, at))}`;
  }

  // A role on the product's side or the other world's, keeping the product's earliest write and the earliest outside read.
  #tally(roles: MemberRoles, { role, file, at }: RoleSite, seedJoin: boolean): MemberRoles {
    // An instrument's read is the product's here and nowhere else: it makes no module a reach root, as a snap file does. A
    // seed read credits only the background join.
    const driven = file.startsWith(INSTRUMENT_SOURCE) || (seedJoin && file.startsWith(SEED_SOURCE));
    if (this.product(file) || (READS.has(role) && (productReader(file) || driven))) {
      roles.product = withRoles(roles.product, [role]);
      if (role === "write") {
        roles.write = earliestPlace(roles.write, this.#line(file, at));
      }
    } else {
      roles.other = withRoles(roles.other, [role]);
      if (READS.has(role)) {
        roles.outsideRead = earliestPlace(roles.outsideRead, this.#line(file, at));
      }
    }
    return roles;
  }

  roleAll(keys: Iterable<DeclKey>, role: Role, file: string, at: number): void {
    for (const key of keys) {
      this.role(key, role, file, at);
    }
  }

  /** Each ask's slot members take `role` at the ask's own site. */
  roleNamed(asks: readonly { readonly type: Type; readonly name: string; readonly at: number }[], role: Role, file: string): void {
    const members = this.slotMembers(asks);
    for (const [y, { at }] of asks.entries()) {
      this.roleAll(members[y] ?? [], role, file, at);
    }
  }

  /** {@link GraphState.roleNamed} inside a request generator.
   *  @remarks The sync form keeps its own body: the why recorder names the first frame outside this file, and a
   *  settled generator's first outside frame is the batch runner, not the pass that asked. */
  *roleNamedOf(asks: readonly { readonly type: Type; readonly name: string; readonly at: number }[], role: Role, file: string): APIRequestGenerator<void> {
    const members = yield* this.slotMembersOf(asks);
    for (const [y, { at }] of asks.entries()) {
      this.roleAll(members[y] ?? [], role, file, at);
    }
  }

  /** Each key is a member of a platform object's stand-in. */
  hostSupply(keys: Iterable<DeclKey>): void {
    for (const key of keys) {
      this.hostSupplied.add(key);
    }
  }

  /** Each key is read through our own global door, from `file`; a key read from several files keeps the first in text
   *  order, whichever file the walk met first. */
  doorRead(keys: Iterable<DeclKey>, file: string): void {
    for (const key of keys) {
      const kept = this.doorReads.get(key);
      if (kept === undefined || textOrder(file, kept) < 0) {
        this.doorReads.set(key, file);
      }
    }
  }

  /** Every member of each type takes `role` at that type's own site. */
  roleWhole(wholes: readonly { readonly type: Type; readonly at: number }[], role: Role, file: string): void {
    const members = this.memberDeclarations(wholes.map(({ type }) => type));
    for (const [y, { at }] of wholes.entries()) {
      this.roleAll(members[y] ?? [], role, file, at);
    }
  }

  /** {@link GraphState.roleWhole} inside a request generator; the sync form keeps its own body for the why recorder,
   *  as {@link GraphState.roleNamed} does. */
  *roleWholeOf(wholes: readonly { readonly type: Type; readonly at: number }[], role: Role, file: string): APIRequestGenerator<void> {
    const members = yield* this.memberDeclarationsOf(wholes.map(({ type }) => type));
    for (const [y, { at }] of wholes.entries()) {
      this.roleAll(members[y] ?? [], role, file, at);
    }
  }

  /** Whether the build keeps every role site of `key`: a declaration under a site prefix, or a production member when
   *  the session keeps member sites. */
  keepsSites(key: DeclKey): boolean {
    return this.#keeps.getOrInsertComputed(key, () => this.#keepsSites(key));
  }

  #keepsSites(key: DeclKey): boolean {
    if (this.session.siteFiles.some((prefix) => key.startsWith(prefix))) {
      return true;
    }
    if (!this.session.memberSites) {
      return false;
    }
    const { file, kind } = declKeyParts(key);
    // a literal key is a member when it is a zod schema's, which only its declaration says; keep every one's sites
    return (MEMBER_KINDS.has(kind) || LITERAL_KEY_KINDS.has(kind)) && this.product(file);
  }

  count(name: string, by = 1): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + by);
  }

  peak(name: string, value: number): void {
    this.peaks.set(name, Math.max(this.peaks.get(name) ?? value, value));
  }

  batch<T>(requests: readonly APIRequestGenerator<T>[]): T[] {
    return this.world.batch(requests);
  }

  declarations(symbols: readonly (NativeSymbol | undefined)[]): DeclKey[][] {
    return this.resolver.declarations(symbols);
  }

  /** Every argument the current program's product calls hand each parameter, by the parameter's declaration keys: the
   *  parameter of the signature the call resolves to, so a call through a member a signature types reaches the function
   *  it holds. */
  get parameterArguments(): ReadonlyMap<string, readonly Expression[]> {
    return this.#parameterArguments.get(this.#world) ?? EMPTY_ARGUMENTS;
  }

  /** Note an argument a call in the current program hands the parameter whose declaration keys are `parameter`. */
  parameterArgument(parameter: string, node: Expression): void {
    this.#parameterArguments
      .getOrInsertComputed(this.#world, () => new Map())
      .getOrInsertComputed(parameter, () => [])
      .push(node);
  }

  /** {@link GraphState.declarations} inside a request generator. */
  *declarationsOf(symbols: readonly (NativeSymbol | undefined)[]): APIRequestGenerator<DeclKey[][]> {
    return yield* this.resolver.declarationsOf(symbols);
  }

  /** Each type with undefined and null removed: an optional slot types as `T | undefined`, and a property lookup on
   *  that union finds nothing. */
  slotTypes(types: readonly (Type | undefined)[]): (Type | undefined)[] {
    return this.#settled(this.slotTypesOf(types));
  }

  /** {@link GraphState.slotTypes} inside a request generator. */
  *slotTypesOf(types: readonly (Type | undefined)[]): APIRequestGenerator<(Type | undefined)[]> {
    const { checker } = this.world;
    return yield* allOf(types.map((type) => (type === undefined ? answer<Type | undefined>(undefined) : checker.getNonNullableType.gen(type))));
  }

  contextualTypes(nodes: readonly Expression[]): (Type | undefined)[] {
    return this.#settled(this.contextualTypesOf(nodes));
  }

  /** {@link GraphState.contextualTypes} inside a request generator. */
  *contextualTypesOf(nodes: readonly Expression[]): APIRequestGenerator<(Type | undefined)[]> {
    const { checker } = this.world;
    return yield* this.slotTypesOf(yield* allOf(nodes.map((node) => checker.getContextualType.gen(node))));
  }

  /** The declarations each `(type, name)` reaches as a slot member. */
  slotMembers(asks: readonly { readonly type: Type; readonly name: string }[]): DeclKey[][] {
    return this.#settled(this.slotMembersOf(asks));
  }

  /** {@link GraphState.slotMembers} inside a request generator. */
  *slotMembersOf(asks: readonly { readonly type: Type; readonly name: string }[]): APIRequestGenerator<DeclKey[][]> {
    const hits = yield* allOf(asks.map(({ type, name }) => slotProperties(this.world.checker, type, name)));
    const flat = yield* this.declarationsOf(hits.flat());
    let at = 0;
    return hits.map((symbols) => {
      const keys = flat.slice(at, at + symbols.length).flat();
      at += symbols.length;
      return keys;
    });
  }

  // One generator settled as its own batch: the one body a sync method and its generator twin share.
  #settled<T>(request: APIRequestGenerator<T>): T {
    const [answered] = this.batch([request]);
    return answered as T;
  }

  /** Every member a value's type has, through a union's arms. */
  *membersOf(type: Type): APIRequestGenerator<readonly NativeSymbol[]> {
    const out: NativeSymbol[] = [];
    for (const arm of yield* constituents(type)) {
      if (!isPrimitive(arm)) {
        out.push(...(yield* this.world.propertiesOfTypeOf(arm)));
      }
    }
    return out;
  }

  /** The declarations of every member each type has, once per type for the build. */
  memberDeclarations(types: readonly Type[]): readonly (readonly DeclKey[])[] {
    return this.#settled(this.memberDeclarationsOf(types));
  }

  /** {@link GraphState.memberDeclarations} inside a request generator. Two generators that ask one type together each
   *  walk it, and both keep the same answer. */
  *memberDeclarationsOf(types: readonly Type[]): APIRequestGenerator<readonly (readonly DeclKey[])[]> {
    const fresh = [...new Map(types.filter((type) => !this.#members.has(type.id)).map((type) => [type.id, type])).values()];
    const lists = yield* allOf(fresh.map((type) => this.membersOf(type)));
    const keys = yield* this.declarationsOf(lists.flat());
    let at = 0;
    for (const [index, type] of fresh.entries()) {
      const count = lists[index]?.length ?? 0;
      this.#members.set(type.id, [...new Set(keys.slice(at, at + count).flat())]);
      at += count;
    }
    return types.map((type) => this.#members.get(type.id) ?? []);
  }

  /** The origin of each property name on each type, once per `(type, name)`: one walk per start type carries every
   *  name asked of it, since the names share the type's expansion. */
  origins(asks: readonly { readonly type: Type; readonly name: string }[]): OriginWalk[] {
    const ask = (): OriginWalk[] => this.#settled(this.originsOf(asks));
    return this.session.phase("origin", ask);
  }

  /** {@link GraphState.origins} inside a request generator. */
  *originsOf(asks: readonly { readonly type: Type; readonly name: string }[]): APIRequestGenerator<OriginWalk[]> {
    const groups = new Map<number, { readonly type: Type; readonly names: Set<string> }>();
    for (const { type, name } of asks) {
      if (this.#origins.has(originKey(type, name))) {
        continue;
      }
      const group = groups.get(type.id) ?? { type, names: new Set<string>() };
      group.names.add(name);
      groups.set(type.id, group);
    }
    const pending = [...groups.values()].map(({ type, names }) => ({ type, names: [...names] }));
    const walks = yield* allOf(pending.map(({ type, names }) => this.resolver.originsOf(type, names)));
    for (const [at, { type, names }] of pending.entries()) {
      for (const [index, name] of names.entries()) {
        this.#origins.set(originKey(type, name), walks[at]?.[index] ?? EXHAUSTED);
      }
    }
    return asks.map(({ type, name }) => {
      const walk = this.#origins.get(originKey(type, name)) ?? EXHAUSTED;
      this.count(walk.decls.length > 0 ? "origin recovered" : `origin ${walk.end}`);
      if (walk.decls.length > 0) {
        this.peak("origin depth", walk.depth);
      }
      return walk;
    });
  }
}

/** The literal values a type can hold (a string, number or boolean literal union), or null for a wide type. */
export function* literalValues(type: Type | undefined): APIRequestGenerator<readonly string[] | null> {
  if (type === undefined) {
    return null;
  }
  const out: string[] = [];
  for (const arm of yield* constituents(type)) {
    if (hasFlag(arm.flags, TypeFlags.Undefined) || hasFlag(arm.flags, TypeFlags.Null)) {
      continue;
    }
    if (arm.isStringLiteralType() || arm.isNumberLiteralType() || arm.isBooleanLiteralType()) {
      out.push(String(arm.value));
    } else {
      return null;
    }
  }
  return out;
}

/** The member names a computed key (`[KEY]`, `[Symbol.dispose]`) can be, from the key's type: each literal it can be,
 *  or the name of the member a unique symbol declares. A wide key names no one member. */
export function* computedKeyNames(type: Type | undefined): APIRequestGenerator<readonly string[]> {
  if (type !== undefined && hasFlag(type.flags, TypeFlags.UniqueESSymbol)) {
    const symbol = yield* type.getSymbol.gen();
    return symbol === undefined ? [] : [symbolMemberName(symbol)];
  }
  return (yield* literalValues(type)) ?? [];
}

const originKey = (type: Type, name: string): string => `${String(type.id)}:${name}`;
