import type { AST } from "@eslint-community/regexpp";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";

const isGroup = (element: AST.Element): boolean => element.type === "Group" || element.type === "CapturingGroup";

function unbounded(element: AST.Element): boolean {
  switch (element.type) {
    case "Quantifier":
      return true;
    default:
      return false;
  }
}

export function judge(node: TSESTree.Node, pattern: AST.Pattern): boolean {
  return node.type === AST_NODE_TYPES.Identifier && (pattern.type === "Pattern" || isGroup(pattern.alternatives[0]?.elements[0]) || unbounded(pattern));
}

export const isCall = (node: TSESTree.Node): boolean => node.type === AST_NODE_TYPES.CallExpression;
