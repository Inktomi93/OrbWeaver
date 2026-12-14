// The member findings judged the way the fields scan judges its rows. Each row is split by the review ledger
// (../../ledger/ledger.ts, the `members` family): a row a deliberate cover or its own deliberate entry excuses reports apart with
// its cite, a row with any other verdict reports apart with that verdict, and a verdict whose item closed while its row
// still reports is stale. A schema key that only validates outside input reports apart. Each other row carries its
// proposed sort (field-sort.ts), every place its value is sent, and the literal search of a row the sort calls dead
// (literal-hits.ts). A row's key is `file:Home.member` (analyse.ts memberKey), so the graph, fields and member scans
// share one ledger family.
//
// - A row's own sites are its declaration's name and every production site the build recorded for it (state.ts
//   roleSites), keyed by literal-hits.ts ownSiteKey as the search keys a hit there: those hits are no new evidence.
// - A row is searched by the word it is read by (literal-hits.ts searchedWord), never its label: a computed member by
//   its key's value, a quoted one by its text. A private member is never searched, since no string reaches it.
// - A member the plugin SDK publishes is received by guests, never judged (analyse.ts lists it apart).
// - A member the product sends to a provider request and never reads is received by the provider where a law, ADR or
//   README line names it (field-sort.ts providerCite); with no such line it stays a judged row.
// - A tRPC mutation's one-member output is the procedure's whole answer: its unread member is acknowledged, never judged.
// - A member the product never reads and sends only to an observability sink (boundaries.ts OBSERVABILITY_SINKS: a log
//   line, the observability home's declarations) is observed by the operator, and needs no judging. The
//   sink is each send's resolved target, never the member's or the value's name. A row's sends are its own and those
//   the carry hands it from each member its value fills, for the sent list, the observed split and the provider alike.
//   A ledger verdict outranks the observed split: an observed row with a verdict reports under it.
// - A member a Drizzle JSON column persists names that column (persisted.ts): a stored row keeps it, so its row says so
//   whatever its bucket, and the sort never calls it dead (field-sort.ts).

import type { JsxAttribute, Node, PropertyAssignment, PropertyDeclaration, SourceFile } from "@typescript/native/ast";
import {
  getTokenAtPosition,
  isArrayLiteralExpression,
  isCallExpression,
  isIdentifier,
  isInterfaceDeclaration,
  isJsxAttribute,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isSourceFile,
  isStringLiteral,
  isTemplateExpression,
  isTypeLiteralNode,
  SyntaxKind,
  skipTrivia,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol } from "@typescript/native/sync";
import { all } from "@typescript/native/sync";
import type { Analysis, Finding, MemberBucket } from "../../engine/analyse.ts";
import { isMember, MEMBER_BUCKETS, memberHome, memberKey } from "../../engine/analyse.ts";
import type { SendDestination } from "../../engine/boundaries.ts";
import { OBSERVABILITY_SINKS } from "../../engine/boundaries.ts";
import type { Graph } from "../../engine/build.ts";
import type { DeclKey } from "../../engine/decl-key.ts";
import { declKeyParts } from "../../engine/decl-key.ts";
import { declaredNameOf, nodeAt } from "../../engine/declared.ts";
import type { FieldPromise, PromiseField, SortEvidence, Verdict } from "../../engine/field-sort.ts";
import { FieldSort, homeAliases, promiseFacts } from "../../engine/field-sort.ts";
import type { WalkScope } from "../../engine/files-scope.ts";
import { DRIZZLE_PACKAGE, DRIZZLE_RETURNING, libraryNames, TRPC_MUTATION, TRPC_OUTPUT, TRPC_SERVER } from "../../engine/library-names.ts";
import type { LiteralEvidence, LiteralStage } from "../../engine/literal-hits.ts";
import { literalStageOf, ownSiteKey, searchedWord } from "../../engine/literal-hits.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { childrenOf, walkNodes } from "../../engine/native.ts";
import type { PluginSources } from "../../engine/plugin-surface.ts";
import { allOf, Resolver, unwrap } from "../../engine/resolve.ts";
import type { Role } from "../../engine/roles.ts";
import { READS } from "../../engine/roles.ts";
import type { DeclInfo } from "../../engine/sites.ts";
import { isDeclKey } from "../../engine/sites.ts";
import type { GraphFacts, RoleSite } from "../../engine/state.ts";
import { inProduct, productReader } from "../../engine/state.ts";
import { siteLine } from "../../engine/why.ts";
import { isProduction, programsApart } from "../../engine/worlds.ts";
import type { DeliberateMark, Ledger, LedgerSplit } from "../../ledger/ledger.ts";
import { isCoverEntry, splitRows } from "../../ledger/ledger.ts";
import { persistedMembers } from "./persisted.ts";

/** The review ledger a member row is split by. */
export interface MemberRulings {
  readonly ledger: Ledger;
}

/** No ruling: every member row reports as unwired. */
export const NO_RULINGS: MemberRulings = { ledger: [] };

const MEMBER_ORIGINS = ["type", "schema"] as const;
/** `type`: a member of an interface, an object type or a class. `schema`: a key of a zod object schema with no type twin. */
type MemberOrigin = (typeof MEMBER_ORIGINS)[number];

/** One member finding as a row the lists can name, with its sort, its sends and its literal search. */
export interface MemberRow {
  readonly key: string;
  readonly bucket: MemberBucket;
  readonly file: string;
  readonly line: number;
  readonly home: string;
  readonly member: string;
  readonly origin: MemberOrigin;
  readonly note: string | null;
  /** Sites outside the product that read or write it: tests, tooling and scripts. */
  readonly tests: number;
  /** The first production sites that write it, then read it, `file:line`. */
  readonly sample: readonly string[];
  /** Each place the member's value leaves the process, `destination file:line`, then the receiver when one is named. */
  readonly sent: readonly string[];
  /** The JSON columns that persist it, `table.column`: rows already stored hold it. */
  readonly stored: readonly string[];
  readonly verdict: Verdict;
  readonly evidence: SortEvidence;
  /** The literal search of a row the sort called dead; null for a row it sorted otherwise. */
  readonly literal: LiteralEvidence | null;
}

const RECEIVERS = ["plugin-sdk", "provider"] as const;
/** `plugin-sdk`: the published SDK declares it for guests. `provider`: it rides a provider request and a doc names it. */
type Receiver = (typeof RECEIVERS)[number];

/** A member no production code reads that a receiver outside the tree reads. */
interface ReceivedRow {
  readonly key: string;
  readonly file: string;
  readonly line: number;
  readonly home: string;
  readonly member: string;
  readonly receiver: Receiver;
  /** The SDK declaration that publishes it, or the doc line that names the provider field, `file:line`. */
  readonly cite: string;
}

/** The member rows split by the review ledger, the validate-only schema keys, the acknowledgements and the received
 *  members apart. */
export type JudgedMembers = LedgerSplit<MemberRow> & {
  readonly deliberate: readonly (MemberRow & DeliberateMark)[];
  readonly validated: readonly MemberRow[];
  readonly acknowledged: readonly MemberRow[];
  /** Never-read members whose every send is an observability sink. */
  readonly observed: readonly MemberRow[];
  readonly received: readonly ReceivedRow[];
  /** The literal search over every dead row, or null for a root with no git index or no wired member to control it. */
  readonly literalStage: LiteralStage | null;
};

const VALIDATED: MemberBucket = "member-validated";
const READ_ONLY: MemberBucket = "member-read-only";
// The buckets of a member the product writes or sends and never reads: an acknowledgement is one of these.
const NEVER_READ: ReadonlySet<MemberBucket> = new Set<MemberBucket>(["member-write-only", "member-sent-only"]);
// The roles a site outside the product gives that the row's `tests` count: a use of the data, never a key or a send.
const USES: ReadonlySet<Role> = new Set<Role>([...READS, "write"]);
const SAMPLE = 3;
const PROVIDER: SendDestination = "provider";

// A row before its literal search, with what the search needs: the word it is searched by, null for a private name.
type Sorted = Omit<MemberRow, "literal"> & { readonly known: readonly string[]; readonly neverWritten: boolean; readonly word: string | null };

// The program's text at each site the judge reads: word offsets, lines and the value a write gives. A file the merged
// program does not hold is read from the separate program (worlds.ts WORLDS_APART) that does, opened on first need and
// closed when the judge ends.
class Sources implements Disposable {
  readonly #world: NativeWorld;
  readonly #files = new Map<string, SourceFile | undefined>();
  readonly #apart = new DisposableStack();
  readonly #opened: NativeWorld[] = [];
  #unopened: string[] | undefined;
  // The program each name node it handed out came from, which alone can resolve a computed name.
  readonly #named = new Map<Node, NativeWorld>();

  constructor(world: NativeWorld) {
    this.#world = world;
  }

  [Symbol.dispose](): void {
    this.#apart.dispose();
  }

  #holder(file: string): NativeWorld | undefined {
    if (this.#world.has(file)) {
      return this.#world;
    }
    const open = this.#opened.find((world) => world.has(file));
    if (open !== undefined) {
      return open;
    }
    this.#unopened ??= [...programsApart(this.#world.worldConfigs)];
    for (let config = this.#unopened.shift(); config !== undefined; config = this.#unopened.shift()) {
      const world = this.#apart.use(this.#world.openBeside(config));
      this.#opened.push(world);
      if (world.has(file)) {
        return world;
      }
    }
    return undefined;
  }

  #source(file: string): SourceFile | undefined {
    return this.#files.getOrInsertComputed(file, () => this.#holder(file)?.source(file));
  }

  // A site the build recorded in a file a program holds, keyed as the search keys a hit on the name starting there.
  offset(file: string, at: number): string {
    const source = this.#source(file);
    if (source === undefined) {
      throw new Error(`member judge: a role site sits in ${file}, which no program holds`);
    }
    return ownSiteKey(source, file, at);
  }

  // A declaration's own name node; every member finding is a named declaration.
  name(key: DeclKey): Node {
    const world = this.#holder(declKeyParts(key).file) ?? this.#world;
    const name = declaredNameOf(world, key);
    if (name === undefined) {
      throw new Error(`member judge: the declaration ${key} has no name`);
    }
    this.#named.set(name, world);
    return name;
  }

  // The word each name node is searched by, each asked of the program its node came from: the judge's own program in
  // the batch the judge runs in, a program apart in a batch of its own.
  *words(names: readonly Node[]): APIRequestGenerator<readonly (string | null)[]> {
    const worldOf = (name: Node): NativeWorld => this.#named.get(name) ?? this.#world;
    const words = new Map<Node, string | null>();
    for (const world of new Set(names.map(worldOf))) {
      const own = names.filter((name) => worldOf(name) === world);
      const asked = own.map((name) => searchedWord(world, name));
      const found = world === this.#world ? yield* allOf(asked) : world.batch(asked);
      for (const [at, name] of own.entries()) {
        words.set(name, found[at] ?? null);
      }
    }
    return names.map((name) => words.get(name) ?? null);
  }

  located(file: string, at: number): string {
    return `${file}:${String(siteLine(this.#holder(file) ?? this.#world, file, at))}`;
  }

  // Whether a write site gives the member a literal: a key's or a field's initializer, or a JSX attribute's, through
  // `as`, `satisfies` and parentheses.
  handWritten(file: string, at: number): boolean {
    const source = this.#source(file);
    if (source === undefined) {
      return false;
    }
    let holder: Node = getTokenAtPosition(source, skipTrivia(source.text, at));
    while (!(isSourceFile(holder) || isValueHolder(holder))) {
      holder = holder.parent;
    }
    const value = unwrap(isValueHolder(holder) ? holder.initializer : undefined);
    return value !== undefined && isLiteral(value);
  }
}

const isValueHolder = (node: Node): node is PropertyAssignment | PropertyDeclaration | JsxAttribute =>
  isPropertyAssignment(node) || isPropertyDeclaration(node) || isJsxAttribute(node);

const isLiteral = (node: Node): boolean =>
  isStringLiteral(node) ||
  isNoSubstitutionTemplateLiteral(node) ||
  isNumericLiteral(node) ||
  isObjectLiteralExpression(node) ||
  isArrayLiteralExpression(node) ||
  isTemplateExpression(node) ||
  node.kind === SyntaxKind.TrueKeyword ||
  node.kind === SyntaxKind.FalseKeyword;

const sendLine = (site: RoleSite, sources: Sources): readonly string[] =>
  site.role === "escape" ? [[site.destination, sources.located(site.file, site.at), ...(site.receiver === null ? [] : [site.receiver])].join(" ")] : [];

// What a value of one member reaches through flows and twins: the members it fills, for the settings promise.
function carriesInto(facts: GraphFacts): ReadonlyMap<string, ReadonlySet<string>> {
  const into = new Map<string, Set<string>>();
  const add = (from: string, to: string): void => {
    into.set(from, (into.get(from) ?? new Set()).add(to));
  };
  for (const [slot, values] of [...facts.flows, ...facts.columnFlows]) {
    for (const value of values) {
      add(value, slot);
    }
  }
  for (const [a, b] of facts.twins) {
    add(a, b);
    add(b, a);
  }
  return into;
}

/** Every member the graph declares with its row key, as the promise test, the sibling test and the member scan read it.
 *  Union arms that name one member under one home are each their own row, keyed apart by the arm's tag
 *  ({@link memberKey}). A member is named as it is at run time, a computed key by the literal its key's type names,
 *  since a doc names the key a request carries, never the constant that spells it. */
export function declaredMembers(facts: GraphFacts): readonly (PromiseField & { readonly decl: DeclKey })[] {
  return declaredOf.getOrInsertComputed(facts, () => sortedMembers(facts));
}

// A built graph's facts never change, so its sorted member list is made once for the judge, its verdicts and the scan.
const declaredOf = new WeakMap<GraphFacts, readonly (PromiseField & { readonly decl: DeclKey })[]>();

function sortedMembers(facts: GraphFacts): readonly (PromiseField & { readonly decl: DeclKey })[] {
  return [...facts.decls]
    .flatMap(([decl, info]) => (isMember(info) ? [{ decl, info, pos: declKeyParts(decl).pos }] : []))
    .sort((a, b) => a.info.file.localeCompare(b.info.file) || a.pos - b.pos)
    .map(({ decl, info }) => ({
      decl,
      key: memberKey(facts.decls, info),
      file: info.file,
      line: info.line,
      home: memberHome(facts.decls, info),
      member: facts.memberKeyNames.get(decl) ?? info.name,
      keys: [decl],
    }));
}

interface Found {
  readonly decl: DeclKey;
  readonly info: DeclInfo;
  readonly row: Pick<MemberRow, "key" | "file" | "line" | "home" | "member" | "origin" | "note">;
}

// A member finding with its declaration; analyse.ts files each under its own declaration's key.
function foundRow(facts: GraphFacts, keyOf: ReadonlyMap<DeclKey, string>, { key, label, note }: Finding): Found {
  const info = key !== null && isDeclKey(key) ? facts.decls.get(key) : undefined;
  const rowKey = key !== null && isDeclKey(key) ? keyOf.get(key) : undefined;
  if (info === undefined || rowKey === undefined || key === null || !isDeclKey(key)) {
    throw new Error(`member finding ${label} names no declared member`);
  }
  const origin: MemberOrigin = info.schemaKey ? "schema" : "type";
  return { decl: key, info, row: { key: rowKey, file: info.file, line: info.line, home: memberHome(facts.decls, info), member: info.name, origin, note } };
}

// The positive control of the literal search: the first wired member, in key order, named by an identifier, whose text is
// the word it is searched by. A computed or quoted name could spell no word and fail the control for that reason alone.
function wiredControl(
  wired: readonly (PromiseField & { readonly decl: DeclKey })[],
  sources: Sources,
): { readonly key: string; readonly member: string; readonly known: readonly string[] } | undefined {
  for (const { decl, key, file, member } of wired) {
    const name = sources.name(decl);
    if (isIdentifier(name)) {
      return { key, member, known: [sources.offset(file, name.pos)] };
    }
  }
  return undefined;
}

const ZOD_SHAPE = "shape";

// What one walk of the production files finds for the acknowledgements: the schema each `.output(schema)` names on a
// procedure chain that a later `.mutation(...)` ends (the mutation's answer), and the one key of each one-key Drizzle
// `.returning({ key: column })`.
interface Acknowledging {
  readonly outputs: readonly Node[];
  readonly returning: readonly PropertyAssignment[];
}

function acknowledgingSites(world: NativeWorld): Acknowledging {
  const outputs: Node[] = [];
  const returning: PropertyAssignment[] = [];
  const names = libraryNames(world);
  const trpcVerb = (name: Node, verb: string): boolean => isIdentifier(name) && name.text === verb && names.declaredBy(name, TRPC_SERVER);
  for (const file of world.files.filter((source) => isProduction(world.fileOfSource(source)))) {
    const visit = (node: Node): boolean => {
      const [schema] =
        isCallExpression(node) && isPropertyAccessExpression(node.expression) && trpcVerb(node.expression.name, TRPC_OUTPUT) ? node.arguments : [];
      let at: Node = node;
      while (schema !== undefined && isPropertyAccessExpression(at.parent) && at.parent.expression === at && isCallExpression(at.parent.parent)) {
        if (trpcVerb(at.parent.name, TRPC_MUTATION)) {
          outputs.push(schema);
          break;
        }
        at = at.parent.parent;
      }
      const key = soleReturningKey(node, names);
      if (key !== undefined) {
        returning.push(key);
      }
      return true;
    };
    walkNodes(childrenOf(file), visit);
  }
  return { outputs, returning };
}

// The declarations of the one key of each one-key mutation output schema, read off the schema's `shape`, with each
// key's `satisfies` twin: a twinned key is judged at its type's member.
function* acknowledgements(
  { world, resolver }: { readonly world: NativeWorld; readonly resolver: Resolver },
  facts: GraphFacts,
  outputs: readonly Node[],
): APIRequestGenerator<ReadonlySet<DeclKey>> {
  const { checker } = world;
  const keys = yield* allOf(
    outputs.map(function* (schema): APIRequestGenerator<NativeSymbol | undefined> {
      // zod declares `shape`: a library member, so no resolver lookup
      const shape = yield* checker.getPropertyOfType.gen(yield* checker.getTypeAtLocation.gen(schema), ZOD_SHAPE);
      const members = shape === undefined ? [] : yield* checker.getPropertiesOfType.gen(yield* checker.getTypeOfSymbol.gen(shape));
      return members.length === 1 ? members[0] : undefined;
    }),
  );
  const own = new Set((yield* resolver.declarationsOf(keys)).flat());
  for (const [a, b] of facts.twins) {
    if (own.has(a)) {
      own.add(b);
    } else if (own.has(b)) {
      own.add(a);
    }
  }
  return own;
}

// The key of a Drizzle `.returning({ key: column })` call whose projection has that one key.
function soleReturningKey(node: Node, names: ReturnType<typeof libraryNames>): PropertyAssignment | undefined {
  if (!(isCallExpression(node) && isPropertyAccessExpression(node.expression))) {
    return undefined;
  }
  const method = node.expression.name;
  const [projection] = isIdentifier(method) && method.text === DRIZZLE_RETURNING && names.declaredBy(method, DRIZZLE_PACKAGE) ? node.arguments : [];
  const [key, ...rest] = projection !== undefined && isObjectLiteralExpression(projection) ? projection.properties : [];
  return key !== undefined && rest.length === 0 && isPropertyAssignment(key) ? key : undefined;
}

// The one key of each one-key `.returning({ key: column })` a Drizzle write answers with, and every member its value
// fills on the way out: a RETURNING needs a column, and its caller counts the rows the write answered with.
function returningAcknowledgements(
  { world, resolver }: { readonly world: NativeWorld; readonly resolver: Resolver },
  facts: GraphFacts,
  returning: readonly PropertyAssignment[],
): ReadonlySet<DeclKey> {
  const own: DeclKey[] = returning.map((key) => resolver.keyOf(key));
  // the answer stays one key only while each type it fills declares that one member: a wider row it lands in, such as
  // a table's row or a view, is data its own readers judge
  const sole = (key: DeclKey): boolean => {
    const source = world.source(declKeyParts(key).file);
    const { parent } = (source === undefined ? undefined : nodeAt(source, declKeyParts(key))) ?? {};
    return parent !== undefined && (isTypeLiteralNode(parent) || isInterfaceDeclaration(parent)) && parent.members.length === 1;
  };
  const fills = new Map<DeclKey, DeclKey[]>();
  for (const [slot, values] of facts.flows) {
    for (const value of sole(slot) ? values : []) {
      fills.getOrInsert(value, []).push(slot);
    }
  }
  const out = new Set(own);
  for (let at = own.pop(); at !== undefined; at = own.pop()) {
    for (const slot of (fills.get(at) ?? []).filter((filled) => !out.has(filled))) {
      out.add(slot);
      own.push(slot);
    }
  }
  return out;
}

// Every member declaration an acknowledgement reads: a one-key mutation output's key, or a one-key RETURNING's.
function* acknowledged(asking: { readonly world: NativeWorld; readonly resolver: Resolver }, facts: GraphFacts): APIRequestGenerator<ReadonlySet<DeclKey>> {
  const sites = acknowledgingSites(asking.world);
  return new Set([...(yield* acknowledgements(asking, facts, sites.outputs)), ...returningAcknowledgements(asking, facts, sites.returning)]);
}

// What a row's declaration's role sites give the report: the product's sites, and how many sites outside it use the data.
function siteFacts(facts: GraphFacts, decl: DeclKey): { readonly product: readonly RoleSite[]; readonly tests: number } {
  const sites = facts.roleSites.get(decl) ?? [];
  return {
    product: sites.filter(({ file }) => inProduct(facts, file)),
    tests: sites.filter(({ file, role }) => !productReader(file) && USES.has(role)).length,
  };
}

// The members whose sends a member's value takes, by the carry's own links (analyse.ts settleRoles): a send of a slot
// sends the value member that filled it, and a zod twin's halves send each other.
function sendSources(facts: GraphFacts): ReadonlyMap<DeclKey, readonly DeclKey[]> {
  const from = new Map<DeclKey, DeclKey[]>();
  const add = (to: DeclKey, source: DeclKey): void => {
    from.getOrInsert(to, []).push(source);
  };
  for (const [slot, values] of facts.flows) {
    for (const value of values) {
      add(value, slot);
    }
  }
  for (const [a, b] of facts.twins) {
    add(a, b);
    add(b, a);
  }
  return from;
}

// A row's product sends: its own, and each one the carry hands it from a member its value fills, so a value that
// fills an observed log field is sent where that field is.
function productSends(facts: GraphFacts, sources: ReadonlyMap<DeclKey, readonly DeclKey[]>, decl: DeclKey, product: readonly RoleSite[]): readonly RoleSite[] {
  const sends = product.filter(({ role }) => role === "escape");
  const seen = new Set<DeclKey>([decl]);
  for (let queue = [...(sources.get(decl) ?? [])], at = queue.pop(); at !== undefined; at = queue.pop()) {
    if (seen.has(at)) {
      continue;
    }
    seen.add(at);
    sends.push(...(facts.roleSites.get(at) ?? []).filter(({ role, file }) => role === "escape" && inProduct(facts, file)));
    queue.push(...(sources.get(at) ?? []));
  }
  return sends;
}

// Whether a row has sends and each one reaches an observability sink.
function onlyObserved(sends: readonly RoleSite[]): boolean {
  return sends.length > 0 && sends.every((site) => site.role === "escape" && OBSERVABILITY_SINKS.has(site.destination));
}

const sampleOf = (sites: readonly RoleSite[], sources: Sources): readonly string[] =>
  [...sites.filter(({ role }) => role === "write"), ...sites.filter(({ role }) => READS.has(role))]
    .slice(0, SAMPLE)
    .map(({ file, at }) => sources.located(file, at));

/** What the member judge reads: the tree, its graph and analysis, the program, and the prefixes the run reports. */
export interface MemberJudging {
  readonly root: string;
  readonly graph: Graph;
  readonly analysis: Analysis;
  readonly world: NativeWorld;
  readonly scope?: WalkScope;
  /** The run's one read of the plugin sources, when a run made one. */
  readonly plugins?: () => PluginSources;
}

/** Judge the member buckets of `analysis`: split them by `rulings` (reading which items are open from `root`'s
 *  docs/work), sort each row, name where it is sent, and search every dead row's name over the tree. `scope` is the
 *  prefixes the run reports, null for the whole tree: a stale verdict is named only under them. */
export function judgeMembers(judging: MemberJudging, rulings: MemberRulings): JudgedMembers {
  const [judged] = judging.world.batch([judgeMembersOf({ ...judging, resolver: new Resolver(judging.world) }, rulings)]);
  if (judged === undefined) {
    throw new Error("member judge: the batch settled no judgement");
  }
  return judged;
}

/** {@link judgeMembers} inside a request generator, resolving through `resolver`, which the caller builds before its
 *  batch. */
export function* judgeMembersOf(
  { root, graph, analysis, world, scope = null, plugins, resolver }: MemberJudging & { readonly resolver: Resolver },
  rulings: MemberRulings,
): APIRequestGenerator<JudgedMembers> {
  const { facts } = graph;
  using sources = new Sources(world);
  const members = declaredMembers(facts);
  const keyOf = new Map(members.map(({ decl, key }) => [decl, key]));
  const found = MEMBER_BUCKETS.flatMap((bucket) =>
    analysis[bucket].map((finding) => {
      const { row, ...rest } = foundRow(facts, keyOf, finding);
      return { ...rest, row: { ...row, bucket } };
    }),
  );
  const published = analysis.published.map((finding) => ({ ...foundRow(facts, keyOf, finding), cite: finding.note }));
  const reported = new Set([...found, ...published].map(({ row }) => row.key));
  const wiredHomes = new Set(members.filter(({ file, key }) => inProduct(facts, file) && !reported.has(key)).map(({ file, home }) => `${file}:${home}`));
  const aliases = homeAliases(root);
  const promises = promiseFacts(members, carriesInto(facts), aliases);
  // the name a doc matches a row by: its run-time name, which a row's own label does not spell for a computed key
  const spoken = new Map(members.map(({ decl, member }) => [decl, member]));
  const docMember = (decl: DeclKey, row: { readonly member: string }): string => spoken.get(decl) ?? row.member;
  const promised = new Map(
    found.map(({ decl, row }): [string, FieldPromise] => [row.key, promises({ ...row, member: docMember(decl, row), line: 0, keys: [] })]),
  );
  const sorter = new FieldSort(
    root,
    found.map(({ decl, row }) => ({ key: row.key, home: row.home, member: docMember(decl, row), onlyHome: promised.get(row.key)?.onlyHome ?? false })),
    aliases,
  );
  const sdkReceived: readonly ReceivedRow[] = published.flatMap(({ row, cite }) =>
    cite === null ? [] : [{ key: row.key, file: row.file, line: row.line, home: row.home, member: row.member, receiver: "plugin-sdk", cite }],
  );
  const senders = sendSources(facts);
  const facted = found.map((entry) => {
    const own = siteFacts(facts, entry.decl);
    return {
      ...entry,
      promise: promised.get(entry.row.key) ?? { onlyHome: false, siblings: [], setting: null, namedSetting: null },
      ...own,
      sends: productSends(facts, senders, entry.decl, own.product),
      name: sources.name(entry.decl),
    };
  });
  // A read-only row's question is its writer, which no outside reader answers.
  const providerReceived = facted.flatMap(({ decl, row, promise, sends }): ReceivedRow[] => {
    const sentThere = row.bucket !== READ_ONLY && sends.some((site) => site.role === "escape" && site.destination === PROVIDER);
    const cite = sentThere ? sorter.providerCite({ ...row, member: docMember(decl, row), ...promise }) : null;
    return cite === null ? [] : [{ key: row.key, file: row.file, line: row.line, home: row.home, member: row.member, receiver: "provider", cite }];
  });
  const providerKeys = new Set(providerReceived.map(({ key }) => key));
  const received = [...sdkReceived, ...providerReceived];
  const judged = facted.filter(({ row }) => !providerKeys.has(row.key));
  // the three reads stand apart, so they share rounds
  const [words, persisted, acknowledging] = yield* all(
    sources.words(judged.map(({ name }) => name)),
    persistedMembers(world, resolver),
    acknowledged({ world, resolver }, facts),
  );
  const sorted = judged.map(({ decl, info, row, name, promise, product, sends, tests }, at): Sorted => {
    // two walks can send one value from one site to one destination
    const sent = [...new Set(sends.flatMap((site) => sendLine(site, sources)))];
    const handAuthored = product.some(({ role, file, at: site }) => role === "write" && sources.handWritten(file, site));
    const stored = persisted.get(decl) ?? [];
    const { verdict, evidence } = sorter.sort({
      ...row,
      member: docMember(decl, row),
      ...promise,
      handAuthored,
      siblingsUsed: wiredHomes.has(`${row.file}:${row.home}`),
      sent,
      stored,
    });
    const known = [sources.offset(info.file, name.pos), ...product.map((site) => sources.offset(site.file, site.at))];
    const sample = sampleOf(product, sources);
    return { ...row, tests, sample, sent, stored, verdict, evidence, known, neverWritten: row.bucket === READ_ONLY, word: words[at] ?? null };
  });
  const control = wiredControl(
    members.filter(({ file, key }) => inProduct(facts, file) && !reported.has(key)).sort((a, b) => a.key.localeCompare(b.key)),
    sources,
  );
  const searched = sorted.flatMap((row) => (row.word === null ? [] : [{ ...row, member: row.word }]));
  const staged =
    control === undefined
      ? { rows: searched.map((row) => ({ ...row, literal: null })), stage: null }
      : yield* literalStageOf({ root, world, ...(plugins === undefined ? {} : { readPlugins: plugins }) }, { rows: searched, control }, resolver);
  const literals = new Map(searched.map((row, at) => [row.key, staged.rows[at]] as const));
  const rows = sorted.map(({ known: _known, neverWritten: _neverWritten, word: _word, ...row }): MemberRow => {
    const searchedRow = literals.get(row.key);
    return { ...row, verdict: searchedRow?.verdict ?? row.verdict, literal: searchedRow?.literal ?? null };
  });
  const acknowledgedKeys = new Set(judged.filter(({ decl, row }) => NEVER_READ.has(row.bucket) && acknowledging.has(decl)).map(({ row }) => row.key));
  const observedKeys = new Set(
    judged.filter(({ row, sends }) => !acknowledgedKeys.has(row.key) && NEVER_READ.has(row.bucket) && onlyObserved(sends)).map(({ row }) => row.key),
  );
  // A validated, acknowledged or observed row is read by its outside input, its acknowledgement or its observer, so it
  // takes no verdict and never asks for one again; a cover still excuses it.
  const apart = ({ bucket, key }: MemberRow): boolean => bucket === VALIDATED || acknowledgedKeys.has(key) || observedKeys.has(key);
  const sides = (row: MemberRow): readonly MemberRow[] => [row];
  const split = splitRows(
    rows.filter((row) => !apart(row)),
    { ledger: rulings.ledger, scan: "members", root, scope, sides },
  );
  const kept = splitRows(rows.filter(apart), { ledger: rulings.ledger.filter(isCoverEntry), scan: "members", root, scope, sides });
  return {
    ...split,
    deliberate: [...split.deliberate, ...kept.deliberate],
    validated: kept.unwired.filter(({ bucket }) => bucket === VALIDATED),
    acknowledged: kept.unwired.filter(({ key }) => acknowledgedKeys.has(key)),
    observed: kept.unwired.filter(({ key }) => observedKeys.has(key)),
    received,
    literalStage: staged.stage,
  };
}

/** The sort's verdict of each member declaration a judge under {@link NO_RULINGS} kept, whichever list holds its row. A
 *  member the judge sets apart as received has no verdict and is absent. */
export function verdictsByDecl(graph: Graph, members: JudgedMembers): ReadonlyMap<DeclKey, Verdict> {
  const declOf = new Map(declaredMembers(graph.facts).map(({ decl, key }) => [key, decl]));
  return new Map(
    [...members.unwired, ...members.validated, ...members.acknowledged, ...members.observed].flatMap(({ key, verdict }) => {
      const decl = declOf.get(key);
      return decl === undefined ? [] : [[decl, verdict] as const];
    }),
  );
}
