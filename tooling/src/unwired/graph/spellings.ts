// The spellings the graph checks beside its edges: each axis's homes and its inline re-spellings, the sites an ESLint
// rule exempts by name.
//
// - An axis's home is an `as const` string tuple or a string-literal union alias. An inline union of more members than
//   a one-off two-state alias is an axis (Spine-TypeScript-and-Patterns §7.5): it re-spells a home with its member
//   set, is a slice of one when a strict subset, or is repeated with no home when spelled at several sites.
// - A union handed beside a type argument that has every member as a property is a key list (`Pick<T, "a" | "b">`),
//   not an axis; so is a `Record`'s key union intersected with a type that has every member as a property.
// - An ESLint registry site is an object literal in tooling/src/eslint/ with `path` and `name` (a function a rule
//   exempts) or `owner` and `op` (a ruled joint-batch op), each read as the checker types it, so a path held in a
//   constant resolves.
import type { Node, UnionTypeNode } from "@typescript/native/ast";
import {
  isExpressionWithTypeArguments,
  isIdentifier,
  isIntersectionTypeNode,
  isParenthesizedTypeNode,
  isTypeAliasDeclaration,
  isTypeReferenceNode,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Type } from "@typescript/native/sync";
import { all } from "@typescript/native/sync";
import { placementOf } from "../../floor/shared-facts/placement.ts";
import { SERVER_SOURCE_ROOT } from "../../floor/shared-facts/source-globs.ts";
import { propertyNamed } from "../native.ts";
import type { LibraryNames } from "./library-names.ts";
import { KEY_TRANSPARENT, libraryNames, PLATFORM, RECORD } from "./library-names.ts";
import { allOf, keyText, typesAtOf } from "./resolve.ts";
import type { FileSites } from "./sites.ts";
import { isDeclKey } from "./sites.ts";
import type { GraphState, RegistryKind } from "./state.ts";
import { REGISTRY_KINDS } from "./state.ts";

// The keys each registry kind is spelled with, target then name.
const REGISTRY_KEYS: Readonly<Record<RegistryKind, readonly [string, string]>> = { site: ["path", "name"], op: ["owner", "op"] };

const ESLINT_SOURCE = "tooling/src/eslint/";

/** A name a server domain spells, keyed by that domain, as {@link GraphFacts.serverNames} holds it. */
export const domainName = (domain: string, name: string): string => `${domain}|${name}`;

/** The members of a one-off two-state alias, which Spine-TypeScript-and-Patterns §7.5 exempts from the tuple rule. */
const TWO_STATE = 2;

const UNNAMED_CONTEXT = "(unnamed)";

const NO_WRITES = (): void => undefined;

/** Read one file's axis spellings and registry sites, and hand back their writes for the caller to run in walk order. */
export function* fileSpellingsOf(state: GraphState, sites: FileSites): APIRequestGenerator<() => void> {
  const unions = yield* inlineUnionsOf(
    state,
    sites,
    sites.stringUnions.filter(({ node, members }) => !isTypeAliasDeclaration(node.parent) && members.length > TWO_STATE),
  );
  const registry = sites.file.startsWith(ESLINT_SOURCE) ? yield* registrySitesOf(state, sites) : NO_WRITES;
  const homes = [
    ...sites.constTuples.map(({ node, members }) => ({
      members,
      where: `${sites.file}:${String(sites.lineOf(node))} ${keyText(node.name) ?? UNNAMED_CONTEXT}`,
    })),
    ...sites.stringUnions.flatMap(({ node, members }) => {
      const { parent } = node;
      return isTypeAliasDeclaration(parent) ? [{ members, where: `${sites.file}:${String(sites.lineOf(node))} ${parent.name.text}` }] : [];
    }),
  ];
  // a ruled op is keyed by a member, a type or a parameter that names it, so every name a server domain spells counts
  // for that domain: the owner builds the op, so another domain's name is no declaration of it
  const domain = sites.file.startsWith(SERVER_SOURCE_ROOT) ? placementOf(sites.file)?.domain : undefined;
  const serverNames =
    domain === undefined || domain === null
      ? []
      : sites.names.flatMap(({ node }) => {
          const name = keyText(node);
          return name === undefined ? [] : [domainName(domain, name)];
        });
  return (): void => {
    state.unionHomes.push(...homes);
    unions();
    registry();
    for (const name of serverNames) {
      state.serverNames.add(name);
    }
  };
}

// The type a `Record<K, V>` stands beside in an intersection, through parentheses and the wrappers that keep their
// argument's keys (`Readonly<Record<K, V>>`): `PricedUsage & Readonly<Record<"a" | "b", number>>` keys the record by
// members the other side already holds. A wrapper that holds the record some other way (`Set<Record<K, V>>`) is not
// keyed by it.
function recordIntersected(record: Node, names: LibraryNames): readonly Node[] {
  let at: Node = record;
  for (
    let up = at.parent;
    isParenthesizedTypeNode(up) ||
    (isTypeReferenceNode(up) &&
      up.typeArguments?.length === 1 &&
      isIdentifier(up.typeName) &&
      KEY_TRANSPARENT.has(up.typeName.text) &&
      names.declaredBy(up.typeName, PLATFORM));
    up = at.parent
  ) {
    at = up;
  }
  const { parent } = at;
  return isIntersectionTypeNode(parent) ? parent.types.filter((part) => part !== at) : [];
}

// The type arguments a union is handed beside, when it is one, and the intersection's other sides when the union keys a
// `Record`.
function siblingArguments(node: UnionTypeNode, names: LibraryNames): readonly Node[] {
  const { parent } = node;
  const args = isTypeReferenceNode(parent) || isExpressionWithTypeArguments(parent) ? (parent.typeArguments ?? []) : [];
  const keysRecord =
    isTypeReferenceNode(parent) &&
    isIdentifier(parent.typeName) &&
    parent.typeName.text === RECORD &&
    args[0] === node &&
    names.declaredBy(parent.typeName, PLATFORM);
  return [...args.filter((argument) => argument !== node), ...(keysRecord ? recordIntersected(parent, names) : [])];
}

function* inlineUnionsOf(state: GraphState, sites: FileSites, unions: FileSites["stringUnions"]): APIRequestGenerator<() => void> {
  const { checker } = state.world;
  const names = libraryNames(state.world);
  const siblings = unions.map(({ node }) => siblingArguments(node, names));
  const types = yield* typesAtOf(state.world, siblings.flat());
  let total = 0;
  const starts = siblings.map((list) => {
    const start = total;
    total += list.length;
    return start;
  });
  // A sibling that has every member as a property makes the union its key list.
  function* keysOf(own: readonly (Type | undefined)[], members: readonly string[]): APIRequestGenerator<boolean> {
    for (const type of own.filter((candidate) => candidate !== undefined)) {
      const found = yield* all(...members.map((member) => propertyNamed(checker, type, member)));
      if (found.every((property) => property !== undefined)) {
        return true;
      }
    }
    return false;
  }
  const keyLists = yield* allOf(unions.map(({ members }, x) => keysOf(types.slice(starts[x], (starts[x] ?? 0) + (siblings[x]?.length ?? 0)), members)));
  return (): void => {
    for (const [x, { node, members, from }] of unions.entries()) {
      if (keyLists[x] === true) {
        state.count("inline unions that are key lists");
      } else {
        const context = isDeclKey(from) ? (state.decls.get(from)?.name ?? UNNAMED_CONTEXT) : UNNAMED_CONTEXT;
        state.inlineUnions.push({ members, file: sites.file, line: sites.lineOf(node), context });
      }
    }
  };
}

function* registrySitesOf(state: GraphState, sites: FileSites): APIRequestGenerator<() => void> {
  const byLiteral = Map.groupBy(sites.literalProperties, ({ literal }) => literal);
  const asks = [...byLiteral].flatMap(([literal, properties]) =>
    REGISTRY_KINDS.flatMap((kind) => {
      const [target, name] = REGISTRY_KEYS[kind].map((key) => properties.find((property) => property.name === key)?.value);
      return target === undefined || name === undefined ? [] : [{ kind, literal, target, name }];
    }),
  );
  const types = yield* typesAtOf(
    state.world,
    asks.flatMap(({ target, name }) => [target, name]),
  );
  return (): void => {
    for (const [x, { kind, literal }] of asks.entries()) {
      const [target, name] = [types[2 * x], types[2 * x + 1]].map((type) => (type?.isStringLiteralType() === true ? type.value : null));
      if (target === null || target === undefined || name === null || name === undefined) {
        state.count("registry sites the checker could not read");
        continue;
      }
      state.registrySites.push({ kind, file: sites.file, line: sites.lineOf(literal), target, name });
    }
  };
}
