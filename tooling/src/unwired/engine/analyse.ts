// Liveness and member roles over a built graph: what runs from the product's roots, what only a ruling keeps, what only
// operators, consumers or tests reach, what nothing reaches, and what the product does to each live member.
//
// Owner rulings this module holds (roles.ts states the escape and bump rulings; a flow here carries a send on as a send):
// - The dev bridge: a read through our own `declare global` global (`window.__orb`), in code or in a script's text, is a
//   product read, since it reaches the member through the global door. A test that imports the member's module reads it
//   as a test does.
// - Snap's reads count as product reads (state.ts holds the ruling), and so do the reads of a file a product root reaches
//   outside the product's sources, such as a build script's import closure (D357: a script whose output ships). A file
//   under tests/ is never such a closure: the product's dispatch into a test's fake reaches the fake, yet the reach
//   of the product and of a ruling never steps into a file under tests/, so the fake's module and what it alone calls
//   stay the test's.
// - A module runs what its top-level declarations evaluate when it loads, so what an unread effect calls there is reached
//   with the module (sites.ts `evaluatedOnLoad`), and a helper only a function body inside it calls is not. Outside
//   production the unit itself is the module's too, so the unit `export const x = unit()` calls in the testkit is the
//   testkit's. A production module's unread effect reports as `unused-effect`, and a pin outside production keeps nothing.
// - A testkit self-test is a consumer root, yet a unit only self-tests reach, with no test, tool or script outside the
//   testkit reaching it, is `testkit-self-only` and names those self-tests: it exists to keep the testkit's tests alive.
// - Test reads only annotate otherwise: what tests, tooling and scripts do to a member never moves it out of a product bucket.
// - A doc link keeps nothing alive. A `{@link}` to a name declared outside the file's scope is a valid cite under the
//   .claude/rules/comments.md cite grammar when it resolves to one declaration: a bare name one holder declares, or a
//   qualified name whose path, each name held by the one before it or read through the type the name before it declares,
//   ends at one member. It is listed as cross-scope when
//   the cite is ambiguous or its path ends at nothing, and one whose last name is declared nowhere is stale.
// - A class member is judged once its class is live; a member code we do not see calls (a platform-dispatched override,
//   a runtime protocol member) is reached, as is one an `extends` or `implements` clause dispatches.
// - A binding (a local, a parameter, an import binding) is unread when no name but its own reads it, judged in every
//   file as tsc's noUnusedLocals and noUnusedParameters judge it; one whose every reader is code nothing reaches, while
//   its own holder is reached, is read only by dead code and names that code.
// - A shape-only member (an exclusion marker, a `satisfies` check's type literal) and a member the plugin SDK publishes
//   are judged by nothing.
// - A sent field needs a receiver read: a zod schema key nothing in the product reads or writes only validates input
//   from outside the tree, so it reports as member-validated, apart from the dead, and needs no verdict.

import type { StampedVariantAxis } from "@orb/ui/lib";
import { STAMPED_VARIANT_AXES } from "@orb/ui/lib";
import { TONES } from "@orb/ui/tokens";
import { SyntaxKind } from "@typescript/native/ast";
import { placementOf } from "../../floor/shared-facts/placement.ts";
import { PLUGIN_SDK } from "../../floor/shared-facts/plugin-surface.ts";
import { SERVER_SOURCE_ROOT } from "../../floor/shared-facts/source-globs.ts";
import { looksLikeTestFilename } from "../../floor/testing/test-kinds.ts";
import type { Graph } from "./build.ts";
import type { DeclKey } from "./decl-key.ts";
import { declKeyParts } from "./decl-key.ts";
import { publishedBy } from "./plugin-surface.ts";
import type { CarrySink, CarryStep, ReadCredit, Role } from "./roles.ts";
import { NO_ROLES, READS, withRoles } from "./roles.ts";
import type { RootKind } from "./roots.ts";
import type { DeclInfo, GraphKey } from "./sites.ts";
import { isDeclKey, MEMBER_KINDS, moduleFile, moduleKey, UNNAMED } from "./sites.ts";
import { domainName } from "./spellings.ts";
import type { BindingFact, GraphFacts, MemberRoles, ReadonlyEdges, RegistrySite } from "./state.ts";
import { inProduct, productReader, testSource } from "./state.ts";
import type { VariantAxis } from "./variants.ts";
import { isProduction } from "./worlds.ts";

/** The buckets an analysis reports, in report order. */
export const BUCKETS = [
  "dead",
  "kept-by-ruling",
  "operator-only",
  "consumer-only",
  "testkit-only",
  "testkit-self-only",
  "tooling-only",
  "test-direct-only",
  "unused-effect",
  "type-only",
  "variant-value-unused",
  "variant-selector-stale",
  "ambient-unused",
  "ambient-files-walked",
  "doc-link-cross-scope",
  "doc-link-stale",
  "member-write-only",
  "member-sent-only",
  "member-untouched",
  "member-read-only",
  "member-validated",
  "state-never-read",
  "state-never-set",
  "binding-unread",
  "binding-read-only-by-dead",
  "message-receiver-unpaired",
  "module-load-computed",
  "route-param-unread",
  "registry-stale",
  "union-re-spells-a-home",
  "union-slice-of-a-home",
  "union-repeated-no-home",
] as const;
export type Bucket = (typeof BUCKETS)[number];

/** The member buckets verify.ts asks the language service about. */
export const MEMBER_BUCKETS = [
  "member-write-only",
  "member-sent-only",
  "member-untouched",
  "member-read-only",
  "member-validated",
] as const satisfies readonly Bucket[];
export type MemberBucket = (typeof MEMBER_BUCKETS)[number];

// A function or class read only from inside its own span is unread, as tsc judges it: a recursion keeps nothing alive.
function outsideSelf(binding: DeclKey, readers: readonly GraphKey[]): readonly GraphKey[] {
  const own = declKeyParts(binding);
  if (own.kind !== SyntaxKind.FunctionDeclaration && own.kind !== SyntaxKind.ClassDeclaration) {
    return readers;
  }
  return readers.filter((reader) => {
    if (!isDeclKey(reader)) {
      return true;
    }
    const at = declKeyParts(reader);
    return at.file !== own.file || at.pos < own.pos || own.end < at.end;
  });
}

/** One reported entry: its label, its row key, the graph node it names (null for a file or a doc site) and a reason. The
 *  label shows where the entry sits, line included; the row key names it with no line, offset or ordinal, so the review
 *  ledger (tooling/src/unwired/ledger/ledger.ts) keeps its verdict across moves. */
export interface Finding {
  readonly label: string;
  readonly row: string;
  readonly key: GraphKey | null;
  readonly note: string | null;
}

/** The buckets, and apart from them each plugin contract member the SDK publishes that a member bucket would report:
 *  guests read it outside the tree, so it is judged by nothing and only listed, with the SDK declaration as its note. */
export type Analysis = { readonly [B in Bucket]: readonly Finding[] } & { readonly published: readonly Finding[] };

const RUNTIME_UNITS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.VariableDeclaration,
  SyntaxKind.EnumDeclaration,
]);
const TYPE_UNITS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.InterfaceDeclaration, SyntaxKind.TypeAliasDeclaration]);
const AMBIENT_KINDS: ReadonlySet<SyntaxKind> = new Set([...TYPE_UNITS, ...RUNTIME_UNITS, SyntaxKind.PropertySignature, SyntaxKind.MethodSignature]);
// A written `data-*` member reaches the DOM as an attribute: used where a counted reader reads that attribute by name (a
// sheet or string selector, an attribute call, a `dataset` read, a test id lookup), else a send no receiver reads. A
// written `aria-*` member is read by the platform's accessibility tree.
const DATA_ATTRIBUTE = "data-";
const ARIA_ATTRIBUTE = "aria-";
// What another world's role does to a member, as its note says it; a write there adds nothing to a product bucket.
export const OUTSIDE_NOTES: Readonly<Record<Exclude<Role, "write">, string>> = {
  read: "read outside the product: tests or tooling",
  call: "read outside the product: tests or tooling",
  delete: "read outside the product: tests or tooling",
  escape: "sent outside the product: tests or tooling",
  key: "named as a key outside the product: tests or tooling",
};

const MEMBER_JOIN = "|";

// Why a registry site exempts nothing, or null while it names a live declaration.
function staleNote(
  { kind, target, name }: RegistrySite,
  known: { readonly declared: ReadonlySet<string>; readonly serverNames: ReadonlySet<string>; readonly domains: ReadonlySet<string> },
): string | null {
  if (kind === "site") {
    return known.declared.has(`${target}#${name}`) ? null : `${target} declares no ${name}`;
  }
  if (!known.domains.has(target)) {
    return `no server domain ${target}`;
  }
  return known.serverNames.has(domainName(target, name)) ? null : `no server declaration ${name} in ${target}`;
}

// Which union bucket an inline member set lands in, and why; null for a single site with no home to match.
function unionPlacement(
  home: readonly string[],
  slices: readonly string[],
  sites: number,
): { readonly bucket: "union-re-spells-a-home" | "union-slice-of-a-home" | "union-repeated-no-home"; readonly note: string } | null {
  if (home.length > 0) {
    return { bucket: "union-re-spells-a-home", note: `home ${home.join("; ")}` };
  }
  if (slices.length > 0) {
    return { bucket: "union-slice-of-a-home", note: `a slice of ${slices.join("; ")}` };
  }
  return sites > 1 ? { bucket: "union-repeated-no-home", note: "" } : null;
}

const readsIn = (roles: ReadonlySet<Role>): boolean => READS.values().some((read) => roles.has(read));

const isAmbient = (file: string): boolean => file.endsWith(".d.ts") && !file.startsWith(PLUGIN_SDK);

const takeEvery = (): boolean => true;

// What the starts reach along the maps, stepping only into nodes `enters` takes.
function reach(starts: Iterable<GraphKey>, maps: readonly ReadonlyEdges[], enters: (key: GraphKey) => boolean = takeEvery): ReadonlySet<GraphKey> {
  const seen = new Set<GraphKey>();
  const queue: GraphKey[] = [];
  for (const start of starts) {
    if (!seen.has(start)) {
      seen.add(start);
      queue.push(start);
    }
  }
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    for (const map of maps) {
      for (const next of map.get(at) ?? []) {
        if (!seen.has(next) && enters(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
  }
  return seen;
}

// From each module outside production to its top-level variables whose initializer runs on load. A pin outside
// production keeps nothing, so what only a test's pin calls stays dead.
function loadEdges({ decls, pins }: GraphFacts): ReadonlyEdges {
  const pinned = new Set(pins);
  const out = new Map<GraphKey, Set<GraphKey>>();
  for (const [key, { top, effect, file }] of decls) {
    if (top && effect && !isProduction(file) && !pinned.has(key)) {
      out.getOrInsert(moduleKey(file), new Set()).add(key);
    }
  }
  return out;
}

/** What a ruling keeps, each with its reason: published or trusted exports, a knip keep tag, a production compile-time
 *  pin, and a top-level declaration the published plugin surface publishes ({@link publishedBy}). */
export function keptByRuling(graph: Graph): ReadonlyMap<GraphKey, string> {
  const { facts } = graph;
  const why = new Map<GraphKey, string>();
  const exported = new Set<GraphKey>();
  for (const { decl, kind, why: reason } of graph.kept) {
    why.set(decl, `${kind}: ${reason}`);
    exported.add(decl);
  }
  for (const [key, info] of facts.decls) {
    const tag = info.docTags.find((name) => facts.roots.keepTags.includes(name));
    if (tag !== undefined) {
      why.set(key, `tag @${tag}`);
    }
    // only an export reaches a guest: what a published module keeps to itself is judged like any code
    const published = exported.has(key) ? publishedBy(graph.sdk, { file: info.file, home: info.name, member: null }) : null;
    if (published !== null) {
      why.set(key, published);
    }
  }
  for (const pin of facts.pins) {
    if (isProduction(facts.decls.get(pin)?.file ?? "")) {
      why.set(pin, "compile-time pin (a binding unread on purpose)");
    }
  }
  return why;
}

/** Analyse a built graph into its buckets; each role the carry gives a member goes to `onCarry`. */
export function analyse(graph: Graph, onCarry: CarrySink = ignoreCarry): Analysis {
  return new Analyser(graph, onCarry).run();
}

class Analyser {
  readonly #graph: Graph;
  readonly #why = new Map<GraphKey, string>();
  readonly #out = new Map<Bucket, Finding[]>(BUCKETS.map((bucket) => [bucket, []]));
  readonly #publishedRows: Finding[] = [];
  readonly #onCarry: CarrySink;
  #docSources: ReadonlyMap<GraphKey, readonly GraphKey[]> | null = null;

  constructor(graph: Graph, onCarry: CarrySink) {
    this.#graph = graph;
    this.#onCarry = onCarry;
  }

  run(): Analysis {
    this.#rulings();
    const reached = this.#reached();
    this.#liveness(reached);
    this.#docLinks();
    const roles = settleRoles(this.#graph, this.#credits(reached.live), this.#onCarry);
    this.#members(roles, reached.liveTyped);
    this.#bindings(reached);
    for (const { file, line, door } of this.#state.unpairedReceivers) {
      this.#push("message-receiver-unpaired", {
        label: `${file}:${String(line)} ${door}`,
        row: `${file} ${door}`,
        key: null,
        note: "no send reaches it through its door",
      });
    }
    for (const { file, line, argument } of this.#state.computedLoads.filter(({ file: at }) => isProduction(at))) {
      this.#push("module-load-computed", {
        label: `${file}:${String(line)} ${argument}`,
        row: `${file} ${argument}`,
        key: null,
        note: "the graph follows no edge from a computed path",
      });
    }
    for (const { file, line, path, param } of this.#state.unreadRouteParams.filter(({ file: at }) => isProduction(at))) {
      this.#push("route-param-unread", {
        label: `${file}:${String(line)} :${param}`,
        row: `${file} ${path} :${param}`,
        key: null,
        note: `no handler of ${path} reads it`,
      });
    }
    this.#stateTuples(roles);
    this.#ambient();
    this.#variants();
    this.#registries();
    this.#unions();
    const result = (bucket: Bucket): readonly Finding[] => this.#out.get(bucket) ?? [];
    return {
      dead: result("dead"),
      "kept-by-ruling": result("kept-by-ruling"),
      "operator-only": result("operator-only"),
      "consumer-only": result("consumer-only"),
      "testkit-only": result("testkit-only"),
      "testkit-self-only": result("testkit-self-only"),
      "tooling-only": result("tooling-only"),
      "test-direct-only": result("test-direct-only"),
      "unused-effect": result("unused-effect"),
      "type-only": result("type-only"),
      "variant-value-unused": result("variant-value-unused"),
      "variant-selector-stale": result("variant-selector-stale"),
      "ambient-unused": result("ambient-unused"),
      "ambient-files-walked": result("ambient-files-walked"),
      "doc-link-cross-scope": result("doc-link-cross-scope"),
      "doc-link-stale": result("doc-link-stale"),
      "member-write-only": result("member-write-only"),
      "member-sent-only": result("member-sent-only"),
      "member-untouched": result("member-untouched"),
      "member-read-only": result("member-read-only"),
      "member-validated": result("member-validated"),
      "state-never-read": result("state-never-read"),
      "state-never-set": result("state-never-set"),
      "binding-unread": result("binding-unread"),
      "binding-read-only-by-dead": result("binding-read-only-by-dead"),
      "message-receiver-unpaired": result("message-receiver-unpaired"),
      "module-load-computed": result("module-load-computed"),
      "route-param-unread": result("route-param-unread"),
      "registry-stale": result("registry-stale"),
      "union-re-spells-a-home": result("union-re-spells-a-home"),
      "union-slice-of-a-home": result("union-slice-of-a-home"),
      "union-repeated-no-home": result("union-repeated-no-home"),
      published: this.#publishedRows,
    };
  }

  // An ESLint registry site exempts nothing when its file declares no such name, or when its op's owner is no server
  // domain or no server declaration carries the op (tooling/src/floor/shared-facts/ruled-ops.ts jointBatchRulingOf).
  #registries(): void {
    const state = this.#state;
    const declared = new Set([...state.decls.values()].map(({ file, name }) => `${file}#${name}`));
    const server = [...state.decls.values()].filter(({ file }) => file.startsWith(SERVER_SOURCE_ROOT));
    const owned = server.flatMap(({ file, name }) => {
      const domain = placementOf(file)?.domain;
      return domain === undefined || domain === null ? [] : [{ domain, name }];
    });
    const serverNames = new Set([...owned.map(({ domain, name }) => domainName(domain, name)), ...state.serverNames]);
    const domains = new Set(owned.map(({ domain }) => domain));
    for (const site of state.registrySites) {
      const { file, line, target, name } = site;
      const note = staleNote(site, { declared, serverNames, domains });
      if (note !== null) {
        this.#push("registry-stale", { label: `${file}:${String(line)} ${target} ${name}`, row: `${file} ${target} ${name}`, key: null, note });
      }
    }
  }

  // An inline axis (spellings.ts): re-spelling a home's member set, a strict slice of a home, or repeated with no home.
  #unions(): void {
    const state = this.#state;
    const setOf = (members: readonly string[]): string => members.join(MEMBER_JOIN);
    const homes = Map.groupBy(state.unionHomes, ({ members }) => setOf(members));
    const homeSets = [...homes.values()].flatMap((list) =>
      list[0] === undefined ? [] : [{ members: new Set(list[0].members), where: list.map(({ where }) => where) }],
    );
    for (const [set, sites] of Map.groupBy(state.inlineUnions, ({ members }) => setOf(members))) {
      const members = sites[0]?.members ?? [];
      const home = homes.get(set)?.map(({ where }) => where) ?? [];
      const slices =
        home.length > 0
          ? []
          : homeSets.filter((candidate) => members.length < candidate.members.size && members.every((member) => candidate.members.has(member)));
      const placed = unionPlacement(
        home,
        slices.flatMap(({ where }) => where),
        sites.length,
      );
      if (placed === null) {
        continue;
      }
      for (const site of sites) {
        const others = sites.filter((other) => other !== site).map((other) => `${other.file}:${String(other.line)}`);
        const note = placed.bucket === "union-repeated-no-home" ? `also at ${others.join("; ")}` : placed.note;
        const spelled = `${site.context} [${members.join(", ")}]`;
        this.#push(placed.bucket, { label: `${site.file}:${String(site.line)} ${spelled}`, row: `${site.file} ${spelled}`, key: null, note });
      }
    }
  }

  #push(bucket: Bucket, finding: Finding): void {
    this.#out.get(bucket)?.push(finding);
  }

  get #state(): GraphFacts {
    return this.#graph.facts;
  }

  #rulings(): void {
    for (const [key, why] of keptByRuling(this.#graph)) {
      this.#why.set(key, why);
    }
  }

  // D357: a script whose output ships is the product's, so a file a product root reaches outside the product's sources,
  // a build script's import closure, reads as the product does. Product reach never enters a file under tests/
  // (#reached), so no test or testkit file is one, and the build records no read from one. A dev-bridge
  // door read credits its member too (the module header holds the ruling).
  #credits(live: ReadonlySet<GraphKey>): ReadonlyMap<DeclKey, ReadCredit> {
    const state = this.#state;
    const credits = new Map<DeclKey, ReadCredit>([...state.doorReads].map(([key, file]) => [key, { link: "door-read", file }]));
    const files = new Set(this.#graph.files.filter((file) => !productReader(file) && live.has(moduleKey(file))));
    for (const [key, readers] of files.size === 0 ? [] : state.buildReads) {
      const file = [...readers].find((reader) => files.has(reader));
      if (file !== undefined && !credits.has(key)) {
        credits.set(key, { link: "build-read", file });
      }
    }
    return credits;
  }

  #modules(kinds: readonly RootKind[]): readonly GraphKey[] {
    return [...this.#state.roots.modules].filter(([, reason]) => kinds.includes(reason.kind)).map(([file]) => moduleKey(file));
  }

  // The product's reach and a ruling's never step into a file under tests/: product code imports no test, so the edge in
  // is a dispatch into a test's fake, which keeps the fake's module the test's. An operator's script may import the
  // testkit, so its reach and a consumer's go everywhere. Every reach also runs a non-production module's top-level
  // initializers with the module (loadEdges).
  #reached(): Reached & { readonly live: ReadonlySet<GraphKey> } {
    const state = this.#state;
    const { typ } = state;
    const run = [state.run, loadEdges(state)];
    const rooted = (key: GraphKey): boolean => !testSource(isDeclKey(key) ? (state.decls.get(key)?.file ?? "") : moduleFile(key));
    // D357: snap drives the real app, so what a snap file reaches the product uses
    const snap = this.#graph.files.filter((file) => productReader(file) && !isProduction(file)).map(moduleKey);
    const product = [...this.#modules(["product", "published"]), ...snap];
    const kept = [...product, ...this.#why.keys()];
    const outside = this.#graph.files.filter((file) => !productReader(file));
    const selfTests = new Set(outside.filter(isTestkitSelfTest).map(moduleKey));
    const selfTest = reach(selfTests, [...run, typ]);
    // built on the first self-only finding, then shared by every one
    let back: ReadonlyMap<GraphKey, readonly GraphKey[]> | null = null;
    return {
      live: reach(product, run, rooted),
      liveKept: reach(kept, run, rooted),
      liveTyped: reach(kept, [...run, typ], rooted),
      productTyped: reach(product, [...run, typ], rooted),
      operator: reach(this.#modules(["operator"]), [...run, typ]),
      consumer: reach(
        this.#modules(["consumer"]).filter((key) => !selfTests.has(key)),
        [...run, typ],
      ),
      any: reach(outside.map(moduleKey), [...run, typ]),
      testkit: reach(outside.filter(inTestkit).map(moduleKey), [...run, typ]),
      tooling: reach(outside.filter((file) => !(testSource(file) || inTestkit(file))).map(moduleKey), [...run, typ]),
      selfTest,
      besidesTestkit: reach(outside.filter((file) => !inTestkit(file)).map(moduleKey), [...run, typ]),
      selfTestsOf: (key): readonly string[] => {
        back ??= backEdges([...run, typ], selfTest);
        return reachingStarts(key, { starts: selfTests, back });
      },
    };
  }

  // A named top-level unit the product ships: what liveness judges.
  #judgedUnit(info: DeclInfo): boolean {
    return info.top && isProduction(info.file) && info.name !== UNNAMED && (RUNTIME_UNITS.has(info.kind) || TYPE_UNITS.has(info.kind));
  }

  #liveness(reached: Reached & { readonly live: ReadonlySet<GraphKey> }): void {
    for (const [key, info] of this.#state.decls) {
      if (!this.#judgedUnit(info)) {
        continue;
      }
      const isType = TYPE_UNITS.has(info.kind);
      if (isType ? reached.productTyped.has(key) : reached.live.has(key)) {
        continue;
      }
      const bucket = livenessBucket(key, { isType, effect: info.effect }, reached, this.#why.has(key));
      const label = `${info.file}:${info.name}${isType ? " (type)" : ""}`;
      this.#push(bucket, { label, row: label, key, note: this.#livenessNote(key, bucket, reached) });
    }
  }

  // Why a unit sits in its bucket: a ruling's reason, the self-tests that alone reach it, and the docs that link it.
  #livenessNote(key: DeclKey, bucket: Bucket, reached: Reached): string | null {
    if (bucket === "kept-by-ruling") {
      return this.#why.get(key) ?? "reached from a ruled keep";
    }
    const docs = this.#docLinksTo(key);
    const notes = [
      ...(bucket === "testkit-self-only" ? [`reached only from testkit self-tests: ${reached.selfTestsOf(key).join(", ")}`] : []),
      ...(docs === null ? [] : [docs]),
    ];
    return notes.length === 0 ? null : notes.join("; ");
  }

  // A delete must fix every doc that points at what it removes.
  #docLinksTo(key: GraphKey): string | null {
    const state = this.#state;
    this.#docSources ??= docSources(state.doc);
    const from = (this.#docSources.get(key) ?? []).map((source) => {
      const info = isDeclKey(source) ? state.decls.get(source) : undefined;
      return info === undefined ? source : `${info.file}:${info.name}`;
    });
    return from.length === 0 ? null : `doc links from ${from.join(", ")}`;
  }

  #docLinks(): void {
    const state = this.#state;
    const named = new Map<string, DeclInfo[]>();
    for (const info of state.decls.values()) {
      const list = named.get(info.name);
      if (list === undefined) {
        named.set(info.name, [info]);
      } else {
        list.push(info);
      }
    }
    // Whether a declaration sits on the path's qualifiers, each held by the one before it.
    const onPath = (info: DeclInfo, qualifiers: readonly string[]): boolean => {
      let holder = info.holder;
      for (const name of qualifiers.toReversed()) {
        const held = isDeclKey(holder) ? state.decls.get(holder) : undefined;
        if (held?.name !== name) {
          return false;
        }
        holder = held.holder;
      }
      return true;
    };
    for (const { file, line, text, path, typed } of state.danglingDocs.filter(({ file: at }) => isProduction(at))) {
      const row = { label: `${file}:${String(line)} ${text}`, row: `${file} ${text}`, key: null, note: null };
      const declared = named.get(text) ?? [];
      const qualifiers = path.slice(0, -1);
      const targets = qualifiers.length === 0 ? new Set(declared.map(({ holder }) => holder)).size : declared.filter((info) => onPath(info, qualifiers)).length;
      if (declared.length === 0) {
        this.#push("doc-link-stale", row);
      } else if (targets !== 1 && typed !== 1) {
        this.#push("doc-link-cross-scope", row);
      }
    }
  }

  // A binding nothing reads, and one whose every reader is code nothing reaches while the binding's own holder is
  // reached: an import or a local the dead code alone keeps. A reader only the operator, a consumer, the tests or the
  // tooling reach is no dead reader.
  #bindings(reached: Reached): void {
    const liveTyped = reached.liveTyped;
    const dead = (reader: GraphKey): boolean => ![liveTyped, reached.operator, reached.consumer, reached.any].some((set) => set.has(reader));
    for (const binding of this.#state.bindings) {
      const label = `${binding.file}:${String(binding.line)} ${binding.name}`;
      const row = this.#bindingRow(binding);
      const readers = outsideSelf(binding.key, binding.readers);
      if (readers.length === 0) {
        this.#push("binding-unread", { label, row, key: binding.key, note: binding.written ? `${binding.kind}, only written` : binding.kind });
      } else if (isProduction(binding.file) && liveTyped.has(binding.holder) && readers.every(dead)) {
        const note = `${binding.kind} read only by ${readers.map((reader) => this.#readerLabel(reader)).join(", ")}`;
        this.#push("binding-read-only-by-dead", { label, row, key: binding.key, note });
      }
    }
  }

  // A binding's row: its file, the names of the declarations that hold it, outermost first, and its own name.
  #bindingRow(binding: Pick<BindingFact, "file" | "holder" | "name">): string {
    const holders: string[] = [];
    for (let at = isDeclKey(binding.holder) ? this.#state.decls.get(binding.holder) : undefined; at !== undefined; ) {
      holders.unshift(at.name);
      at = isDeclKey(at.holder) ? this.#state.decls.get(at.holder) : undefined;
    }
    return `${binding.file}:${[...holders, binding.name].join(".")}`;
  }

  #readerLabel(reader: GraphKey): string {
    const info = isDeclKey(reader) ? this.#state.decls.get(reader) : undefined;
    return info === undefined ? reader : `${info.file}:${String(info.line)} ${info.name}`;
  }

  #members(roles: ReadonlyMap<DeclKey, MemberRoles>, liveTyped: ReadonlySet<GraphKey>): void {
    const state = this.#state;
    const dispatched = dispatchedMembers(state.run, state.decls);
    // a schema key with a `satisfies` twin, or a check where several members share it, is its type's member, judged there
    const twinned = new Set([...state.twins.flat(), ...state.checks.map(([value]) => value)]);
    const written = writtenHomes(state, roles);
    const merged = mergedMembers(state);
    // a member filling a typed slot of ours is judged at that slot: the slot requires it, so the two delete together
    const fills = new Set([...state.flows].flatMap(([slot, values]) => (isProduction(state.decls.get(slot)?.file ?? "") ? [...values] : [])));
    // A Drizzle store's copy of a member is a use the column judges: the member is read only where its column is read
    // back (roleLinks carries that read), so the copy's own edge reaches nothing.
    const stored = new Set([...state.columnFlows.values()].flatMap((members) => [...members]));
    for (const [key, info] of state.decls) {
      if (!this.#judgedMember(key, info, liveTyped) || (info.schemaKey && twinned.has(key))) {
        continue;
      }
      const cite = this.#published(info);
      const role = roles.get(key);
      const name = runtimeName(state, key, info);
      const shape = {
        name,
        schemaKey: info.schemaKey,
        // an optional member a caller may leave unset, or one of a home no product code writes, is no default the tree chose
        defaulted: info.optional && !state.parameterHomes.has(info.holder) && written.has(info.holder) && !merged.has(key),
        reachedOtherwise: info.kind === SyntaxKind.EnumMember || (dispatched.has(key) && !stored.has(key)) || fills.has(key),
        attributeRead: this.#graph.readAttributes.has(name),
      };
      const bucket = usedOutside(state, key, role) ? null : memberBucket(shape, role);
      if (bucket !== null && cite !== null) {
        this.#publishedRows.push({ label: this.#memberLabel(info), row: memberKey(state.decls, info), key, note: cite });
      } else if (bucket !== null) {
        this.#push(bucket, { label: this.#memberLabel(info), row: memberKey(state.decls, info), key, note: memberNote(role) });
      }
    }
  }

  // A live production member that holds data: a class member is judged once its class is live, since nothing but a call
  // or a read reaches a method.
  #judgedMember(key: DeclKey, info: DeclInfo, liveTyped: ReadonlySet<GraphKey>): boolean {
    const live = liveTyped.has(key) || (isClassMember(info, this.#state.decls) && liveTyped.has(info.holder));
    return isMember(info) && inProduct(this.#state, info.file) && live && info.shapeOnly === null;
  }

  // Where the SDK publishes a plugin contract member, which plugin authors read outside the tree; null for any other.
  #published(info: DeclInfo): string | null {
    return publishedBy(this.#graph.sdk, { file: info.file, home: info.surfacePath, member: info.name });
  }

  #memberLabel(info: DeclInfo): string {
    const home = memberHome(this.#state.decls, info);
    return `${info.file}:${home === "" ? "" : `${home}.`}${info.name}`;
  }

  // React state: a value nothing reads, or a setter nothing calls or hands on, never changes the screen.
  #stateTuples(roles: ReadonlyMap<DeclKey, MemberRoles>): void {
    const state = this.#state;
    const bindings = new Map(state.bindings.map((binding) => [binding.key, binding] as const));
    for (const { decl, part, file, line } of state.stateParts.filter(({ file: at }) => isProduction(at))) {
      const product = roles.get(decl)?.product ?? NO_ROLES;
      const label = `${file}:${String(line)} ${part}`;
      const binding = bindings.get(decl);
      const row = `${binding === undefined ? file : this.#bindingRow(binding)} ${part}`;
      if (part === "value" && !product.has("read")) {
        this.#push("state-never-read", { label, row, key: decl, note: null });
      }
      if (part === "setter" && !(product.has("read") || product.has("call"))) {
        this.#push("state-never-set", { label, row, key: decl, note: null });
      }
    }
  }

  // Our ambient declarations reached by nothing outside them: a global or module shape no code uses.
  #ambient(): void {
    const state = this.#state;
    const outside = [
      ...[...state.decls].filter(([, info]) => !isAmbient(info.file)).map(([key]) => key),
      ...this.#graph.files.filter((file) => !isAmbient(file)).map(moduleKey),
    ];
    const used = reach(outside, [state.run, state.typ]);
    for (const [key, info] of state.decls) {
      if (isAmbient(info.file) && AMBIENT_KINDS.has(info.kind) && !used.has(key)) {
        this.#push("ambient-unused", { label: this.#memberLabel(info), row: this.#memberLabel(info), key, note: null });
      }
    }
    for (const file of new Set([...state.decls.values()].filter((info) => isAmbient(info.file)).map((info) => info.file))) {
      this.#push("ambient-files-walked", { label: file, row: file, key: null, note: null });
    }
  }

  // A variant value no consumer selects, on an axis no write fed a wide value; an axis wholly unused is reported whole,
  // with the stamped-attribute selectors that select it: variantAttrs stamps only the values
  // callers select, so a selector alone keeps nothing, and one delete removes the arm and its selectors. A stamped
  // selector whose value no recipe declares is stale.
  #variants(): void {
    const axes = this.#graph.variants.filter(({ file }) => isProduction(file));
    const selectors = this.#graph.variantSelectors.filter(({ attribute }) => STAMPED_ATTRIBUTES.has(attribute));
    for (const axis of axes.filter(({ dynamic }) => !dynamic)) {
      const unused = axis.values.filter(({ used }) => !used).map(({ name }) => name);
      if (unused.length > 0) {
        const whole = unused.length === axis.values.length;
        const selecting = selectors.filter(({ attribute, value }) => attribute === `${DATA_PREFIX}${axis.name}` && unused.includes(value));
        this.#push("variant-value-unused", {
          label: `${axis.file}:${axis.table}.${axis.name}${whole ? ` (whole axis: ${unused.join(", ")})` : ` = ${unused.join(", ")}`}`,
          row: `${axis.file}:${axis.table}.${axis.name}`,
          key: axis.key,
          note: selecting.length === 0 ? null : `selected by ${selecting.map(({ value, at }) => `${at} (${value})`).join(", ")}`,
        });
      }
    }
    const declared = stampedValues(axes);
    for (const { attribute, value, at } of selectors) {
      if (declared.get(attribute)?.has(value) !== true) {
        this.#push("variant-selector-stale", {
          label: `${at} [${attribute}="${value}"]`,
          row: `${fileOfSite(at)} [${attribute}="${value}"]`,
          key: null,
          note: "no recipe declares the value",
        });
      }
    }
  }
}

/** The dotted names of a member's holders, outermost first: `Home.outer` for a member of a nested literal, with each
 *  schema key's {@link DeclInfo.via} path before it. */
export function memberHome(decls: ReadonlyMap<DeclKey, DeclInfo>, member: DeclInfo): string {
  const names = [...member.via];
  const declOf = (key: GraphKey): DeclInfo | undefined => (isDeclKey(key) ? decls.get(key) : undefined);
  for (let at = declOf(member.holder); at !== undefined; at = at.top ? undefined : declOf(at.holder)) {
    names.unshift(...at.via, at.name);
  }
  return names.join(".");
}

// The file of a `file:line` site.
const fileOfSite = (site: string): string => site.replace(/:\d+$/u, "");

/** A member's row key: `file:Home.member`, its home spelled as {@link memberHome} spells it, with each union arm on the
 *  path tagged after the name that holds it, `file:Outcome[kind=a].at`. It names no line, offset or ordinal, so a moved
 *  line, a reordered union or a new sibling leaves it as it was. */
export function memberKey(decls: ReadonlyMap<DeclKey, DeclInfo>, member: DeclInfo): string {
  const chain = [member];
  for (let at = isDeclKey(member.holder) ? decls.get(member.holder) : undefined; at !== undefined; ) {
    chain.unshift(at);
    at = at.top || !isDeclKey(at.holder) ? undefined : decls.get(at.holder);
  }
  const names: string[] = [];
  for (const [at, info] of chain.entries()) {
    names.push(...info.via);
    if (info.option !== null) {
      names.push(`${names.pop() ?? ""}[${info.option}]`);
    }
    if (at < chain.length - 1) {
      names.push(info.name);
    }
  }
  return `${member.file}:${names.join(".")}.${member.name}`;
}

const DATA_PREFIX = "data-";
const TONE_AXIS = "tone" satisfies StampedVariantAxis;
const STAMPED_ATTRIBUTES: ReadonlySet<string> = new Set(STAMPED_VARIANT_AXES.map((axis) => `${DATA_PREFIX}${axis}`));

// The values each stamped attribute can hold: what the recipes declare on that axis; for data-tone also the D336 tones
// the tone door writes; and for data-variant also the recipe tone arms the door moves there when a tone displaces one.
function stampedValues(axes: readonly VariantAxis[]): ReadonlyMap<string, ReadonlySet<string>> {
  const declared = (name: string): readonly string[] => axes.filter((axis) => axis.name === name).flatMap(({ values }) => values.map((value) => value.name));
  const extra: Readonly<Record<StampedVariantAxis, readonly string[]>> = {
    variant: declared(TONE_AXIS),
    size: [],
    square: [],
    tone: TONES,
    glyph: [],
    step: [],
  };
  return new Map(STAMPED_VARIANT_AXES.map((axis) => [`${DATA_PREFIX}${axis}`, new Set([...declared(axis), ...extra[axis]])]));
}

const NO_CREDITS: ReadonlyMap<DeclKey, ReadCredit> = new Map<DeclKey, ReadCredit>();
const ignoreCarry: CarrySink = () => undefined;

type Reached = Readonly<
  Record<
    "liveKept" | "liveTyped" | "productTyped" | "operator" | "consumer" | "any" | "testkit" | "tooling" | "selfTest" | "besidesTestkit",
    ReadonlySet<GraphKey>
  >
> & {
  /** The testkit self-tests that reach a unit, by file. */
  readonly selfTestsOf: (key: GraphKey) => readonly string[];
};

// The testkit's homes: its world subpaths and the component-test mount harness. A unit only they reach is a helper a
// test reaches through the kit, apart from one a test file names itself.
const TESTKIT_HOMES = ["tests/support/", "playwright/"] as const;

const inTestkit = (file: string): boolean => TESTKIT_HOMES.some((home) => file.startsWith(home));

// A test of the testkit itself: knip roots it as a consumer, but it exists to prove the testkit, not to use the product.
const isTestkitSelfTest = (file: string): boolean => inTestkit(file) && looksLikeTestFilename(file);

// Each node's predecessors along the maps, from a node in `within` only.
function backEdges(maps: readonly ReadonlyEdges[], within: ReadonlySet<GraphKey>): ReadonlyMap<GraphKey, readonly GraphKey[]> {
  const back = new Map<GraphKey, GraphKey[]>();
  for (const map of maps) {
    for (const [from, targets] of map) {
      for (const target of within.has(from) ? targets : []) {
        back.getOrInsert(target, []).push(from);
      }
    }
  }
  return back;
}

// The starts some path reaches `key` from along the back edges, by file, sorted.
function reachingStarts(
  key: GraphKey,
  { starts, back }: { readonly starts: ReadonlySet<GraphKey>; readonly back: ReadonlyMap<GraphKey, readonly GraphKey[]> },
): readonly string[] {
  const seen = new Set<GraphKey>([key]);
  const queue: GraphKey[] = [key];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    for (const from of back.get(at) ?? []) {
      if (!seen.has(from)) {
        seen.add(from);
        queue.push(from);
      }
    }
  }
  return [...seen].flatMap((node) => (starts.has(node) && !isDeclKey(node) ? [moduleFile(node)] : [])).sort();
}

// Where the product first wrote a member, what another world does to it, and where it is first read there.
function memberNote(role: MemberRoles | undefined): string | null {
  if (role === undefined) {
    return null;
  }
  const reader = role.outsideRead === null ? "" : `, first at ${role.outsideRead}`;
  const outside = new Set(
    [...role.other].flatMap((other) => {
      if (other === "write") {
        return [];
      }
      return [READS.has(other) ? `${OUTSIDE_NOTES[other]}${reader}` : OUTSIDE_NOTES[other]];
    }),
  );
  const notes = [...(role.write === null ? [] : [`written at ${role.write}`]), ...outside];
  return notes.length === 0 ? null : notes.join("; ");
}

// A unit nothing in the product reaches: kept, reached another way, reached only from outside the product (by the
// testkit, tooling or a test file itself), or dead; a dead variable whose initializer runs a call is an unused effect.
function livenessBucket(key: GraphKey, info: { readonly isType: boolean; readonly effect: boolean }, reached: Reached, ruled: boolean): Bucket {
  const { isType } = info;
  if ((!isType && reached.liveKept.has(key)) || ruled || (isType && reached.liveTyped.has(key))) {
    return "kept-by-ruling";
  }
  if (!isType && reached.liveTyped.has(key)) {
    return "type-only";
  }
  if (reached.operator.has(key)) {
    return "operator-only";
  }
  if (reached.consumer.has(key)) {
    return "consumer-only";
  }
  if (reached.any.has(key)) {
    return outsideBucket(key, reached);
  }
  return info.effect && !isType ? "unused-effect" : "dead";
}

function outsideBucket(key: GraphKey, reached: Reached): Bucket {
  // a unit only the testkit's own tests reach, through the testkit alone, exists to keep those tests alive
  if (reached.selfTest.has(key) && !reached.besidesTestkit.has(key)) {
    return "testkit-self-only";
  }
  if (reached.testkit.has(key)) {
    return "testkit-only";
  }
  return reached.tooling.has(key) ? "tooling-only" : "test-direct-only";
}

// A member as its bucket rule reads it: its name, whether it is a schema key, whether an unwritten value of it is a
// default every reader sees, and whether a dispatch or an enum reaches it otherwise.
interface MemberShape {
  readonly name: string;
  readonly schemaKey: boolean;
  readonly defaulted: boolean;
  readonly reachedOtherwise: boolean;
  /** A data-* name a counted reader reads by attribute name (../scans/dom/dom.ts `attributeReads`). */
  readonly attributeRead: boolean;
}

/** Whether a declaration is a member a member bucket judges: a type, interface or class member, or a zod schema key. */
export const isMember = (info: DeclInfo): boolean => MEMBER_KINDS.has(info.kind) || info.schemaKey;

// The members merged over an earlier spread's value (state.ts `mergedOver`) and every value member that fills one through a
// flow, at any depth: an unset one reads the earlier value, never a default.
function mergedMembers(state: GraphFacts): ReadonlySet<DeclKey> {
  const out = new Set<DeclKey>(state.mergedOver);
  const queue = [...state.mergedOver];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    for (const value of state.flows.get(at) ?? []) {
      if (!out.has(value)) {
        out.add(value);
        queue.push(value);
      }
    }
  }
  return out;
}

// The holders some member of which the product writes, by a write that builds a value: a key beside a spread copies one.
function writtenHomes(state: GraphFacts, roles: ReadonlyMap<DeclKey, MemberRoles>): ReadonlySet<GraphKey> {
  const out = new Set<GraphKey>();
  for (const [key, role] of roles) {
    const holder = role.product.has("write") && !state.copyOnlyWrites.has(key) ? state.decls.get(key)?.holder : undefined;
    if (holder !== undefined) {
      out.add(holder);
    }
  }
  return out;
}

// Whether code we do not see completes a member's use: the runtime calls it by its well-known name, even on a value
// the product only sends, or the platform supplies the stand-in it belongs to and the product touches it.
const usedOutside = (state: GraphFacts, key: DeclKey, role: MemberRoles | undefined): boolean =>
  state.unseenCalls.has(key) || (state.hostSupplied.has(key) && (role?.product.size ?? 0) > 0);

// The name a member carries at run time: the literal a computed key's type names, else its declared name.
const runtimeName = (state: GraphFacts, key: DeclKey, info: DeclInfo): string => state.memberKeyNames.get(key) ?? info.name;

// The bucket of a written or sent attribute member the DOM carries, or undefined for any other member.
function attributeBucket(name: string, attributeRead: boolean, product: ReadonlySet<Role>): MemberBucket | null | undefined {
  if (name.startsWith(ARIA_ATTRIBUTE) && product.has("write")) {
    return null;
  }
  if (name.startsWith(DATA_ATTRIBUTE) && (product.has("write") || product.has("escape"))) {
    return attributeRead ? null : "member-sent-only";
  }
  return undefined;
}

// The member bucket a member's product roles put it in, or null when the product uses it. A key use (an arm selector's
// pattern, a member `Pick` names) touches a member without reading its data. A member read and never written reports
// only when every read sees a default. A schema key nothing reads or writes only validates outside input (owner ruling:
// a sent field needs a receiver read), so it reports apart from the dead.
function memberBucket({ name, schemaKey, defaulted, reachedOtherwise, attributeRead }: MemberShape, role: MemberRoles | undefined): MemberBucket | null {
  const product = role?.product ?? NO_ROLES;
  if (readsIn(product)) {
    return product.has("write") || !defaulted ? null : "member-read-only";
  }
  if (schemaKey && !product.has("write")) {
    return "member-validated";
  }
  const attribute = attributeBucket(name, attributeRead, product);
  if (attribute !== undefined) {
    return attribute;
  }
  if (product.has("escape")) {
    return "member-sent-only";
  }
  if (product.has("write")) {
    return "member-write-only";
  }
  return product.has("key") || reachedOtherwise ? null : "member-untouched";
}

// A member another declaration fills or calls through (heritage, a typed slot, a platform call) has a run edge in from
// something other than its own holder. Only the product's edges count: a test's or a tool's use reaches nothing the
// product runs.
function dispatchedMembers(run: ReadonlyEdges, decls: ReadonlyMap<DeclKey, DeclInfo>): ReadonlySet<GraphKey> {
  const out = new Set<GraphKey>();
  for (const [from, targets] of run) {
    const source = isDeclKey(from) ? decls.get(from)?.file : moduleFile(from);
    if (source === undefined || !productReader(source)) {
      continue;
    }
    for (const target of targets) {
      const info = isDeclKey(target) ? decls.get(target) : undefined;
      if (info !== undefined && isMember(info) && info.holder !== from) {
        out.add(target);
      }
    }
  }
  return out;
}

const isClassMember = (info: DeclInfo, decls: ReadonlyMap<DeclKey, DeclInfo>): boolean =>
  isDeclKey(info.holder) && decls.get(info.holder)?.kind === SyntaxKind.ClassDeclaration;

// Each key's own roles, copied for the carry; under `homeFree` a declaring home's key takes its home-free roles.
function startingRoles(state: GraphFacts, homeFree: boolean): Map<DeclKey, MemberRoles> {
  const roles = new Map([...state.roles].map(([key, value]) => [key, { ...value }]));
  for (const [key, value] of homeFree ? state.homeFreeRoles : []) {
    if (value === null) {
      roles.delete(key);
    } else {
      roles.set(key, { ...value });
    }
  }
  return roles;
}

/**
 * Member roles carried to a fixpoint: a read of a slot member reads the value member that filled it, a send of it sends
 * that member on, and a write of the value member fills the slot. A zod twin is a flow both ways, so its two halves end
 * with one role set. An interface member and the extended member it redeclares carry reads both ways and writes neither
 * way; a member a `satisfies` checks carries its reads to the checked member. A member a credit names is read by the product before the carry. A Drizzle column hand-off carries
 * a read of the column to the stored member, never a send. Each role a member takes here goes to `onCarry`, so the
 * `--why` record names a role no site gave. `homeFree` settles from the declaring homes' home-free roles, as the
 * verb those homes serve reads them.
 */
export function settleRoles(
  graph: Graph,
  credits: ReadonlyMap<DeclKey, ReadCredit> = NO_CREDITS,
  onCarry: CarrySink = ignoreCarry,
  homeFree = false,
): ReadonlyMap<DeclKey, MemberRoles> {
  const { facts: state } = graph;
  const roles = startingRoles(state, homeFree);
  for (const [key, { link, file }] of credits) {
    carry(roles, key, { product: ["read"], other: [], write: null, outsideRead: null }, (role, product) =>
      onCarry({ to: key, role, product, link, from: null, file }),
    );
  }
  const links = roleLinks(state);
  const queue = [...roles.keys()];
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    const current = roles.get(key);
    if (current === undefined || !linksFrom(links, key)) {
      continue;
    }
    const carried = {
      read: { product: carriedReads(current.product), other: carriedReads(current.other), write: current.write, outsideRead: current.outsideRead },
      plainRead: { product: onlyReads(current.product), other: onlyReads(current.other), write: current.write, outsideRead: current.outsideRead },
      written: { product: carriedWrites(current.product), other: carriedWrites(current.other), write: current.write, outsideRead: current.outsideRead },
    } as const;
    for (const [kind, map] of [
      ["read", links.readTo],
      ["plainRead", links.plainReadTo],
      ["written", links.writeTo],
    ] as const) {
      for (const { to, link } of map.get(key) ?? []) {
        if (carry(roles, to, carried[kind], (role, product) => onCarry({ to, role, product, link, from: key, file: null }))) {
          queue.push(to);
        }
      }
    }
  }
  return roles;
}

// Whether a role carries anywhere from `key`: a member with no link carries nothing, so its carried sets are not built.
const linksFrom = (links: ReturnType<typeof roleLinks>, key: DeclKey): boolean => links.readTo.has(key) || links.plainReadTo.has(key) || links.writeTo.has(key);

// One carry edge: the member a role goes to and the link it goes along.
interface RoleLink {
  readonly to: DeclKey;
  readonly link: CarryStep["link"];
}

// Which members a role carries to: a read or send of a slot member goes to the value member that filled it, a write of
// the value member to the slot, and a zod twin's halves both ways; a read alone of a column goes to the member stored
// into it, and of an interface member to the member it redeclares and back.
function roleLinks(state: GraphFacts): {
  readonly readTo: ReadonlyMap<DeclKey, readonly RoleLink[]>;
  readonly plainReadTo: ReadonlyMap<DeclKey, readonly RoleLink[]>;
  readonly writeTo: ReadonlyMap<DeclKey, readonly RoleLink[]>;
} {
  const readTo = new Map<DeclKey, RoleLink[]>();
  const plainReadTo = new Map<DeclKey, RoleLink[]>();
  const writeTo = new Map<DeclKey, RoleLink[]>();
  const add = (map: Map<DeclKey, RoleLink[]>, from: DeclKey, to: DeclKey, link: CarryStep["link"]): void => {
    const list = map.get(from);
    if (list === undefined) {
      map.set(from, [{ to, link }]);
    } else {
      list.push({ to, link });
    }
  };
  for (const [slot, values] of state.flows) {
    for (const value of values) {
      add(readTo, slot, value, "flow");
      add(writeTo, value, slot, "flow");
    }
  }
  for (const [a, b] of state.twins) {
    add(readTo, a, b, "twin");
    add(readTo, b, a, "twin");
    add(writeTo, a, b, "twin");
    add(writeTo, b, a, "twin");
  }
  for (const [column, members] of state.columnFlows) {
    for (const member of members) {
      add(plainReadTo, column, member, "column");
      add(writeTo, member, column, "column");
    }
  }
  // A redeclared member reads as the member it redeclares, and a read through the base may read a subtype's value; a
  // write or a send carries neither way, since it builds or hands on the one type's value only.
  for (const [member, base] of state.overrides) {
    add(plainReadTo, member, base, "override");
    add(plainReadTo, base, member, "override");
  }
  // A value a `satisfies` holds to a type is read as that type: the compiler keeps each member to the checked one.
  for (const [value, checked] of state.checks) {
    add(plainReadTo, value, checked, "check");
  }
  // A holder typed `Owner["m"]` holds the member's value, so a read of it reads the member; a write builds the holder's
  // own value and carries nowhere.
  for (const [holder, member] of state.derivations) {
    add(plainReadTo, holder, member, "derive");
  }
  return { readTo, plainReadTo, writeTo };
}

// A read carries as a read and a send as a send: an escape never becomes a read on the member it reaches.
const carriedReads = (side: ReadonlySet<Role>): readonly Role[] => [
  ...(readsIn(side) ? (["read"] as const) : []),
  ...(side.has("escape") ? (["escape"] as const) : []),
];
const onlyReads = (side: ReadonlySet<Role>): readonly Role[] => (readsIn(side) ? ["read"] : []);
const carriedWrites = (side: ReadonlySet<Role>): readonly Role[] => (side.has("write") ? ["write"] : []);

// Add roles to a member, naming each new one to `added`; whether anything was new.
function carry(
  roles: Map<DeclKey, MemberRoles>,
  key: DeclKey,
  add: { readonly product: readonly Role[]; readonly other: readonly Role[]; readonly write: string | null; readonly outsideRead: string | null },
  added: (role: Role, product: boolean) => void,
): boolean {
  const target = roles.get(key) ?? { product: NO_ROLES, other: NO_ROLES, write: null, outsideRead: null };
  const { product, other } = target;
  for (const role of add.product.filter((next) => !product.has(next))) {
    added(role, true);
  }
  for (const role of add.other.filter((next) => !other.has(next))) {
    added(role, false);
  }
  target.product = withRoles(product, add.product);
  target.other = withRoles(other, add.other);
  target.write ??= add.product.length > 0 ? add.write : null;
  target.outsideRead ??= add.other.some((role) => READS.has(role)) ? add.outsideRead : null;
  roles.set(key, target);
  return target.product !== product || target.other !== other;
}

// Each doc link target with the sources that link it, in the doc map's order.
function docSources(doc: ReadonlyEdges): ReadonlyMap<GraphKey, readonly GraphKey[]> {
  const sources = new Map<GraphKey, GraphKey[]>();
  for (const [source, targets] of doc) {
    for (const target of targets) {
      sources.getOrInsertComputed(target, () => []).push(source);
    }
  }
  return sources;
}
