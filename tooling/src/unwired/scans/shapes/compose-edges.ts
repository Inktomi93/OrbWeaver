// The compose-edge census: every value `packages/server/src/entry/compose` hands one server domain from another, with
// the two domains' DOMAIN_TIERS ranks and a verdict.
// - A slot is a property of an object a domain declares, or a parameter of a function a domain declares; the value put
//   in it comes from each other domain whose declarations its text names.
// - The op's type decides the edge's direction. A type the consumer declares is a port the provider implements, allowed
//   at any rank, a peer's included. Any other type is the provider's own op, which the consumer uses: allowed only when
//   the provider ranks below it.
// - A type in a ports needs file, `ports/<owner>.needs.ts`, is the owner's port. Its owner fills slots of it from any rank;
//   another consumer that uses it imports the owner's needs file, so the use is refused unless the owner ranks strictly
//   below the consumer: an import of a needs file is exempt from the domain tier rules, and the fill and the use are one
//   import edge, so only the compose wiring tells a lower domain's use of a higher need apart.
// - A domain with no DOMAIN_TIERS row is `unplaced`, a report state the table must resolve.
import type { Expression, Node, ObjectLiteralElementLike, ObjectLiteralExpression } from "@typescript/native/ast";
import {
  isArrowFunction,
  isCallExpression,
  isFunctionExpression,
  isIdentifier,
  isInterfaceDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isTypeAliasDeclaration,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol } from "@typescript/native/sync";
import { SignatureKind } from "@typescript/native/sync";
import type { DomainRank } from "../../../floor/shared-facts/domain-tiers.ts";
import { DOMAIN_TIERS, domainRankOf, ranksBelow } from "../../../floor/shared-facts/domain-tiers.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { eachDescendant, lineOf } from "../../engine/native.ts";
import { allOf, answer, contextualTypesOf, symbolsAtOf } from "../../engine/resolve.ts";

const COMPOSE = "packages/server/src/entry/compose/";
const DOMAIN_ROOT = "packages/server/src/domain/";
const DOMAIN_FILE = /^packages\/server\/src\/domain\/([^/]+)\//u;
const CONTRACTS_AREA = /^packages\/contracts\/src\/([^/]+)\//u;
// A server ports file, `ports/<domain>.ts` or `ports/<domain>.needs.ts`: the domain, and whether it is a needs file.
const PORTS_FILE = /^packages\/server\/src\/ports\/([^/.]+)(\.needs)?\.ts$/u;
// The slot label of an argument to a callee that is no plain name, such as `deps.build(x)`.
const CALL_LABEL = "call";

/** An edge's verdict against DOMAIN_TIERS. */
export const EDGE_VERDICTS = [
  "use",
  "implement",
  "event",
  "refused-upward",
  "refused-same-rank",
  "refused-upward-need",
  "refused-until-split",
  "unplaced",
] as const;
export type EdgeVerdict = (typeof EDGE_VERDICTS)[number];

/** One op a compose file hands from one domain to another. */
export interface ComposeEdge {
  /** The compose file and line of the value. */
  readonly at: string;
  /** The slot the value fills, `<consumer domain>:<property or callee>`. */
  readonly slot: string;
  readonly provider: string;
  readonly consumer: string;
  /** The domain that declares the op's type, or null for a type no domain declares. */
  readonly typeDomain: string | null;
  /** The op's named type as a mover row, `<file>:<name>`: an alias or an interface; null for an anonymous type. */
  readonly typeRow: string | null;
  /** `<provider tier>/<band> -> <consumer tier>/<band>`, or the unplaced side's folder. */
  readonly tiers: string;
  readonly verdict: EdgeVerdict;
  /** For `refused-until-split`: the DOMAIN_TIERS sub-path rows the endpoint's folder awaits being split into. */
  readonly awaits: readonly string[];
  /** For `refused-upward-need`: the needs file the op's type sits in, and `<owner tier>/<band> -> <consumer tier>/<band>`. */
  readonly need: { readonly file: string; readonly tiers: string } | null;
}

/** The census and its walk. */
export interface ComposeEdges {
  readonly scope: string;
  readonly edges: readonly ComposeEdge[];
}

interface Candidate {
  readonly value: Expression;
  /** The node whose declaration names the consumer: a slot's property name or a call's callee. */
  readonly slot: Node;
  readonly label: string;
  /** The object a property slot sits in, whose contextual type holds the slot. */
  readonly owner: ObjectLiteralExpression | null;
}

// A file's domain: a server domain's file, or a contracts area named after a domain folder.
function domainOfFile(file: string | null, domainNames: ReadonlySet<string>): string | null {
  const domain = file === null ? undefined : (DOMAIN_FILE.exec(file)?.[1] ?? PORTS_FILE.exec(file)?.[1] ?? CONTRACTS_AREA.exec(file)?.[1]);
  return domain !== undefined && domainNames.has(domain) ? domain : null;
}

// The slot an object property fills: a named property's value, or a shorthand's name.
function propertySlot(property: ObjectLiteralElementLike, owner: ObjectLiteralExpression): Candidate | null {
  if (isPropertyAssignment(property) && isIdentifier(property.name)) {
    return { value: property.initializer, slot: property.name, label: property.name.text, owner };
  }
  // The native AST types a shorthand's name as any property name, though the parser only ever puts an identifier there.
  return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
    ? { value: property.name, slot: property.name, label: property.name.text, owner }
    : null;
}

// A call argument that is a slot of its own: an object literal's properties are slots instead, and a function written
// in place is compose's own code.
const isArgumentSlot = (argument: Expression): boolean => !(isObjectLiteralExpression(argument) || isArrowFunction(argument) || isFunctionExpression(argument));

// Every value a compose file puts in a slot: an object property, or a call argument.
function candidatesIn(sources: readonly Node[]): readonly Candidate[] {
  const found: Candidate[] = [];
  eachDescendant(sources, (node) => {
    if (isObjectLiteralExpression(node)) {
      found.push(...node.properties.flatMap((property) => propertySlot(property, node) ?? []));
    } else if (isCallExpression(node)) {
      const label = isIdentifier(node.expression) ? node.expression.text : CALL_LABEL;
      found.push(...node.arguments.filter(isArgumentSlot).map((value) => ({ value, slot: node.expression, label, owner: null })));
    }
  });
  return found;
}

const filesOf = (world: NativeWorld, symbol: NativeSymbol | undefined): readonly string[] =>
  symbol?.declarations.flatMap((handle) => world.fileOf(handle) ?? []) ?? [];

// The file declaring each candidate's slot: the property of its object's contextual type, or its callee.
function* slotFiles(world: NativeWorld, candidates: readonly Candidate[]): APIRequestGenerator<readonly (readonly string[])[]> {
  const ownerTypes = yield* contextualTypesOf(
    world,
    candidates.flatMap(({ owner }) => (owner === null ? [] : [owner])),
  );
  let next = 0;
  const properties = yield* allOf(
    candidates.flatMap(({ owner, label }) => {
      if (owner === null) {
        return [];
      }
      const type = ownerTypes[next];
      next += 1;
      return [type === undefined ? answer<NativeSymbol | undefined>(undefined) : world.checker.getPropertyOfType.gen(type, label)];
    }),
  );
  const callees = yield* symbolsAtOf(
    world,
    candidates.flatMap(({ owner, slot }) => (owner === null ? [slot] : [])),
  );
  let property = 0;
  let callee = 0;
  return candidates.map(({ owner }) => {
    if (owner === null) {
      callee += 1;
      return filesOf(world, callees[callee - 1]);
    }
    property += 1;
    return filesOf(world, properties[property - 1]);
  });
}

// The files declaring what each value's text names.
function* providerFiles(world: NativeWorld, candidates: readonly Candidate[]): APIRequestGenerator<readonly (readonly string[])[]> {
  const named = candidates.map(({ value }) => {
    const identifiers: Node[] = isIdentifier(value) ? [value] : [];
    eachDescendant([value], (child) => {
      if (isIdentifier(child)) {
        identifiers.push(child);
      }
    });
    return identifiers;
  });
  const symbols = yield* symbolsAtOf(world, named.flat());
  let offset = 0;
  return named.map((identifiers) => {
    const files = symbols.slice(offset, offset + identifiers.length).flatMap((symbol) => filesOf(world, symbol));
    offset += identifiers.length;
    return files;
  });
}

// Each value's slot type: the file declaring its symbol, an alias's or a type literal's; the alias's name; the name of
// the alias or interface that declares it; and whether a value of it can be called, which makes it an op rather than
// data handed through.
interface SlotType {
  readonly file: string | null;
  readonly alias: string | null;
  readonly named: string | null;
  readonly callable: boolean;
}

function* slotTypes(world: NativeWorld, candidates: readonly Candidate[]): APIRequestGenerator<readonly SlotType[]> {
  const types = yield* contextualTypesOf(
    world,
    candidates.map(({ value }) => value),
  );
  const symbols = yield* allOf(types.map((type) => (type === undefined ? answer<NativeSymbol | undefined>(undefined) : type.getSymbol.gen())));
  const calls = yield* allOf(
    types.map((type) => (type === undefined ? answer<readonly unknown[]>([]) : world.checker.getSignaturesOfType.gen(type, SignatureKind.Call))),
  );
  const declarations = yield* allOf(symbols.map((symbol) => symbol?.declarations[0]?.resolve.gen() ?? answer<Node | undefined>(undefined)));
  return symbols.map((symbol, index) => {
    const declaration = declarations[index];
    const parent = declaration?.parent;
    const alias = parent !== undefined && isTypeAliasDeclaration(parent) ? parent.name.text : null;
    return {
      file: filesOf(world, symbol)[0] ?? null,
      alias,
      named: alias ?? (declaration !== undefined && isInterfaceDeclaration(declaration) ? declaration.name.text : null),
      callable: (calls[index]?.length ?? 0) > 0,
    };
  });
}

const rankLabel = (rank: DomainRank | null, domain: string): string => (rank === null ? `${domain} (unplaced)` : `${rank.tier}/${String(rank.band)}`);

// An event emitter's type is an `Emit…` alias: the house names every bus's emit op so, in contracts and in domain contracts.
const EVENT_EMITTER = /^Emit[A-Z]/u;

// The consumer of an emitter is the domain that emits; the provider listens, or carries the bus that does. A provider
// below the emitter offers its own emit op, which the emitter uses; one at or above it listens through the emitter's
// need, which it implements at any rank.
function verdictOf(
  provider: DomainRank | null,
  consumer: DomainRank | null,
  { implement, event }: { readonly implement: boolean; readonly event: boolean },
): EdgeVerdict {
  if (provider === null || consumer === null) {
    return "unplaced";
  }
  if (event) {
    return ranksBelow(provider, consumer) ? "use" : "event";
  }
  if (implement) {
    return "implement";
  }
  if (ranksBelow(provider, consumer)) {
    return "use";
  }
  return ranksBelow(consumer, provider) ? "refused-upward" : "refused-same-rank";
}

// The sub-path rows DOMAIN_TIERS splits each folder into. An endpoint ranked by its bare folder while the table splits
// that folder has not been split yet, so a refusal at it waits for the split rather than counting as upward debt.
const SPLIT_ROWS: ReadonlyMap<string, readonly string[]> = Map.groupBy(
  DOMAIN_TIERS.flatMap(({ bands }) => bands.flat()).filter((row) => row.includes("/")),
  (row) => row.slice(0, row.indexOf("/")),
);

const LAWFUL: ReadonlySet<EdgeVerdict> = new Set<EdgeVerdict>(["use", "implement", "event"]);

// The split rows that would make a refused edge lawful: an endpoint still ranked by its bare folder is tried at each row
// the table splits that folder into, and a row counts when the edge passes from there.
function awaitedSplits(from: DomainRank | null, to: DomainRank | null, kind: { readonly implement: boolean; readonly event: boolean }): readonly string[] {
  const rowRank = (row: string): DomainRank | null => domainRankOf(`${DOMAIN_ROOT}${row}${row.endsWith("/") ? "index.ts" : ""}`);
  const tried = (rank: DomainRank | null, judge: (rank: DomainRank | null) => EdgeVerdict): readonly string[] =>
    rank === null || rank.row !== rank.folder ? [] : (SPLIT_ROWS.get(rank.folder) ?? []).filter((row) => LAWFUL.has(judge(rowRank(row))));
  return [...tried(from, (rank) => verdictOf(rank, to, kind)), ...tried(to, (rank) => verdictOf(from, rank, kind))];
}

// A domain's rank at the file that speaks for it there, or at its folder when the file is a contracts area's.
const rankAt = (file: string, domain: string): DomainRank | null => domainRankOf(file.startsWith(DOMAIN_ROOT) ? file : `${DOMAIN_ROOT}${domain}/index.ts`);

// A use of another domain's need: the needs file and the two ranks when its owner does not rank strictly below the
// consumer, null for any other edge.
function upwardNeed(type: SlotType, typeDomain: string | null, consumer: string, to: DomainRank | null): ComposeEdge["need"] {
  if (type.file === null || typeDomain === null || typeDomain === consumer || PORTS_FILE.exec(type.file)?.[2] === undefined) {
    return null;
  }
  const owner = domainRankOf(`${DOMAIN_ROOT}${typeDomain}/index.ts`);
  return owner !== null && to !== null && ranksBelow(owner, to)
    ? null
    : { file: type.file, tiers: `${rankLabel(owner, typeDomain)} -> ${rankLabel(to, consumer)}` };
}

// The edges one value makes: one per other domain its text names, judged at the two ranks.
function edgesOf(
  { label }: Candidate,
  {
    consumer,
    consumerFile,
    providerFiles: named,
    type,
    typeDomain,
    domainNames,
    at,
  }: {
    readonly consumer: string;
    readonly consumerFile: string;
    readonly providerFiles: readonly string[];
    readonly type: SlotType;
    readonly typeDomain: string | null;
    readonly domainNames: ReadonlySet<string>;
    readonly at: string;
  },
): readonly ComposeEdge[] {
  const byDomain = new Map(
    named.flatMap((file) => {
      const domain = domainOfFile(file, domainNames);
      return domain === null || domain === consumer ? [] : [[domain, file] as const];
    }),
  );
  return [...byDomain].map(([provider, providerFile]): ComposeEdge => {
    const from = rankAt(providerFile, provider);
    const to = rankAt(consumerFile, consumer);
    const kind = { implement: typeDomain === consumer, event: EVENT_EMITTER.test(type.alias ?? "") };
    const judged = verdictOf(from, to, kind);
    const need = judged === "use" ? upwardNeed(type, typeDomain, consumer, to) : null;
    const verdict = need === null ? judged : "refused-upward-need";
    const awaits = LAWFUL.has(judged) ? [] : awaitedSplits(from, to, kind);
    return {
      at,
      slot: `${consumer}:${label}`,
      provider,
      consumer,
      typeDomain,
      typeRow: type.file === null || type.named === null ? null : `${type.file}:${type.named}`,
      tiers: `${rankLabel(from, provider)} -> ${rankLabel(to, consumer)}`,
      verdict: awaits.length > 0 ? "refused-until-split" : verdict,
      awaits,
      need,
    };
  });
}

/** Census every cross-domain value the compose files hand over, over the session's merged program. */
export function* composeEdgesPass(world: NativeWorld): APIRequestGenerator<ComposeEdges> {
  const domainNames = new Set(world.files.flatMap((source) => DOMAIN_FILE.exec(world.siteOf(source).file)?.[1] ?? []));
  const sources = world.files.filter((source) => world.siteOf(source).file.startsWith(COMPOSE));
  const candidates = candidatesIn(sources);
  const slots = yield* slotFiles(world, candidates);
  const providers = yield* providerFiles(world, candidates);
  const types = yield* slotTypes(world, candidates);
  const edges = candidates.flatMap((candidate, index): readonly ComposeEdge[] => {
    const consumerFile = (slots[index] ?? []).find((file) => domainOfFile(file, domainNames) !== null);
    const consumer = consumerFile === undefined ? null : domainOfFile(consumerFile, domainNames);
    const type = types[index];
    const typeDomain = domainOfFile(type?.file ?? null, domainNames);
    // A plain id, string or wire shape handed through is no dependency: only an op or a domain's own type makes an edge.
    if (consumerFile === undefined || consumer === null || type === undefined || (typeDomain === null && !type.callable)) {
      return [];
    }
    const at = `${world.siteOf(candidate.value).file}:${String(lineOf(candidate.value))}`;
    return edgesOf(candidate, { consumer, consumerFile, providerFiles: providers[index] ?? [], type, typeDomain, domainNames, at });
  });
  return { scope: `whole merged program: ${String(sources.length)} compose files`, edges };
}
