// A URL host reaches an address judgement only through `unbracketHost` (`@orb/kit/ip`). `new URL("http://[::1]").hostname`
// keeps the brackets, `parseIp` reads `[::1]` as no address, and a host that is no address sits in no range, so every range
// check passes it in silence. The rule follows the judged argument back through string calls, conditionals and `const`
// bindings, and refuses it when it ends at a `.hostname` read; a call to any other function ends the trace.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MESSAGE =
  "A URL host reaches an address judgement with its IPv6 brackets: `parseIp` reads `[::1]` as no address, so the host passes every range check. Pass the host through `unbracketHost` from `@orb/kit/ip` first.";

/** The functions that judge an address, so a bracketed host reads as none to them. */
const ADDRESS_JUDGES: ReadonlySet<string> = new Set(["parseIp", "parseCidr", "isInRanges", "isPrivateOrLoopback", "isPublicUnicast"]);
/** The string methods a host keeps its brackets through, the hand-made unbracket spellings included. */
const HOST_PRESERVING_METHODS: ReadonlySet<string> = new Set([
  "toLowerCase",
  "toLocaleLowerCase",
  "trim",
  "trimStart",
  "trimEnd",
  "replace",
  "replaceAll",
  "slice",
]);
const HOSTNAME = "hostname";
// A bound on the `const` chain the trace follows, so a binding cycle cannot loop it.
const TRACE_DEPTH = 8;

function calleeName(call: TSESTree.CallExpression): string | null | undefined {
  return call.callee.type === AST_NODE_TYPES.Identifier ? call.callee.name : staticMemberName(call.callee);
}

/** Whether `node` can carry a URL's `.hostname` read to where it is used, brackets and all. */
function carriesHostname(context: OrbRuleContext, node: TSESTree.Node, depth: number): boolean {
  if (depth > TRACE_DEPTH) {
    return false;
  }
  switch (node.type) {
    case AST_NODE_TYPES.MemberExpression:
      return staticMemberName(node) === HOSTNAME;
    case AST_NODE_TYPES.ChainExpression:
    case AST_NODE_TYPES.TSNonNullExpression:
    case AST_NODE_TYPES.TSAsExpression:
    case AST_NODE_TYPES.TSSatisfiesExpression:
      return carriesHostname(context, node.expression, depth);
    case AST_NODE_TYPES.ConditionalExpression:
      return carriesHostname(context, node.consequent, depth) || carriesHostname(context, node.alternate, depth);
    case AST_NODE_TYPES.LogicalExpression:
      return carriesHostname(context, node.left, depth) || carriesHostname(context, node.right, depth);
    case AST_NODE_TYPES.CallExpression:
      return (
        node.callee.type === AST_NODE_TYPES.MemberExpression &&
        HOST_PRESERVING_METHODS.has(staticMemberName(node.callee) ?? "") &&
        carriesHostname(context, node.callee.object, depth)
      );
    case AST_NODE_TYPES.Identifier:
      return constInitializers(context, node).some((init) => carriesHostname(context, init, depth + 1));
    default:
      return false;
  }
}

/** The initializer of the `const` an identifier reads, when it has exactly one plain declarator. */
function constInitializers(context: OrbRuleContext, identifier: TSESTree.Identifier): readonly TSESTree.Expression[] {
  const variable = context.sourceCode.getScope(identifier).references.find((reference) => reference.identifier === identifier)?.resolved;
  const [def, ...more] = variable?.defs ?? [];
  if (def === undefined || more.length > 0 || def.node.type !== AST_NODE_TYPES.VariableDeclarator || def.node.id.type !== AST_NODE_TYPES.Identifier) {
    return [];
  }
  const declaration = def.parent;
  return declaration?.type === AST_NODE_TYPES.VariableDeclaration && declaration.kind === "const" && def.node.init !== null ? [def.node.init] : [];
}

/** Refuses an address judgement whose argument is a URL host still spelled with its IPv6 brackets. */
export const unbracketedHostJudgementRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      CallExpression: (node: TSESTree.CallExpression): void => {
        if (!ADDRESS_JUDGES.has(calleeName(node) ?? "")) {
          return;
        }
        for (const argument of node.arguments) {
          if (argument.type !== AST_NODE_TYPES.SpreadElement && carriesHostname(context, argument, 0)) {
            context.report({ node: argument, message: MESSAGE });
          }
        }
      },
    };
  },
};
