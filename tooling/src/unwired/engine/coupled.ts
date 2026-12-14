// `pnpm unwired graph-sites --coupled`: the declarations a built graph ties a target to, followed both ways to a
// fixpoint. A codemod that changes the target must change each of them too, or the pair stops agreeing.
//
// - The walk follows only the pair relations a build records between two declarations (COUPLED_RELATIONS). Every other
//   relation the graph holds is listed in COUPLED_LEFT_OUT with the reason the walk leaves it, so a reader sees what the
//   closure does not cover.

import type { Node } from "@typescript/native/ast";
import type { NativeWorld } from "../native.ts";
import type { DeclKey } from "./decl-key.ts";
import { declKeyParts } from "./decl-key.ts";
import { nodeAt } from "./declared.ts";
import type { GraphFacts } from "./state.ts";

/** The pair relations the walk follows. `twin`: a zod schema key and its type's member. `override`: an interface
 *  member and the base member it redeclares. `check`: a value member and the member its `satisfies` type holds it to.
 *  `derivation`: a holder typed `Owner["m"]` and that member. `flow`: a slot member and a value member that fills it.
 *  `column-flow`: a Drizzle column and the member it stores. */
export const COUPLED_RELATIONS = ["twin", "override", "check", "derivation", "flow", "column-flow"] as const;
export type CoupledRelation = (typeof COUPLED_RELATIONS)[number];

/** The graph relations the walk leaves, each with its reason. */
export const COUPLED_LEFT_OUT = [
  { relation: "run", why: "a reference edge from code to what it names: the sites list these, and following them reaches the whole program" },
  { relation: "typ", why: "a reference edge from a type position: the sites list these, and following them reaches the whole program" },
  { relation: "doc", why: "a reference edge from a doc comment: the sites list these" },
  { relation: "roles", why: "a site's role on a declaration, not a second declaration" },
  { relation: "bindings", why: "the readers of a local: the alias chain in the site plan follows these" },
  { relation: "memberKeyNames", why: "the run-time name a computed key carries, not a declaration" },
  { relation: "doorReads", why: "a file that reads a member through the global door, not a declaration" },
  {
    relation: "copyOnlyWrites, mergedOver, unseenCalls, hostSupplied, parameterHomes, pins",
    why: "a set of members with no partner declaration",
  },
] as const;

/** One declaration the target is tied to: its row key, the relation, and the row key of the declaration the walk
 *  reached it from. */
export interface CoupledDecl {
  readonly rowKey: string;
  readonly relation: CoupledRelation;
  readonly via: string;
}

interface Edge {
  readonly to: DeclKey;
  readonly relation: CoupledRelation;
}

// A built graph's facts never change, so its edges are made once however many targets a plan asks.
const adjacencies = new WeakMap<GraphFacts, ReadonlyMap<DeclKey, readonly Edge[]>>();

// Each pair relation as edges both ways, in COUPLED_RELATIONS order.
function adjacency(facts: GraphFacts): ReadonlyMap<DeclKey, readonly Edge[]> {
  return adjacencies.getOrInsertComputed(facts, () => pairEdges(facts));
}

function pairEdges(facts: GraphFacts): ReadonlyMap<DeclKey, readonly Edge[]> {
  const edges = new Map<DeclKey, Edge[]>();
  const tie = (a: DeclKey, b: DeclKey, relation: CoupledRelation): void => {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const out = edges.get(from) ?? [];
      out.push({ to, relation });
      edges.set(from, out);
    }
  };
  const pairs: readonly (readonly [CoupledRelation, readonly (readonly [DeclKey, DeclKey])[]])[] = [
    ["twin", facts.twins],
    ["override", facts.overrides],
    ["check", facts.checks],
    ["derivation", facts.derivations],
    ["flow", [...facts.flows].flatMap(([slot, values]) => [...values].map((value) => [slot, value] as const))],
    ["column-flow", [...facts.columnFlows].flatMap(([column, members]) => [...members].map((member) => [column, member] as const))],
  ];
  for (const [relation, list] of pairs) {
    for (const [a, b] of list) {
      tie(a, b, relation);
    }
  }
  return edges;
}

// The declaration node a key names, found by its span and kind in the program's own tree.
function declarationAt(world: NativeWorld, key: DeclKey): Node | undefined {
  const parts = declKeyParts(key);
  const source = world.source(parts.file);
  return source === undefined ? undefined : nodeAt(source, parts);
}

/** The graph's key for a declaration node of the program's own tree. */
export const declKeyOf = (world: NativeWorld, declaration: Node): DeclKey =>
  `${world.fileOfSource(declaration.getSourceFile())}#${declaration.pos}-${declaration.end}.${declaration.kind}`;

/** Every declaration the pair relations tie `start` to, breadth first, each once; `rowKeyOf` names a declaration node. */
export function coupledOf(world: NativeWorld, facts: GraphFacts, start: Node, rowKeyOf: (declaration: Node) => string): readonly CoupledDecl[] {
  const edges = adjacency(facts);
  const label = (key: DeclKey): string => {
    const node = declarationAt(world, key);
    return node === undefined ? key : rowKeyOf(node);
  };
  const first = declKeyOf(world, start);
  const seen = new Set<DeclKey>([first]);
  const coupled: CoupledDecl[] = [];
  for (let queue: DeclKey[] = [first]; queue.length > 0; ) {
    const next: DeclKey[] = [];
    for (const from of queue) {
      for (const { to, relation } of edges.get(from) ?? []) {
        if (!seen.has(to)) {
          seen.add(to);
          next.push(to);
          coupled.push({ rowKey: label(to), relation, via: label(from) });
        }
      }
    }
    queue = next;
  }
  return coupled;
}
