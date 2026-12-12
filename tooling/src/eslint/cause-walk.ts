// A hand-rolled `cause` walk loops forever on a cyclic chain. `causeChain` in `packages/kit/src/error-message/index.ts`
// is the one walk, and it ends a cycle at the link it revisits. Seen: a step that assigns a link's `cause`, dotted or
// computed, to a plain binding, directly or as an arm of a conditional or logical expression; and a function that calls
// itself on a link's `cause`. A constructor's `this.cause = ...` stores a cause and is not a step, and passing one
// link's `cause` to another function is a single read. A link is judged by its type, never its member's name: an
// `Error`, or a value the checker cannot type (`any`, `unknown`), is a link; a record of ours with a `cause` field (a
// graph cascade's reason string) is not.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const CAUSE = "cause";
const ERROR = "Error";
// A receiver the checker cannot type may be an error, so it is judged as one.
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const UNTYPED = ts.TypeFlags.Any | ts.TypeFlags.Unknown;
const MESSAGE = "Walk an error's causes with `causeChain` from `@orb/kit/error-message`; a hand-rolled walk never ends on a cyclic chain.";

// Whether a member read's receiver is an error link.
type IsLink = (receiver: TSESTree.Expression) => boolean;

// Whether an expression evaluates to some link's `cause`: the read itself, or an arm that can yield it.
function yieldsCause(node: TSESTree.Node, isLink: IsLink): boolean {
  switch (node.type) {
    case AST_NODE_TYPES.MemberExpression:
      return staticMemberName(node) === CAUSE && isLink(node.object);
    case AST_NODE_TYPES.ChainExpression:
    case AST_NODE_TYPES.TSNonNullExpression:
    case AST_NODE_TYPES.TSAsExpression:
    case AST_NODE_TYPES.TSSatisfiesExpression:
      return yieldsCause(node.expression, isLink);
    case AST_NODE_TYPES.ConditionalExpression:
      return yieldsCause(node.consequent, isLink) || yieldsCause(node.alternate, isLink);
    case AST_NODE_TYPES.LogicalExpression:
      return yieldsCause(node.left, isLink) || yieldsCause(node.right, isLink);
    default:
      return false;
  }
}

// The name a function is called by from its own body: a declaration's id, or the binding an expression is assigned to.
function functionName(node: TSESTree.Node): string | undefined {
  if ((node.type === AST_NODE_TYPES.FunctionDeclaration || node.type === AST_NODE_TYPES.FunctionExpression) && node.id !== null) {
    return node.id.name;
  }
  if (node.type !== AST_NODE_TYPES.FunctionExpression && node.type !== AST_NODE_TYPES.ArrowFunctionExpression) {
    return;
  }
  const { parent } = node;
  return parent.type === AST_NODE_TYPES.VariableDeclarator && parent.id.type === AST_NODE_TYPES.Identifier ? parent.id.name : undefined;
}

/** Refuses a hand-rolled walk down an error's `cause` links; `causeChain` is the one walk. */
export const noHandCauseWalkRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap } = requireTypeServices(context);
    const errorSymbol = checker.resolveName(ERROR, undefined, ts.SymbolFlags.Type, false);
    const errorType = errorSymbol === undefined ? undefined : checker.getDeclaredTypeOfSymbol(errorSymbol);
    const linkType = (type: ts.Type): boolean =>
      // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
      (type.flags & UNTYPED) !== 0 || (errorType !== undefined && checker.isTypeAssignableTo(type, errorType));
    const isLink: IsLink = (receiver) => {
      const type = checker.getNonNullableType(checker.getTypeAtLocation(esTreeNodeToTSNodeMap.get(receiver)));
      return type.isUnion() ? type.types.some(linkType) : linkType(type);
    };
    return {
      AssignmentExpression: (node: TSESTree.AssignmentExpression): void => {
        if (node.left.type !== AST_NODE_TYPES.MemberExpression && yieldsCause(node.right, isLink)) {
          context.report({ node, message: MESSAGE });
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        const { callee } = node;
        if (callee.type !== AST_NODE_TYPES.Identifier || !node.arguments.some((argument) => yieldsCause(argument, isLink))) {
          return;
        }
        const enclosing = context.sourceCode.getAncestors(node).map(functionName);
        if (enclosing.includes(callee.name)) {
          context.report({ node, message: MESSAGE });
        }
      },
    };
  },
};
