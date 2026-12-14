// A syntax tree walk that recurses takes a call frame per level, and a real function body nests deeper than Node's call
// stack. The unwired scans walk on the explicit stack of `walkTree` and `walkNodes` in tooling/src/unwired/engine/native.ts.
// Seen: a function that hands itself to `forEachChild` or `forEachNode`, a callback handed there that calls a function
// it sits in, and a function that calls itself on a child node: a `for...of` binding over `childrenOf(...)` or
// `getChildren()`, or the parameter of a callback over either.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const CHILD_VISITS: ReadonlySet<string> = new Set(["forEachChild", "forEachNode"]);
const CHILD_LISTS: ReadonlySet<string> = new Set(["childrenOf", "getChildren"]);
const MESSAGE =
  "Walk a syntax tree with `walkTree` or `walkNodes` from tooling/src/unwired/engine/native.ts; a recursive walk overflows the call stack on a deep body.";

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

// A called function's own name: `f(...)` or `x.f(...)`.
function calledName(call: TSESTree.CallExpression): string | undefined {
  const { callee } = call;
  if (callee.type === AST_NODE_TYPES.Identifier) {
    return callee.name;
  }
  return callee.type === AST_NODE_TYPES.MemberExpression && callee.property.type === AST_NODE_TYPES.Identifier ? callee.property.name : undefined;
}

const isFunction = (node: TSESTree.Node): node is TSESTree.ArrowFunctionExpression | TSESTree.FunctionExpression =>
  node.type === AST_NODE_TYPES.ArrowFunctionExpression || node.type === AST_NODE_TYPES.FunctionExpression;

// A list of a node's children: `childrenOf(node)` or `node.getChildren()`.
const isChildList = (node: TSESTree.Node): boolean => node.type === AST_NODE_TYPES.CallExpression && CHILD_LISTS.has(calledName(node) ?? "");

// Whether `name` is bound to a child node: a `for...of` binding over a child list, or the first parameter of a callback
// handed to a child visit or to a method of a child list.
function bindsChild(scopeOf: (node: TSESTree.Node) => ReturnType<OrbRuleContext["sourceCode"]["getScope"]>, use: TSESTree.Identifier): boolean {
  const variable = scopeOf(use).references.find(({ identifier }) => identifier === use)?.resolved;
  const [definition] = variable?.defs ?? [];
  if (definition === undefined) {
    return false;
  }
  const declared = definition.node;
  if (declared.type === AST_NODE_TYPES.VariableDeclarator) {
    const loop = declared.parent.parent;
    return loop.type === AST_NODE_TYPES.ForOfStatement && isChildList(loop.right);
  }
  if (!isFunction(declared) || declared.params[0] !== definition.name) {
    return false;
  }
  const call = declared.parent;
  if (call.type !== AST_NODE_TYPES.CallExpression) {
    return false;
  }
  const over = call.callee.type === AST_NODE_TYPES.MemberExpression ? call.callee.object : undefined;
  return CHILD_VISITS.has(calledName(call) ?? "") || (over !== undefined && isChildList(over));
}

// Whether a function is a callback handed to a child visit.
const isVisitCallback = (node: TSESTree.Node): boolean =>
  isFunction(node) &&
  node.parent.type === AST_NODE_TYPES.CallExpression &&
  CHILD_VISITS.has(calledName(node.parent) ?? "") &&
  node.parent.arguments.includes(node);

/** Refuses a recursive syntax tree walk: the unwired scans walk on `walkTree`'s explicit stack. */
export const recursiveTreeWalkRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const scopeOf = (node: TSESTree.Node): ReturnType<OrbRuleContext["sourceCode"]["getScope"]> => context.sourceCode.getScope(node);
    return {
      CallExpression: (node: TSESTree.CallExpression): void => {
        const ancestors = context.sourceCode.getAncestors(node);
        const names = ancestors.map(functionName);
        const called = calledName(node);
        // a child visit handed a function it sits in
        const handsItself =
          CHILD_VISITS.has(called ?? "") && node.arguments.some((argument) => argument.type === AST_NODE_TYPES.Identifier && names.includes(argument.name));
        const self = node.callee.type === AST_NODE_TYPES.Identifier ? names.lastIndexOf(node.callee.name) : -1;
        // a call of a function it sits in, from a callback handed to a child visit inside that function, or on a child node
        const recurses =
          self >= 0 &&
          (ancestors.slice(self + 1).some(isVisitCallback) ||
            node.arguments.some((argument) => argument.type === AST_NODE_TYPES.Identifier && bindsChild(scopeOf, argument)));
        if (handsItself || recurses) {
          context.report({ node, message: MESSAGE });
        }
      },
    };
  },
};
