// A capability row names a closed set of model ids only through a typed model table in
// `packages/inference/src/capability/sources/models/`, where a new model is one key that states every fact. A shipped
// row's `ids` takes only an id that table minted (`ModelTableId`), so an id list a row file spells is a type error
// (`tests/inference/capability/sources/rows.test-d.ts`); this rule refuses the other spelling, a `model` pattern that
// names model ids one by one. A family pattern that must catch an
// unlisted generation stays a pattern.
//
// The rule reads every `model` property of every object in a row file, so a match held in a `const`, spread from one,
// chosen by a conditional or handed to a helper is read where it is written. It folds the value to text: a literal, a
// `+` join, or a template or `const` in the row file. A template part the file cannot resolve, such as a router's id
// prefix, an imported family or a helper's parameter, folds to empty text, which keeps the shape of the rest. A value
// built any other way is refused, because its shape cannot be read.
//
// A pattern is read path by path: each choice of a branch at each unquantified alternation is one path. A path is a
// literal id when it opens on `^`, closes on `$` and holds no unbounded quantifier outside a lookaround. A literal path
// is refused unless an open path continues it: `gpt-(5\.6|6)([.-]|$)` is the family root idiom, where `gpt-6` alone and
// `gpt-6` with a tail are both meant. A quantified group is one step on a path, so an optional `:variant` tail with an
// unbounded quantifier keeps every path through it open.

import type { RuleVisitor } from "@eslint/core";
import type { AST } from "@eslint-community/regexpp";
import { RegExpParser } from "@eslint-community/regexpp";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import { constantInitializer, STATIC_CONST_DEPTH, staticKeyName, staticTextValue, unwrapTsValue } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MODEL_KEY = "model";
const TABLE_HOME = "packages/inference/src/capability/sources/models/";

type Path = readonly AST.Element[];

const isLookaround = (element: AST.Element): boolean => element.type === "Assertion" && (element.kind === "lookahead" || element.kind === "lookbehind");
const isGroup = (element: AST.Element): element is AST.CapturingGroup | AST.Group => element.type === "Group" || element.type === "CapturingGroup";
const isEdge = (element: AST.Element | undefined, edge: AST.EdgeAssertion["kind"]): boolean => element?.type === "Assertion" && element.kind === edge;

function unbounded(element: AST.Element): boolean {
  if (isLookaround(element)) {
    return false;
  }
  if (element.type === "Quantifier") {
    return element.max === Number.POSITIVE_INFINITY || unbounded(element.element);
  }
  return isGroup(element) && element.alternatives.some((alternative) => alternative.elements.some(unbounded));
}

// Every way through the alternatives, with each unquantified group expanded into its branches and lookarounds dropped.
function paths(alternatives: readonly AST.Alternative[]): readonly Path[] {
  return alternatives.flatMap((alternative) =>
    alternative.elements.reduce<readonly Path[]>(
      (heads, element) => {
        if (isLookaround(element)) {
          return heads;
        }
        const tails = isGroup(element) ? paths(element.alternatives) : [[element]];
        return heads.flatMap((head) => tails.map((tail) => [...head, ...tail]));
      },
      [[]],
    ),
  );
}

const isLiteralId = (path: Path): boolean => isEdge(path.at(0), "start") && isEdge(path.at(-1), "end") && !path.some(unbounded);

// An open path that runs on from the literal path's text: the literal is a family root, not a listed id.
const continues = (open: Path, literal: Path): boolean => {
  const root = literal.slice(0, -1);
  return open.length > root.length && root.every((element, index) => open[index]?.raw === element.raw);
};

// Whether a model pattern names a model id one by one. A pattern that does not parse is the row schema's to refuse.
function namesLiteralIds(source: string): boolean {
  let pattern: AST.Pattern;
  try {
    pattern = new RegExpParser().parsePattern(source);
  } catch {
    return false;
  }
  const all = paths(pattern.alternatives);
  const open = all.filter((path) => !isLiteralId(path));
  return all.some((path) => isLiteralId(path) && !open.some((family) => continues(family, path)));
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

/** Refuses a model pattern in a capability row file that names model ids one by one, or whose text cannot be read. */
export const closedModelIdsRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      Property: (node: TSESTree.Property): void => {
        if (node.parent.type !== AST_NODE_TYPES.ObjectExpression || staticKeyName(context, node) !== MODEL_KEY) {
          return;
        }
        const source = patternText(context, node.value);
        if (source === undefined) {
          context.report({
            node,
            message: "Write a row's model pattern as static text (a literal, a template or a `const` holding one), so its shape can be read.",
          });
        } else if (namesLiteralIds(source)) {
          context.report({
            node,
            message: `This pattern names model ids one by one. State the models in their vendor's table under ${TABLE_HOME} and read \`ids\` from it; a family that must catch an unlisted generation stays an open pattern.`,
          });
        }
      },
    };
  },
};
