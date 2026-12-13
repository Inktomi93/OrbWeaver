// The compose-edge census: every value `packages/server/src/entry/compose` hands one server domain from another, with
// the two domains' DOMAIN_TIERS ranks and a verdict.
// - A slot is a property of an object a domain declares, or a parameter of a function a domain declares; the value put
//   in it comes from each other domain whose declarations its text names.
// - The op's type decides the edge's direction. A type the consumer declares is a port the provider implements, allowed
//   at any rank, a peer's included. Any other type is the provider's own op, which the consumer uses: allowed only when
//   the provider ranks below it.
// - A domain with no DOMAIN_TIERS row is `unplaced`, a report state the table must resolve.
import type { Expression, Node, ObjectLiteralElementLike, ObjectLiteralExpression } from "@typescript/native/ast";
import {
  isArrowFunction,
  isCallExpression,
  isFunctionExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
} from "@typescript/native/ast";
import type { Symbol as NativeSymbol } from "@typescript/native/sync";
import type { DomainRank } from "../../floor/shared-facts/domain-tiers.ts";
import { domainRankOf, ranksBelow } from "../../floor/shared-facts/domain-tiers.ts";
import type { NativeWorld } from "../native.ts";
import { eachDescendant, lineOf } from "../native.ts";
import { answer } from "./resolve.ts";

const COMPOSE = "packages/server/src/entry/compose/";
const DOMAIN_ROOT = "packages/server/src/domain/";
const DOMAIN_FILE = /^packages\/server\/src\/domain\/([^/]+)\//u;
const CONTRACTS_AREA = /^packages\/contracts\/src\/([^/]+)\//u;
// The slot label of an argument to a callee that is no plain name, such as `deps.build(x)`.
const CALL_LABEL = "call";

/** An edge's verdict against DOMAIN_TIERS. */
export const EDGE_VERDICTS = ["use", "implement", "refused-upward", "refused-same-rank", "unplaced"] as const;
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
  /** `<provider tier>/<band> -> <consumer tier>/<band>`, or the unplaced side's folder. */
  readonly tiers: string;
  readonly verdict: EdgeVerdict;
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
  const domain = file === null ? undefined : (DOMAIN_FILE.exec(file)?.[1] ?? CONTRACTS_AREA.exec(file)?.[1]);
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
function slotFiles(world: NativeWorld, candidates: readonly Candidate[]): readonly (readonly string[])[] {
  const ownerTypes = world.contextualTypes(candidates.flatMap(({ owner }) => (owner === null ? [] : [owner])));
  let next = 0;
  const properties = world.batch(
    candidates.flatMap(({ owner, label }) => {
      if (owner === null) {
        return [];
      }
      const type = ownerTypes[next];
      next += 1;
      return [type === undefined ? answer<NativeSymbol | undefined>(undefined) : world.checker.getPropertyOfType.gen(type, label)];
    }),
  );
  const callees = world.symbolsAt(candidates.flatMap(({ owner, slot }) => (owner === null ? [slot] : [])));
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
function providerFiles(world: NativeWorld, candidates: readonly Candidate[]): readonly (readonly string[])[] {
  const named = candidates.map(({ value }) => {
    const identifiers: Node[] = isIdentifier(value) ? [value] : [];
    eachDescendant([value], (child) => {
      if (isIdentifier(child)) {
        identifiers.push(child);
      }
    });
    return identifiers;
  });
  const symbols = world.symbolsAt(named.flat());
  let offset = 0;
  return named.map((identifiers) => {
    const files = symbols.slice(offset, offset + identifiers.length).flatMap((symbol) => filesOf(world, symbol));
    offset += identifiers.length;
    return files;
  });
}

// The file declaring each value's slot type: the symbol of its contextual type, an alias's or a type literal's.
function typeFiles(world: NativeWorld, candidates: readonly Candidate[]): readonly (string | null)[] {
  const types = world.contextualTypes(candidates.map(({ value }) => value));
  const symbols = world.batch(types.map((type) => (type === undefined ? answer<NativeSymbol | undefined>(undefined) : type.getSymbol.gen())));
  return symbols.map((symbol) => filesOf(world, symbol)[0] ?? null);
}

const rankLabel = (rank: DomainRank | null, domain: string): string => (rank === null ? `${domain} (unplaced)` : `${rank.tier}/${String(rank.band)}`);

function verdictOf(provider: DomainRank | null, consumer: DomainRank | null, implement: boolean): EdgeVerdict {
  if (provider === null || consumer === null) {
    return "unplaced";
  }
  if (implement) {
    return "implement";
  }
  if (ranksBelow(provider, consumer)) {
    return "use";
  }
  return ranksBelow(consumer, provider) ? "refused-upward" : "refused-same-rank";
}

// A domain's rank at the file that speaks for it there, or at its folder when the file is a contracts area's.
const rankAt = (file: string, domain: string): DomainRank | null => domainRankOf(file.startsWith(DOMAIN_ROOT) ? file : `${DOMAIN_ROOT}${domain}/index.ts`);

/** Census every cross-domain value the compose files hand over, over the session's merged program. */
export function composeEdgesPass(world: NativeWorld): ComposeEdges {
  const domainNames = new Set(world.files.flatMap((source) => DOMAIN_FILE.exec(world.siteOf(source).file)?.[1] ?? []));
  const sources = world.files.filter((source) => world.siteOf(source).file.startsWith(COMPOSE));
  const candidates = candidatesIn(sources);
  const slots = slotFiles(world, candidates);
  const providers = providerFiles(world, candidates);
  const types = typeFiles(world, candidates);
  const edges: ComposeEdge[] = [];
  for (const [index, { value, label }] of candidates.entries()) {
    const consumerFile = (slots[index] ?? []).find((file) => domainOfFile(file, domainNames) !== null);
    const consumer = consumerFile === undefined ? null : domainOfFile(consumerFile, domainNames);
    if (consumerFile === undefined || consumer === null) {
      continue;
    }
    const typeDomain = domainOfFile(types[index] ?? null, domainNames);
    const byDomain = new Map(
      (providers[index] ?? []).flatMap((file) => {
        const domain = domainOfFile(file, domainNames);
        return domain === null || domain === consumer ? [] : [[domain, file] as const];
      }),
    );
    for (const [provider, providerFile] of byDomain) {
      const from = rankAt(providerFile, provider);
      const to = rankAt(consumerFile, consumer);
      edges.push({
        at: `${world.siteOf(value).file}:${String(lineOf(value))}`,
        slot: `${consumer}:${label}`,
        provider,
        consumer,
        typeDomain,
        tiers: `${rankLabel(from, provider)} -> ${rankLabel(to, consumer)}`,
        verdict: verdictOf(from, to, typeDomain === consumer),
      });
    }
  }
  return { scope: `whole merged program: ${String(sources.length)} compose files`, edges };
}
