import type { CapabilityBlockName, LeafKeys, NodeSpec } from "@orb/contracts/inference";
import { FACT_SPECS } from "@orb/contracts/inference";

/** The spec of the node a key tuple names, or `undefined` when the block has no such node. */
export function specAt(block: CapabilityBlockName, keys: readonly string[]): NodeSpec | undefined {
  let node: NodeSpec = FACT_SPECS[block];
  for (const key of keys) {
    if (node.node !== "cells") {
      return;
    }
    const child: readonly [string, NodeSpec] | undefined = node.children.find(([name]) => name === key);
    if (child === undefined) {
      return;
    }
    node = child[1];
  }
  return node;
}

/** Whether a walk's key tuple is a fact of the block: the type predicate the walk's runtime keys earn. */
export function isLeafKeys<Name extends CapabilityBlockName>(block: Name, keys: readonly string[]): keys is LeafKeys<Name> {
  const spec = specAt(block, keys);
  return spec !== undefined && spec.node !== "cells";
}
