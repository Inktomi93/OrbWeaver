// A capability row file states a model fact only through a typed model table's field or a row's `match`, never by
// branching on a model id in code: an if-chain, a `startsWith` or a hand-written regex over the name decides a fact
// no table states and no row cites. The sibling rule `closed-model-ids.ts` reads the `match` patterns; this one reads
// the code around them.
//
// Refused in a row file: a regex literal and a `RegExp` built at run time (a row's pattern is text the row compiler
// compiles); a string test (`startsWith`, `endsWith`, `includes`, `match`, `matchAll`, `search`, `indexOf`,
// `lastIndexOf`) given literal text; and a comparison or `switch` that sets a name
// against literal text, where the name is an id's (`model`, `modelId`, `id`, `key`, `name`). A table predicate that
// compares a fact (`samplers === "refused"`) reads a field, not a name, and passes.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const STRING_TESTS = new Set(["startsWith", "endsWith", "includes", "match", "matchAll", "search", "indexOf", "lastIndexOf"]);
const ID_NAMES = new Set(["model", "modelId", "id", "key", "name"]);
const TABLE_HOME = "packages/inference/src/capability/sources/models/";
const MESSAGE = `Branching on a model id decides a fact no table states. Add a field to the model's entry in its vendor's table under ${TABLE_HOME}, or a family pattern to a row's \`match\`.`;

const isTextLiteral = (node: TSESTree.Node): boolean =>
  (node.type === AST_NODE_TYPES.Literal && typeof node.value === "string") || node.type === AST_NODE_TYPES.TemplateLiteral;

const isRegexLiteral = (node: TSESTree.Node): boolean => node.type === AST_NODE_TYPES.Literal && "regex" in node;

// The name an operand reads: an identifier, or the property a member access ends on.
function nameOf(node: TSESTree.Node): string | undefined {
  if (node.type === AST_NODE_TYPES.Identifier) {
    return node.name;
  }
  if (node.type === AST_NODE_TYPES.MemberExpression && node.property.type === AST_NODE_TYPES.Identifier) {
    return node.property.name;
  }
  return undefined;
}

const readsAnId = (node: TSESTree.Node): boolean => ID_NAMES.has(nameOf(node) ?? "");

/** Refuses code in a capability row file that branches on a model id instead of reading a table field. */
export const modelIdBranchRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const report = (node: TSESTree.Node): void => {
      context.report({ node, message: MESSAGE });
    };
    return {
      Literal: (node: TSESTree.Literal): void => {
        if (isRegexLiteral(node)) {
          report(node);
        }
      },
      NewExpression: (node: TSESTree.NewExpression): void => {
        if (node.callee.type === AST_NODE_TYPES.Identifier && node.callee.name === "RegExp") {
          report(node);
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        if (node.callee.type === AST_NODE_TYPES.Identifier && node.callee.name === "RegExp") {
          report(node);
          return;
        }
        if (node.callee.type !== AST_NODE_TYPES.MemberExpression || node.callee.property.type !== AST_NODE_TYPES.Identifier) {
          return;
        }
        const method = node.callee.property.name;
        if (STRING_TESTS.has(method) && node.arguments.some(isTextLiteral)) {
          report(node);
        }
      },
      BinaryExpression: (node: TSESTree.BinaryExpression): void => {
        if (!["===", "!==", "==", "!="].includes(node.operator)) {
          return;
        }
        if ((isTextLiteral(node.left) && readsAnId(node.right)) || (isTextLiteral(node.right) && readsAnId(node.left))) {
          report(node);
        }
      },
      SwitchStatement: (node: TSESTree.SwitchStatement): void => {
        if (readsAnId(node.discriminant)) {
          report(node);
        }
      },
    };
  },
};
