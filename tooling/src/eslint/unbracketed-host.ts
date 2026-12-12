// A URL host reaches an address judgement only through `unbracketHost` (`@orb/kit/ip`). `new URL("http://[::1]").hostname`
// keeps the brackets, `parseIp` reads `[::1]` as no address, and a host that is no address sits in no range, so every range
// check passes it in silence. The rule follows the judged argument back through string calls, conditionals, every write
// of a variable (`const`, `let`, a later assignment), a destructured `hostname`, and a parameter to each argument the
// file's own calls of that function pass it; it refuses the argument when a path ends at a `.hostname` read. A call to
// any other function ends the trace, and so does a function the file never calls by name (an export, a callback).

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";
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
// A bound on the binding and call chain the trace follows, so a cycle (`host = host.trim()`, recursion) cannot loop it.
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
      return identifierCarriesHostname(context, node, depth + 1);
    default:
      return false;
  }
}

/** Whether any value the variable an identifier reads can hold is a host: a write to it (its initializer or a later
 *  assignment), a `hostname` it was destructured from (in its declaration, a parameter or a destructuring assignment),
 *  or an argument a call passes to it as a parameter. */
function identifierCarriesHostname(context: OrbRuleContext, identifier: TSESTree.Identifier, depth: number): boolean {
  const variable = context.sourceCode.getScope(identifier).references.find((reference) => reference.identifier === identifier)?.resolved;
  if (variable === null || variable === undefined) {
    return false;
  }
  return (
    variable.defs.some(
      (def) => destructuredKey(def.name) === HOSTNAME || parameterArguments(context, def).some((arg) => carriesHostname(context, arg, depth)),
    ) ||
    variable.references.some(
      (reference) =>
        // A destructuring write's `writeExpr` is the whole source object, so the property it reads names the host.
        (reference.isWrite() && destructuredKey(reference.identifier) === HOSTNAME) ||
        (reference.writeExpr !== null && reference.writeExpr !== undefined && carriesHostname(context, reference.writeExpr, depth)),
    )
  );
}

/** The property a binding was destructured from (`{ hostname }`, `{ hostname: host }`, `{ hostname = "" }`), at any depth
 *  of a declaration's or a parameter's pattern. */
function destructuredKey(name: TSESTree.Node): string | undefined {
  const holder = name.parent?.type === AST_NODE_TYPES.AssignmentPattern && name.parent.left === name ? name.parent : name;
  const property = holder.parent;
  if (property?.type !== AST_NODE_TYPES.Property || property.value !== holder || property.parent.type !== AST_NODE_TYPES.ObjectPattern) {
    return undefined;
  }
  if (property.key.type === AST_NODE_TYPES.Identifier && !property.computed) {
    return property.key.name;
  }
  return property.key.type === AST_NODE_TYPES.Literal ? String(property.key.value) : undefined;
}

/** The name a function is called by and the node that declares it: its own declaration, or a declarator it initializes. */
function calledName(
  fn: TSESTree.FunctionDeclaration | TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression,
): { readonly owner: TSESTree.Node; readonly name: string } | null {
  if (fn.type === AST_NODE_TYPES.FunctionDeclaration) {
    return fn.id === null ? null : { owner: fn, name: fn.id.name };
  }
  const declarator = fn.parent;
  if (declarator.type !== AST_NODE_TYPES.VariableDeclarator || declarator.init !== fn || declarator.id.type !== AST_NODE_TYPES.Identifier) {
    return null;
  }
  return { owner: declarator, name: declarator.id.name };
}

/** The arguments the file's own calls pass to a parameter, when its function is declared or bound to a name it is called
 *  by; an export or a callback is called from somewhere this file cannot see. */
function parameterArguments(context: OrbRuleContext, def: TSESLint.Scope.Definition): readonly TSESTree.Node[] {
  if (def.type !== TSESLint.Scope.DefinitionType.Parameter) {
    return [];
  }
  const fn = def.node;
  if (fn.type !== AST_NODE_TYPES.FunctionDeclaration && fn.type !== AST_NODE_TYPES.FunctionExpression && fn.type !== AST_NODE_TYPES.ArrowFunctionExpression) {
    return [];
  }
  const index = fn.params.findIndex((param) => param === def.name || (param.type === AST_NODE_TYPES.AssignmentPattern && param.left === def.name));
  const named = calledName(fn);
  if (index === -1 || named === null) {
    return [];
  }
  return context.sourceCode
    .getDeclaredVariables(named.owner)
    .filter((variable) => variable.name === named.name)
    .flatMap((variable) => variable.references)
    .flatMap((reference) => {
      const call = reference.identifier.parent;
      const argument = call.type === AST_NODE_TYPES.CallExpression && call.callee === reference.identifier ? call.arguments[index] : undefined;
      return argument === undefined || argument.type === AST_NODE_TYPES.SpreadElement ? [] : [argument];
    });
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
