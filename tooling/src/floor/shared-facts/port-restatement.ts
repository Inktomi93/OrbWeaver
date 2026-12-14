// The decisions behind a port member that hand-restates the member flowing into it, over facts each compiler gathers
// for itself. The lint rule `orb/derived-port-member` reads its facts through typescript-eslint's TypeScript 6 checker
// and the unwired `port-members` scan through the shared TypeScript 7 build; both decide here, so they agree.
//
// - Which side restates: the hand-typed side restates a named one; with both hand-typed or both named by different
//   aliases, the higher tier restates, and on a tie the side outside a contract file does.
// - A narrowing is judged only from the slot's side: a member passed into a wider slot is its own op.
// - A cross-domain pair has no legal derive. Its foreign types are the restating side's; a consumer signature already
//   split into contracts data and runtime types is the consumer's own contract, and a db handle crossing needs a
//   ledger ruling ({@link jointBatchRulingOf}).
// - A shared home (contracts, kit, the server ports tier) reaches kit, zod, the standard library but the DOM, the
//   repository's ambient declarations and each other; every other named type is foreign, by where it is declared.

import { jointBatchRulingOf } from "./ruled-ops.ts";

/** `identical`: each type fits the other. `params`: the parameters are identical and only the return narrows.
 *  `narrowed`: the owner's type fits the port's and the parameters differ too. */
export const RELATION = { identical: "identical", params: "params", narrowed: "narrowed" } as const;
export type Relation = (typeof RELATION)[keyof typeof RELATION];

/** `platform`: a global the runtime supplies (`AbortSignal`, `Buffer`) or another library outside contracts' reach.
 *  `kept`: a server type the tool-registry ruling keeps in its domain. */
const FOREIGN_KINDS = ["server", "db", "inference", "platform", "kept"] as const;
export type ForeignKind = (typeof FOREIGN_KINDS)[number];
export type ForeignTypes = Readonly<Record<ForeignKind, readonly string[]>>;

// The workspace files and the libraries a shared home reaches.
const CONTRACTS_REACH = /\/packages\/(?:contracts|kit)\/src\/|\/packages\/server\/src\/ports\//u;
const REACHED_LIBRARIES: ReadonlySet<string> = new Set(["zod", "@total-typescript/ts-reset"]);
const DOM_LIBRARY = /(?:^|\/)lib\.dom\b[^/]*$/u;
const DRIZZLE_PACKAGE = "drizzle-orm";
const FOREIGN_HOMES = [
  { kind: "server", pattern: /\/packages\/(?:server|default-content)\/src\//u },
  { kind: "db", pattern: /\/packages\/db\/src\//u },
  { kind: "inference", pattern: /\/packages\/inference\/src\//u },
] as const satisfies readonly { readonly kind: ForeignKind; readonly pattern: RegExp }[];

// Server types the tool-registry ruling keeps in their domain, by name, with the plan for a consumer that names one.
const KEPT_SHAPES: ReadonlyMap<string, string> = new Map([
  ["ResolvedToolSet", "ResolvedToolSet stays private to tool-use: the consumer takes it as an opaque type parameter"],
]);

/** The `@orb/db` types that carry a database handle or an unexecuted statement across a boundary. */
const DB_HANDLE_TYPES: ReadonlySet<string> = new Set(["DatabaseHandle", "BatchHandle", "StatementToken", "AwaitableStatementToken", "SQL", "DbAssemblyInput"]);

/** Where the compiler says a declaration's file comes from. */
export interface FileOrigin {
  /** The file is the compiler's own standard library. */
  readonly defaultLibrary: boolean;
  /** The file is a library's, not the tree's own. */
  readonly library: boolean;
  /** The package that declares a library's file, or null when no manifest names it. */
  readonly packageName: string | null;
  /** The file's path, `/`-separated. */
  readonly path: string;
}

// A root ambient declaration (`reset.d.ts`, `platform.d.ts`) is the tree's own file outside every package.
const isAmbient = (path: string): boolean => path.endsWith(".d.ts") && !path.includes("/packages/");

/** The foreign kind of a type declared in a file of `origin`, or null when a shared home reaches it. */
export function foreignKindOf({ defaultLibrary, library, packageName, path }: FileOrigin): ForeignKind | null {
  if (defaultLibrary) {
    return DOM_LIBRARY.test(path) ? "platform" : null;
  }
  if (library) {
    if (packageName !== null && REACHED_LIBRARIES.has(packageName)) {
      return null;
    }
    return packageName === DRIZZLE_PACKAGE ? "db" : "platform";
  }
  if (isAmbient(path) || CONTRACTS_REACH.test(path)) {
    return null;
  }
  return FOREIGN_HOMES.find(({ pattern }) => pattern.test(path))?.kind ?? "platform";
}

/** Each named foreign type, under its kind and sorted; a server type the tool-registry ruling keeps is `kept`. */
export function foreignTypesOf(named: Iterable<{ readonly kind: ForeignKind; readonly name: string }>): ForeignTypes {
  const found: Record<ForeignKind, Set<string>> = { server: new Set(), db: new Set(), inference: new Set(), platform: new Set(), kept: new Set() };
  for (const { kind, name } of named) {
    found[kind === "server" && KEPT_SHAPES.has(name) ? "kept" : kind].add(name);
  }
  return mergeForeignTypes([Object.fromEntries(FOREIGN_KINDS.map((kind) => [kind, [...found[kind]]])) as Record<ForeignKind, string[]>]);
}

export const mergeForeignTypes = (parts: readonly ForeignTypes[]): ForeignTypes => ({
  server: [...new Set(parts.flatMap((part) => part.server))].sort(),
  db: [...new Set(parts.flatMap((part) => part.db))].sort(),
  inference: [...new Set(parts.flatMap((part) => part.inference))].sort(),
  platform: [...new Set(parts.flatMap((part) => part.platform))].sort(),
  kept: [...new Set(parts.flatMap((part) => part.kept))].sort(),
});

/** The types a shape names that stay with their owners, so the shape splits rather than moving whole. */
export const runtimeTypes = (foreign: ForeignTypes): readonly string[] => [...foreign.platform, ...foreign.db, ...foreign.inference, ...foreign.kept];

export const passesDbHandle = (foreign: ForeignTypes): boolean => foreign.db.some((name) => DB_HANDLE_TYPES.has(name.replace(/^.*\./u, "")));

/** A split is done when the signature names runtime types and no server data: its data already comes from contracts.
 *  A db handle never counts as done; the ledger decides whether its batch is a ruled joint batch. */
export const isSplitSignature = (foreign: ForeignTypes): boolean => runtimeTypes(foreign).length > 0 && foreign.server.length === 0 && !passesDbHandle(foreign);

export function describeForeignTypes(foreign: ForeignTypes): string {
  const labels: Readonly<Record<ForeignKind, string>> = {
    server: "data to contracts",
    platform: "platform",
    db: "@orb/db",
    inference: "@orb/inference",
    kept: "stays by ruling",
  };
  const rulings = foreign.kept.flatMap((name) => KEPT_SHAPES.get(name) ?? []);
  return [...FOREIGN_KINDS.filter((kind) => foreign[kind].length > 0).map((kind) => `${labels[kind]}: ${foreign[kind].join(", ")}`), ...rulings].join("; ");
}

const CONTRACT_FILE = /\/packages\/(?:contracts|kit)\/|\/packages\/server\/src\/ports\/|\/contract\/|[/.-]contract\.ts$/u;

/** A contract file is a shape's home: a domain's `contract/`, a `*-contract.ts`, a server ports file, contracts or kit. */
export const isContractFile = (fileName: string): boolean => CONTRACT_FILE.test(fileName.replaceAll("\\", "/"));

/** What a compiler knows about one port member, seen through its derived forms. */
export interface MemberFacts {
  /** The member's function type is spelled out by hand: a method signature or a function-type property. */
  readonly handTyped: boolean;
  /** `() => void`: a notification with no concept behind its shape. */
  readonly conceptFree: boolean;
  /** The alias the member is typed by, through renames to the last; a key only equal for the same alias, or null for a
   *  hand-typed member or one no alias types. */
  readonly rootAlias: string | null;
  /** The file that owns the member's shape: the alias it is typed by, else its own file. */
  readonly homeFile: string;
  /** The rank of {@link MemberFacts.homeFile} under the tier table; a library's file ranks last. */
  readonly homeRank: number;
  /** The server domain of {@link MemberFacts.homeFile}, or null outside every domain. */
  readonly domain: string | null;
  /** The names a joint-batch ruling may know the member by: the member, `Holder.member`, each alias it is typed by. */
  readonly rulingKeys: readonly string[];
}

/** The side of a flow that restates the other, before any type is compared; null when neither restates. */
export interface RestatingSide {
  /** The slot's member restates the value's; otherwise the value's restates the slot's. */
  readonly fromSlot: boolean;
}

// Two aliases of one shape are two homes for one concept; a member typed by one alias is already named.
const isAliasPair = (port: MemberFacts, owner: MemberFacts): boolean =>
  !(port.handTyped || owner.handTyped) && port.rootAlias !== null && owner.rootAlias !== null && port.rootAlias !== owner.rootAlias;

/** Which side of a flow from `owner`'s member into `port`'s slot restates, or null when neither is hand-typed and the
 *  two are not two aliases of one shape. */
export function restatingSide(port: MemberFacts, owner: MemberFacts): RestatingSide | null {
  const aliasPair = isAliasPair(port, owner);
  if (!(port.handTyped || owner.handTyped || aliasPair)) {
    return null;
  }
  if (!(aliasPair || owner.handTyped)) {
    return { fromSlot: true };
  }
  if (!(aliasPair || port.handTyped)) {
    return { fromSlot: false };
  }
  if (owner.homeRank !== port.homeRank) {
    return { fromSlot: owner.homeRank <= port.homeRank };
  }
  return { fromSlot: !(isContractFile(port.homeFile) && !isContractFile(owner.homeFile)) };
}

/** A restatement's verdict over the facts of its two members, `M` standing for each compiler's member. */
export interface RestatementVerdict<M> {
  /** The member to rewrite: the hand-typed one in the higher tier, the slot side on a tie. */
  readonly restating: M;
  /** The member it should derive from. */
  readonly owner: M;
  /** See {@link RELATION}. */
  readonly relation: Relation;
  /** Both sit in server domains, and different ones: no domain imports another, so the shape moves to contracts. */
  readonly crossDomain: boolean;
  /** For a cross-domain pair, the types in the restating signature packages/contracts cannot hold; else null. */
  readonly foreign: ForeignTypes | null;
  /** The member the value comes from, whichever of the two is restating: the implemented side of the hop. */
  readonly source: M;
  /** For a cross-domain pair passing a db handle, the ledger row that rules its joint batch; else null. */
  readonly ruling: string | null;
}

/** One side of a judged flow: the compiler's member, its facts, and the foreign types its signature names. */
export interface JudgedMember<M> {
  readonly member: M;
  readonly facts: MemberFacts;
  /** Asked only for a cross-domain pair. */
  readonly foreign: () => ForeignTypes;
}

/** The restatement a flow carries, given its restating side and the relation its types bear in that direction (the
 *  home's whole type against the restating one's), or null. */
export function restatementVerdict<M>(
  port: JudgedMember<M>,
  owner: JudgedMember<M>,
  { fromSlot }: RestatingSide,
  relation: Relation | null,
): RestatementVerdict<M> | null {
  // A narrowing is judged against the member's owner, the value it is built from. A member that is only passed into a
  // wider slot (`points: () => deps.resolveLoginLimit()`) is its own op, not a restatement of that slot.
  if (relation === null || (relation !== RELATION.identical && !fromSlot)) {
    return null;
  }
  const [restating, home] = fromSlot ? [port, owner] : [owner, port];
  if (restating.facts.conceptFree) {
    return null;
  }
  const crossDomain = restating.facts.domain !== null && home.facts.domain !== null && restating.facts.domain !== home.facts.domain;
  if (!crossDomain) {
    return { restating: restating.member, owner: home.member, relation, crossDomain: false, foreign: null, source: owner.member, ruling: null };
  }
  const foreign = restating.foreign();
  // Across domains the slot is the consumer's: a split signature there (contracts data plus runtime types) is the
  // consumer's own contract, which the owner's verb satisfies at the composition root.
  const consumer = port.foreign();
  if (isSplitSignature(consumer)) {
    return null;
  }
  const passesHandle = passesDbHandle(foreign) || passesDbHandle(consumer);
  const ruling = passesHandle ? jointBatchRulingOf([...port.facts.rulingKeys, ...owner.facts.rulingKeys], [port.facts.domain, owner.facts.domain]) : null;
  return { restating: restating.member, owner: home.member, relation, crossDomain: true, foreign, source: owner.member, ruling };
}
