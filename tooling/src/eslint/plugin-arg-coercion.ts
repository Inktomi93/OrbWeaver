// `orb/plugin-arg-coercion`: a host function takes a guest string argument only through the membrane's intake. A String
// call, a template or a `+` over a guest argument element coerces it to text, so an array arrives as its join.
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES as T, TSESLint } from "@typescript-eslint/utils";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const GUEST_ARGS = "args";

const MESSAGE =
  "Take a guest string argument through the membrane's intake, `stringArg` in `membrane.ts`, which refuses a non-string: a coercion hands the host text the guest never passed (an array's join), and an array crosses by a different path than a top-level string, so one key would reach the host two ways.";

const isArgs = (node: TSESTree.Node | null): boolean => node?.type === T.Identifier && node.name === GUEST_ARGS;

// `args[i]` or `args?.[i]`: a computed read of the host function's guest argument array.
function isElementRead(node: TSESTree.Node): boolean {
  const read = node.type === T.ChainExpression ? node.expression : node;
  return read.type === T.MemberExpression && read.computed && isArgs(read.object);
}

// A binding that holds a guest element: destructured from `args`, or initialized from an element read.
function isElementBinding(context: OrbRuleContext, node: TSESTree.Identifier): boolean {
  const definition = context.sourceCode.getScope(node).references.find((reference) => reference.identifier === node)?.resolved?.defs[0];
  if (definition?.type !== TSESLint.Scope.DefinitionType.Variable) {
    return false;
  }
  const { id, init } = definition.node;
  if (init === null) {
    return false;
  }
  return id.type === T.ArrayPattern ? isArgs(init) : id.type === T.Identifier && isElementRead(init);
}

/** Refuses a String call, a template placeholder and a `+` operand that is a guest argument element or a binding of one. */
export const pluginArgCoercionRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const check = (node: TSESTree.Node | undefined): void => {
      if (node !== undefined && (isElementRead(node) || (node.type === T.Identifier && isElementBinding(context, node)))) {
        context.report({ node, message: MESSAGE });
      }
    };
    return {
      "CallExpression[callee.type='Identifier'][callee.name='String']": (node: TSESTree.CallExpression): void => check(node.arguments[0]),
      TemplateLiteral: (node: TSESTree.TemplateLiteral): void => node.expressions.forEach(check),
      "BinaryExpression[operator='+']": (node: TSESTree.BinaryExpression): void => {
        check(node.left);
        check(node.right);
      },
      "AssignmentExpression[operator='+=']": (node: TSESTree.AssignmentExpression): void => check(node.right),
    };
  },
};
