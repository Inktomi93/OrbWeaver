// `orb/plugin-arg-coercion`: a host function takes a guest string argument only through the membrane's intake. A String
// call, a template or a `+` over a guest argument element coerces it to text, so an array arrives as its join.
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES as T, TSESLint } from "@typescript-eslint/utils";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const GUEST_ARGS = "args";
const ELEMENT_METHOD = "at";

const MESSAGE =
  "Take a guest string argument through the membrane's intake, `stringArg` in `membrane.ts`, which refuses a non-string: a coercion hands the host text the guest never passed (an array's join), and an array crosses by a different path than a top-level string, so one key would reach the host two ways.";

// The declarator that binds the local variable `node` reads, if any.
function declaratorOf(context: OrbRuleContext, node: TSESTree.Identifier): TSESTree.VariableDeclarator | undefined {
  const definition = context.sourceCode.getScope(node).references.find((reference) => reference.identifier === node)?.resolved?.defs[0];
  return definition?.type === TSESLint.Scope.DefinitionType.Variable ? definition.node : undefined;
}

// The guest argument array: `args`, or a local that aliases it (`const list = args`).
function isArgs(context: OrbRuleContext, node: TSESTree.Node | null): boolean {
  if (node?.type !== T.Identifier) {
    return false;
  }
  if (node.name === GUEST_ARGS) {
    return true;
  }
  const declarator = declaratorOf(context, node);
  return declarator?.id.type === T.Identifier && declarator.init !== null && isArgs(context, declarator.init);
}

// An element read of the guest argument array: `args[i]`, `args.at(i)`, or either optional.
function isElementRead(context: OrbRuleContext, node: TSESTree.Node): boolean {
  const read = node.type === T.ChainExpression ? node.expression : node;
  if (read.type === T.MemberExpression) {
    return read.computed && isArgs(context, read.object);
  }
  if (read.type !== T.CallExpression || read.callee.type !== T.MemberExpression || read.callee.computed) {
    return false;
  }
  return read.callee.property.type === T.Identifier && read.callee.property.name === ELEMENT_METHOD && isArgs(context, read.callee.object);
}

// A binding that holds a guest element: destructured from the argument array, or initialized from an element read.
function isElementBinding(context: OrbRuleContext, node: TSESTree.Identifier): boolean {
  const declarator = declaratorOf(context, node);
  if (declarator === undefined || declarator.init === null) {
    return false;
  }
  const { id, init } = declarator;
  return id.type === T.ArrayPattern ? isArgs(context, init) : id.type === T.Identifier && isElementRead(context, init);
}

/** Refuses a String call, a template placeholder and a `+` operand that is a guest argument element or a binding of one. */
export const pluginArgCoercionRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const check = (node: TSESTree.Node | undefined): void => {
      if (node !== undefined && (isElementRead(context, node) || (node.type === T.Identifier && isElementBinding(context, node)))) {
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
