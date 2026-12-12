// A capability row names a closed set of model ids only through a typed model table in
// `packages/inference/src/capability/sources/models/`, where a new model is one key that states every fact. The rule
// refuses the two other spellings of a closed set in a row's `match`: a `model` pattern whose matched id set is finite,
// and an `ids` list written as string text. A family pattern that must catch an unlisted generation stays a pattern.
//
// A pattern's id set is finite when every path through it is anchored at both ends (`^` … `$`, through any group) and no
// quantifier outside a lookaround is unbounded. The pattern is the row's folded text: a literal, a `+` join, or a
// template or `const` in the row file. A template part the file cannot resolve, such as a router's id prefix or an
// imported family, folds to empty text, which keeps the shape of the rest; a pattern built any other way is refused,
// because its shape cannot be read. An `ids` entry passes when it is not text: a table read, or a typed key such as a
// price list's `model`.

import type { RuleVisitor } from "@eslint/core";
import type { AST } from "@eslint-community/regexpp";
import { RegExpParser } from "@eslint-community/regexpp";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import { constantInitializer, STATIC_CONST_DEPTH, staticKeyName, staticTextValue, unwrapTsValue } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MATCH_KEY = "match";
const MODEL_KEY = "model";
const IDS_KEY = "ids";
const TABLE_HOME = "packages/inference/src/capability/sources/models/";

type Edge = AST.EdgeAssertion["kind"];

const isLookaround = (element: AST.Element): boolean => element.type === "Assertion" && (element.kind === "lookahead" || element.kind === "lookbehind");

// Every alternative opens (or closes) on the edge assertion, directly or through a group whose every path does.
function anchored(alternatives: readonly AST.Alternative[], edge: Edge): boolean {
  return alternatives.every((alternative) => {
    const elements = alternative.elements.filter((element) => !isLookaround(element));
    const outer = edge === "start" ? elements.at(0) : elements.at(-1);
    if (outer === undefined) {
      return false;
    }
    if (outer.type === "Assertion") {
      return outer.kind === edge;
    }
    return (outer.type === "Group" || outer.type === "CapturingGroup") && anchored(outer.alternatives, edge);
  });
}

function unbounded(alternatives: readonly AST.Alternative[]): boolean {
  return alternatives.some((alternative) =>
    alternative.elements.some((element) => {
      if (isLookaround(element)) {
        return false;
      }
      if (element.type === "Quantifier") {
        const inner = element.element;
        return element.max === Number.POSITIVE_INFINITY || ((inner.type === "Group" || inner.type === "CapturingGroup") && unbounded(inner.alternatives));
      }
      return (element.type === "Group" || element.type === "CapturingGroup") && unbounded(element.alternatives);
    }),
  );
}

// Whether a model pattern matches a finite set of ids. A pattern that does not parse is the row schema's to refuse.
function isClosedModelPattern(source: string): boolean {
  let pattern: AST.Pattern;
  try {
    pattern = new RegExpParser().parsePattern(source);
  } catch {
    return false;
  }
  return anchored(pattern.alternatives, "start") && anchored(pattern.alternatives, "end") && !unbounded(pattern.alternatives);
}

// The pattern's text, with an unresolved template part as empty text; `undefined` when the value is no text at all.
function patternText(context: OrbRuleContext, node: TSESTree.Node, depth = 0): string | undefined {
  const value = unwrapTsValue(node);
  const part = (child: TSESTree.Node): string => {
    const text = staticTextValue(context, child);
    return typeof text === "string" ? text : (patternText(context, child, depth + 1) ?? "");
  };
  switch (value.type) {
    case AST_NODE_TYPES.Literal:
      return typeof value.value === "string" ? value.value : undefined;
    case AST_NODE_TYPES.TemplateLiteral:
      return value.quasis
        .map((quasi, index) => {
          const expression = value.expressions.at(index);
          return `${quasi.value.cooked}${expression === undefined ? "" : part(expression)}`;
        })
        .join("");
    case AST_NODE_TYPES.BinaryExpression:
      return value.operator === "+" ? `${part(value.left)}${part(value.right)}` : undefined;
    case AST_NODE_TYPES.Identifier: {
      const initializer = depth >= STATIC_CONST_DEPTH ? undefined : constantInitializer(context, value);
      return initializer === undefined ? undefined : patternText(context, initializer, depth + 1);
    }
    default:
      return undefined;
  }
}

const heldValue = (context: OrbRuleContext, node: TSESTree.Node): TSESTree.Node => {
  const value = unwrapTsValue(node);
  return value.type === AST_NODE_TYPES.Identifier ? (constantInitializer(context, value) ?? value) : value;
};

// An entry written as text: a string literal or a template, read through a `const` that holds one.
const isTextEntry = (context: OrbRuleContext, entry: TSESTree.Node): boolean => {
  const value = heldValue(context, entry);
  return (value.type === AST_NODE_TYPES.Literal && typeof value.value === "string") || value.type === AST_NODE_TYPES.TemplateLiteral;
};

/** Refuses a closed id set in a capability row's `match` that does not come from a model table. */
export const closedModelIdsRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const judgeModel = (property: TSESTree.Property): void => {
      const source = patternText(context, property.value);
      if (typeof source !== "string") {
        context.report({
          node: property,
          message: "Write a row's model pattern as static text (a literal, a template or a `const` holding one), so its shape can be read.",
        });
        return;
      }
      if (isClosedModelPattern(source)) {
        context.report({
          node: property,
          message: `This pattern matches a closed set of model ids. State the models in their vendor's table under ${TABLE_HOME} and read \`ids\` from it; a family that must catch an unlisted generation stays an open pattern.`,
        });
      }
    };
    const judgeIds = (property: TSESTree.Property): void => {
      const list = heldValue(context, property.value);
      if (list.type === AST_NODE_TYPES.ArrayExpression && list.elements.some((entry) => entry !== null && isTextEntry(context, entry))) {
        context.report({
          node: property,
          message: `These ids are written as text. State the models in their vendor's table under ${TABLE_HOME} and read \`ids\` from it.`,
        });
      }
    };
    return {
      Property: (node: TSESTree.Property): void => {
        const match = node.parent;
        const owner = match.parent;
        if (
          match.type !== AST_NODE_TYPES.ObjectExpression ||
          owner.type !== AST_NODE_TYPES.Property ||
          owner.value !== match ||
          staticKeyName(context, owner) !== MATCH_KEY
        ) {
          return;
        }
        const key = staticKeyName(context, node);
        if (key === MODEL_KEY) {
          judgeModel(node);
        } else if (key === IDS_KEY) {
          judgeIds(node);
        }
      },
    };
  },
};
