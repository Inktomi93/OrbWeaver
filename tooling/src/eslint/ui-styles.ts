import { dirname, resolve } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";
import ts from "typescript";
import { UI_SOURCE_ROOT, underRoot } from "../floor/shared-facts/react-roots.ts";
import type { TypeServices } from "./checker.ts";
import { requireTypeServices } from "./checker.ts";
import { lexicalVariable } from "./general.ts";
import {
  accessedName,
  constantInitializer,
  importedSymbol,
  isObjectGlobal,
  isStyleMember,
  isValueWrapper,
  jsxProperties,
  STATIC_CONST_DEPTH,
  staticKeyName,
  staticObjectProperties,
  staticTextValue,
  staticValueOptions,
  unwrapTsValue,
} from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

const TOKEN_BACKED_STYLE_PROPS = new Set(
  [
    "borderRadius",
    "border",
    "borderWidth",
    "borderTop",
    "borderRight",
    "borderBottom",
    "borderLeft",
    "borderInline",
    "borderBlock",
    "borderInlineWidth",
    "borderBlockWidth",
    "boxShadow",
    "color",
    "background",
    "backgroundColor",
    "transition",
    "transitionDuration",
    "transitionTimingFunction",
    "animation",
    "gap",
    "rowGap",
    "columnGap",
    "padding",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "paddingInline",
    "paddingBlock",
    "paddingInlineStart",
    "paddingInlineEnd",
    "paddingBlockStart",
    "paddingBlockEnd",
    "margin",
    "marginTop",
    "marginRight",
    "marginBottom",
    "marginLeft",
    "marginInlineStart",
    "marginInlineEnd",
    "marginBlockStart",
    "marginBlockEnd",
    "width",
    "height",
    "minWidth",
    "minHeight",
    "maxWidth",
    "maxHeight",
    "inlineSize",
    "blockSize",
    "minInlineSize",
    "minBlockSize",
    "maxInlineSize",
    "maxBlockSize",
    "inset",
    "top",
    "right",
    "bottom",
    "left",
    "fontSize",
    "lineHeight",
    "letterSpacing",
    "fontFamily",
    "textUnderlineOffset",
    "textDecorationThickness",
    "strokeWidth",
    "barWidth",
    "barMaxWidth",
    "symbolSize",
    "itemWidth",
    "itemHeight",
    "itemGap",
    "zIndex",
  ].flatMap((name) => [name, name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)]),
);

const RAW_STYLE_UNIT = /\d(?:\.\d+)?\s*(?:px|rem|em|%|ms|s|vh|vw|vmin|vmax|ch|cqh|cqw|fr|deg)\b/u;

const RAW_STYLE_COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\s*\((?!\s*from\s+var\(--color-)/u;

const RAW_STYLE_EASING = /\b(?:ease-in-out|ease-in|ease-out|ease|linear|cubic-bezier)(?![\w-])/u;
const RAW_STYLE_HEX = /#[0-9a-fA-F]{3,8}\b/u;

const CSS_TEXT = "cssText";

const BARE_STYLE_NUMBER = /^-?\d+(?:\.\d+)?$/u;

const STYLE_KEYWORDS = new Set(["inherit", "initial", "unset", "revert", "revert-layer", "currentColor", "transparent", "none"]);
const TOKEN_REFERENCE = /var\(--[\w-]+\)/gu;
const FULL_VIEWPORT_EXTENT = /\b100(?:dvh|dvw|vh|vw)\b/gu;

const styleResidue = (text: string): string => text.replaceAll(TOKEN_REFERENCE, "").replaceAll(FULL_VIEWPORT_EXTENT, "").trim();

function isRawStyleValue(name: string, value: string | number | undefined): boolean {
  const text = value === undefined ? "" : String(value).trim();
  if (text === "" || STYLE_KEYWORDS.has(text)) {
    return false;
  }
  const remainder = styleResidue(text);
  if (BARE_STYLE_NUMBER.test(remainder)) {
    return Number(remainder) !== 0;
  }
  return (
    RAW_STYLE_UNIT.test(remainder) ||
    RAW_STYLE_COLOR.test(text) ||
    RAW_STYLE_EASING.test(remainder) ||
    ((name === "fontFamily" || name === "font-family") && remainder !== "") ||
    ((name === "color" || name.endsWith("Color") || name.endsWith("-color")) && /^[a-z]+$/iu.test(remainder))
  );
}

const OFF_TOKEN_STYLE_MESSAGE =
  "A token-backed CSS property (radius, shadow, colour, motion, spacing) is written as a raw literal inline; use a Tailwind token utility or reference a var(--…) token from tokens.json.";

interface StyleText {
  readonly value: string | number;
  readonly complete: boolean;
}

const UNRESOLVED_STYLE: readonly StyleText[] = [{ value: "__runtime__", complete: false }];

function joinStyleText(left: readonly StyleText[], right: readonly StyleText[]): StyleText[] {
  return (left.length === 0 ? UNRESOLVED_STYLE : left).flatMap((a) =>
    (right.length === 0 ? UNRESOLVED_STYLE : right).map((b) => ({ value: `${a.value}${b.value}`, complete: a.complete && b.complete })),
  );
}

function styleTexts(context: OrbRuleContext, node: TSESTree.Node, seen = new Set<TSESTree.Node>()): readonly StyleText[] {
  const value = unwrapTsValue(node);
  if (seen.has(value)) {
    return [];
  }
  seen.add(value);
  const exact = staticTextValue(context, value);
  if (exact !== undefined) {
    return [{ value: exact, complete: true }];
  }
  const next = (child: TSESTree.Node): readonly StyleText[] => styleTexts(context, child, new Set(seen));
  if (value.type === AST_NODE_TYPES.TemplateLiteral) {
    let texts: readonly StyleText[] = [{ value: value.quasis[0]?.value.cooked ?? "", complete: true }];
    value.expressions.forEach((expression, index) => {
      texts = joinStyleText(joinStyleText(texts, next(expression)), [{ value: value.quasis[index + 1]?.value.cooked ?? "", complete: true }]);
    });
    return texts;
  }
  if (value.type === AST_NODE_TYPES.BinaryExpression && value.operator === "+") {
    return joinStyleText(next(value.left), next(value.right));
  }
  if (value.type === AST_NODE_TYPES.ArrayExpression) {
    return value.elements.flatMap((element) => (element === null || element.type === AST_NODE_TYPES.SpreadElement ? [] : next(element)));
  }
  if (value.type === AST_NODE_TYPES.Identifier) {
    const binding = lexicalVariable(context, value)?.defs[0]?.name;
    if (binding?.parent.type === AST_NODE_TYPES.AssignmentPattern && binding.parent.left === binding) {
      return next(binding.parent.right);
    }
  }
  return staticValueOptions(context, value)
    .filter((option) => option !== value)
    .flatMap(next);
}

function editorThemeFactory(context: OrbRuleContext, value: TSESTree.MemberExpression): boolean {
  if (accessedName(context, value) !== "theme") {
    return false;
  }
  const imported = importedSymbol(context, value.object);
  return imported?.name === "EditorView" && (imported.source === "codemirror" || imported.source === "@codemirror/view");
}

// A chart builder returns ECharts' own option type, imported from the library by name.
const CHART_OPTION_TYPE = "EChartsOption";
const CHART_LIBRARY = "echarts";

function chartOptionType(context: OrbRuleContext, node: TSESTree.TypeNode | undefined): boolean {
  if (node?.type !== AST_NODE_TYPES.TSTypeReference) {
    return false;
  }
  const imported = importedSymbol(context, node.typeName);
  return imported?.name === CHART_OPTION_TYPE && imported.source === CHART_LIBRARY;
}

function chartStyleObject(context: OrbRuleContext, node: TSESTree.ObjectExpression): boolean {
  let returned = false;
  for (let current: TSESTree.Node = node; current.type !== AST_NODE_TYPES.Program; current = current.parent) {
    const parent = current.parent;
    if (parent.type === AST_NODE_TYPES.CallExpression) {
      return false;
    }
    if (parent.type === AST_NODE_TYPES.VariableDeclarator) {
      return chartOptionType(context, parent.id.typeAnnotation?.typeAnnotation);
    }
    if (parent.type === AST_NODE_TYPES.ReturnStatement) {
      returned = true;
    }
    if (
      parent.type === AST_NODE_TYPES.ArrowFunctionExpression ||
      parent.type === AST_NODE_TYPES.FunctionExpression ||
      parent.type === AST_NODE_TYPES.FunctionDeclaration
    ) {
      return (returned || parent.body === current) && chartOptionType(context, parent.returnType?.typeAnnotation);
    }
  }
  return false;
}

function importedUiElement(context: OrbRuleContext, element: TSESTree.JSXOpeningElement): boolean {
  const imported = importedSymbol(context, element.name);
  return (
    imported !== undefined &&
    (imported.source.startsWith("@orb/ui/") ||
      (imported.source.startsWith(".") && underRoot(posixPath(resolve(dirname(context.filename), imported.source)), UI_SOURCE_ROOT)))
  );
}

const DIMENSION_PROPS = new Set(["width", "height", "size", "strokeWidth"]);

export const offTokenInlineStyleRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    const reported = new Set<TSESTree.Node>();
    const flagWhenRaw = (node: TSESTree.Node, value: TSESTree.Node, name: string): void => {
      const raw = styleTexts(context, value).some((text) =>
        text.complete ? isRawStyleValue(name, text.value) : RAW_STYLE_UNIT.test(styleResidue(String(text.value))) || RAW_STYLE_HEX.test(String(text.value)),
      );
      if (raw && !reported.has(node)) {
        reported.add(node);
        context.report({ node, message: OFF_TOKEN_STYLE_MESSAGE });
      }
    };
    const tokenBacked = (name: string | number | undefined): boolean => name !== undefined && TOKEN_BACKED_STYLE_PROPS.has(name as string);
    // CSS text (`el.style.cssText = "padding: 7px"`) declares each property in its kebab spelling.
    const judgeCssText = (node: TSESTree.Node, value: TSESTree.Node): void => {
      const raw = styleTexts(context, value).some((text) =>
        String(text.value)
          .split(";")
          .some((declaration) => {
            const [property = "", ...rest] = declaration.split(":");
            const name = property.trim().replaceAll(/-([a-z])/gu, (_, letter: string) => letter.toUpperCase());
            return tokenBacked(name) && isRawStyleValue(name, rest.join(":"));
          }),
      );
      if (raw && !reported.has(node)) {
        reported.add(node);
        context.report({ node, message: OFF_TOKEN_STYLE_MESSAGE });
      }
    };
    const judgeObject = (node: TSESTree.Node): void => {
      for (const property of staticObjectProperties(context, node)) {
        const name = staticKeyName(context, property);
        if (name !== undefined && tokenBacked(name)) {
          flagWhenRaw(property, property.value, name);
        }
      }
    };
    const themeNodes = new Set<TSESTree.Node>();
    const judgeTheme = (node: TSESTree.Node): void => {
      if (themeNodes.has(node)) {
        return;
      }
      themeNodes.add(node);
      judgeObject(node);
      for (const property of staticObjectProperties(context, node)) {
        judgeTheme(property.value);
      }
    };
    return {
      "JSXOpeningElement:exit": (element: TSESTree.JSXOpeningElement): void => {
        const ui = importedUiElement(context, element);
        for (const property of jsxProperties(context, element)) {
          if (property.value === null) {
            continue;
          }
          if (property.name === "style") {
            judgeObject(property.value);
          } else if (ui && DIMENSION_PROPS.has(property.name)) {
            flagWhenRaw(property.node, property.value, property.name);
          }
        }
      },
      ObjectExpression: (node: TSESTree.ObjectExpression): void => {
        if (cssPropertiesObject(context, native, node) || chartStyleObject(context, node)) {
          judgeObject(node);
        }
      },
      "AssignmentExpression[operator='='][left.type='MemberExpression']": (
        assignment: TSESTree.AssignmentExpression & { left: TSESTree.MemberExpression },
      ): void => {
        const name = accessedName(context, assignment.left);
        if (tokenBacked(name) && isStyleMember(context, assignment.left.object)) {
          flagWhenRaw(assignment, assignment.right, name ?? "");
        } else if (name === CSS_TEXT && isStyleMember(context, assignment.left.object)) {
          judgeCssText(assignment, assignment.right);
        }
      },
      "CallExpression[callee.type='MemberExpression']": (call: TSESTree.CallExpression & { callee: TSESTree.MemberExpression }): void => {
        const [property, value] = call.arguments;
        if (property !== undefined && editorThemeFactory(context, call.callee)) {
          judgeTheme(property);
        }
        const method = accessedName(context, call.callee);
        // `Object.assign(el.style, { ... })` writes each key as a style property.
        if (method === "assign" && isObjectGlobal(context, call.callee.object) && property !== undefined && isStyleMember(context, property)) {
          for (const source of call.arguments.slice(1)) {
            judgeObject(source);
          }
        }
        const setsStyle = method === "setProperty" && isStyleMember(context, call.callee.object);
        if (setsStyle && value !== undefined && tokenBacked(staticTextValue(context, property as TSESTree.Node))) {
          flagWhenRaw(call, value, String(staticTextValue(context, property as TSESTree.Node)));
        }
      },
    };
  },
};

const STATIC_STYLE_MESSAGE =
  "A static value (a literal, a constant, a token-only calc()) rides a style prop; make it an @orb/ui primitive prop or variant, or a token utility class. A style prop carries only what is computed at runtime from measurement or data.";

/** A binding that cannot hold render data: an import, or a name declared at module scope. */
function moduleLevelBinding(context: OrbRuleContext, identifier: TSESTree.Identifier): boolean {
  const variable = lexicalVariable(context, identifier);
  if (variable === undefined) {
    return true;
  }
  return (
    variable.defs[0]?.type === TSESLint.Scope.DefinitionType.ImportBinding ||
    variable.scope.type === TSESLint.Scope.ScopeType.module ||
    variable.scope.type === TSESLint.Scope.ScopeType.global
  );
}

/** True when `node` can only evaluate to the same thing on every render: built from literals, module-level names,
 *  and calls of them over such values. A parameter, a hook result or a local derived from either is runtime. */
function isStaticValue(context: OrbRuleContext, node: TSESTree.Node, depth = 0): boolean {
  if (depth > STATIC_CONST_DEPTH) {
    return false;
  }
  const expression = unwrapTsValue(node);
  const next = (child: TSESTree.Node): boolean => isStaticValue(context, child, depth + 1);
  switch (expression.type) {
    case AST_NODE_TYPES.Literal:
      return true;
    case AST_NODE_TYPES.Identifier: {
      if (moduleLevelBinding(context, expression)) {
        return true;
      }
      const variable = lexicalVariable(context, expression);
      const binding = variable?.defs[0]?.name;
      if (binding?.parent.type === AST_NODE_TYPES.AssignmentPattern && binding.parent.left === binding) {
        return next(binding.parent.right);
      }
      const initializer = constantInitializer(context, expression);
      return initializer !== undefined && next(initializer);
    }
    case AST_NODE_TYPES.TemplateLiteral:
      return expression.expressions.every(next);
    case AST_NODE_TYPES.MemberExpression: {
      const options = staticValueOptions(context, expression);
      return options.length > 0 ? options.every(next) : next(expression.object) && (!expression.computed || next(expression.property));
    }
    case AST_NODE_TYPES.CallExpression:
      return next(expression.callee) && expression.arguments.every((argument) => argument.type !== AST_NODE_TYPES.SpreadElement && next(argument));
    case AST_NODE_TYPES.UnaryExpression:
      return next(expression.argument);
    case AST_NODE_TYPES.BinaryExpression:
    case AST_NODE_TYPES.LogicalExpression:
      return next(expression.left) && next(expression.right);
    case AST_NODE_TYPES.ConditionalExpression:
      return next(expression.test) && next(expression.consequent) && next(expression.alternate);
    case AST_NODE_TYPES.ObjectExpression:
      return expression.properties.every((property) =>
        property.type === AST_NODE_TYPES.SpreadElement ? next(property.argument) : (!property.computed || next(property.key)) && next(property.value),
      );
    case AST_NODE_TYPES.ArrayExpression:
      return expression.elements.every((element) => element !== null && element.type !== AST_NODE_TYPES.SpreadElement && next(element));
    default:
      return false;
  }
}

/** A value that sets nothing: omitting a property is a runtime choice, not a static style. */
const isAbsentValue = (node: TSESTree.Node): boolean => {
  const value = unwrapTsValue(node);
  return (
    (value.type === AST_NODE_TYPES.Identifier && value.name === "undefined") ||
    (value.type === AST_NODE_TYPES.Literal && (value.value === null || value.value === false))
  );
};

function staticObjectEntries(context: OrbRuleContext, object: TSESTree.ObjectExpression, depth: number): readonly TSESTree.Node[] {
  return object.properties.flatMap((property): readonly TSESTree.Node[] => {
    if (property.type === AST_NODE_TYPES.SpreadElement) {
      return isStaticValue(context, property.argument) ? [property] : staticStyleEntries(context, property.argument, depth + 1);
    }
    const keyFixed = !property.computed || isStaticValue(context, property.key);
    return keyFixed && !isAbsentValue(property.value) && isStaticValue(context, property.value) ? [property] : [];
  });
}

/** The static parts of a style expression: each static property of an object written in place, named by a constant,
 *  spread, or chosen by a runtime condition. A constant's findings are reported at the use. */
function staticStyleEntries(context: OrbRuleContext, node: TSESTree.Node, depth: number): readonly TSESTree.Node[] {
  if (depth > STATIC_CONST_DEPTH) {
    return [];
  }
  const expression = unwrapTsValue(node);
  if (isAbsentValue(expression)) {
    return [];
  }
  switch (expression.type) {
    case AST_NODE_TYPES.ObjectExpression:
      return staticObjectEntries(context, expression, depth);
    case AST_NODE_TYPES.ConditionalExpression:
      return [...staticStyleEntries(context, expression.consequent, depth + 1), ...staticStyleEntries(context, expression.alternate, depth + 1)];
    case AST_NODE_TYPES.LogicalExpression:
      return staticStyleEntries(context, expression.right, depth + 1);
    case AST_NODE_TYPES.Identifier: {
      const initializer = constantInitializer(context, expression);
      if (initializer === undefined) {
        return moduleLevelBinding(context, expression) ? [expression] : [];
      }
      return staticStyleEntries(context, initializer, depth + 1).length === 0 ? [] : [expression];
    }
    case AST_NODE_TYPES.MemberExpression:
      return isStaticValue(context, expression) ? [expression] : [];
    case AST_NODE_TYPES.CallExpression:
      return memoStyleEntries(context, expression, depth);
    default:
      return [];
  }
}

function memoStyleEntries(context: OrbRuleContext, call: TSESTree.CallExpression, depth: number): readonly TSESTree.Node[] {
  const callee = call.callee;
  const member = callee.type === AST_NODE_TYPES.MemberExpression ? accessedName(context, callee) : undefined;
  const hook = callee.type === AST_NODE_TYPES.Identifier ? callee.name : member;
  const callback = call.arguments[0];
  if (hook !== "useMemo" || (callback?.type !== AST_NODE_TYPES.ArrowFunctionExpression && callback?.type !== AST_NODE_TYPES.FunctionExpression)) {
    return [];
  }
  const results =
    callback.body.type === AST_NODE_TYPES.BlockStatement
      ? callback.body.body.flatMap((statement) =>
          statement.type === AST_NODE_TYPES.ReturnStatement && statement.argument !== null ? [statement.argument] : [],
        )
      : [callback.body];
  return results.flatMap((result) => staticStyleEntries(context, result, depth + 1));
}

function cssPropertiesObject(context: OrbRuleContext, native: TypeServices, node: TSESTree.ObjectExpression): boolean {
  const parent = node.parent;
  const wrapped = parent.type === AST_NODE_TYPES.TSAsExpression || parent.type === AST_NODE_TYPES.TSSatisfiesExpression ? parent.typeAnnotation : undefined;
  const annotation = parent.type === AST_NODE_TYPES.VariableDeclarator ? parent.id.typeAnnotation?.typeAnnotation : wrapped;
  if (annotation?.type === AST_NODE_TYPES.TSTypeReference && annotation.typeName.type === AST_NODE_TYPES.Identifier) {
    const definition = lexicalVariable(context, annotation.typeName)?.defs[0];
    if (
      definition?.type === TSESLint.Scope.DefinitionType.ImportBinding &&
      definition.node.type === AST_NODE_TYPES.ImportSpecifier &&
      definition.node.imported.type === AST_NODE_TYPES.Identifier &&
      definition.node.imported.name === "CSSProperties" &&
      definition.parent.type === AST_NODE_TYPES.ImportDeclaration &&
      definition.parent.source.value === "react"
    ) {
      return true;
    }
  }
  const expression = native.esTreeNodeToTSNodeMap.get(node);
  if (!ts.isObjectLiteralExpression(expression)) {
    return false;
  }
  const type = native.checker.getContextualType(expression);
  const symbol = type?.getSymbol();
  return symbol?.name === "CSSProperties" && (symbol.declarations ?? []).some((declaration) => declaration.getSourceFile().fileName.includes("/@types/react/"));
}

/** Static style properties belong to primitive variants; React CSSProperties objects are judged at their authored home. */
export const noStaticStylePropRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const native = requireTypeServices(context);
    return {
      ObjectExpression: (node: TSESTree.ObjectExpression): void => {
        if (cssPropertiesObject(context, native, node)) {
          for (const entry of staticObjectEntries(context, node, 0)) {
            context.report({ node: entry, message: STATIC_STYLE_MESSAGE });
          }
        }
      },
      "JSXOpeningElement:exit": (element: TSESTree.JSXOpeningElement): void => {
        for (const property of jsxProperties(context, element)) {
          if (property.name === "style" && property.value !== null) {
            for (const node of staticStyleEntries(context, property.value, 0)) {
              context.report({ node, message: STATIC_STYLE_MESSAGE });
            }
          }
        }
      },
    };
  },
};

const COLOR_TOKEN_PREFIX = "--color-";

const keyHead = (context: OrbRuleContext, property: TSESTree.Property): string | null | undefined =>
  property.computed && property.key.type === AST_NODE_TYPES.TemplateLiteral ? property.key.quasis[0]?.value.cooked : staticKeyName(context, property);

function overridesColorToken(context: OrbRuleContext, node: TSESTree.Node): boolean {
  return staticObjectProperties(context, node).some((property) => (keyHead(context, property) ?? "").startsWith(COLOR_TOKEN_PREFIX));
}

export const themeOverrideRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      "JSXOpeningElement:exit": (element: TSESTree.JSXOpeningElement): void => {
        for (const property of jsxProperties(context, element)) {
          if (property.name === "style" && property.value !== null && overridesColorToken(context, property.value)) {
            context.report({
              node: property.node,
              message:
                "An inline style prop overrides a --color-* design token; token overrides go through <ThemeScope>, where the value is clamped at the boundary.",
            });
          }
        }
      },
    };
  },
};

const VARIANT_CLOSERS = new Map([
  ["]", "["],
  [")", "("],
  ["}", "{"],
]);

function consumesQuoteOrEscape(state: VariantState, char: string): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (char === "\\") {
    state.escaped = true;
    return true;
  }
  if (state.quote !== "") {
    state.quote = char === state.quote ? "" : state.quote;
    return true;
  }
  if (char === '"' || char === "'") {
    state.quote = char;
    return true;
  }
  return false;
}

function consumesBracket(state: VariantState, char: string): boolean {
  if (char === "[" || char === "(" || char === "{") {
    state.open.push(char);
    return true;
  }
  const opener = VARIANT_CLOSERS.get(char);
  if (opener !== undefined && state.open.at(-1) === opener) {
    state.open.pop();
  }
  return opener !== undefined;
}

function topLevelVariantParts(candidate: string): string[] {
  const state: VariantState = { open: [], quote: "", escaped: false };
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < candidate.length; index += 1) {
    const char = candidate.charAt(index);
    if (consumesQuoteOrEscape(state, char) || consumesBracket(state, char)) {
      continue;
    }
    if (char === ":" && state.open.length === 0) {
      parts.push(candidate.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(candidate.slice(start));
  return parts;
}

const UNREAD_TEXT = "\u0000";

function spellsDarkVariant(text: string): boolean {
  return text
    .split(/\s+/u)
    .filter((candidate) => candidate !== "")
    .some((candidate) =>
      candidate.split(UNREAD_TEXT).some((piece, index, pieces) => {
        const parts = topLevelVariantParts(piece);
        return parts.slice(0, -1).includes("dark") && (parts.at(-1) !== "" || index < pieces.length - 1);
      }),
    );
}

function joinedText(context: OrbRuleContext, node: TSESTree.Node, depth = 0): string {
  const expression = unwrapTsValue(node);
  const next = (child: TSESTree.Node): string => joinedText(context, child, depth + 1);
  switch (expression.type) {
    case AST_NODE_TYPES.Literal:
      return typeof expression.value === "string" || typeof expression.value === "number" ? String(expression.value) : UNREAD_TEXT;
    case AST_NODE_TYPES.TemplateLiteral:
      return expression.quasis.map((quasi, index) => quasi.value.cooked + (expression.expressions[index] ? next(expression.expressions[index]) : "")).join("");
    case AST_NODE_TYPES.BinaryExpression:
      return expression.operator === "+" ? next(expression.left) + next(expression.right) : UNREAD_TEXT;
    case AST_NODE_TYPES.Identifier: {
      const initializer = depth >= STATIC_CONST_DEPTH ? undefined : constantInitializer(context, expression);
      const text = initializer === undefined ? UNREAD_TEXT : next(initializer);
      return spellsDarkVariant(text) ? UNREAD_TEXT : text;
    }
    default:
      return UNREAD_TEXT;
  }
}

function isOutermostText(node: TSESTree.Expression): boolean {
  let current = node;
  let parent = current.parent;
  while (isValueWrapper(parent) && parent.expression === current) {
    current = parent;
    parent = current.parent;
  }
  const joined =
    (parent.type === AST_NODE_TYPES.BinaryExpression && parent.operator === "+") ||
    (parent.type === AST_NODE_TYPES.TemplateLiteral && parent.expressions.includes(current));
  return !joined;
}

export const darkVariantRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const judge = (node: TSESTree.Literal | TSESTree.TemplateLiteral | TSESTree.BinaryExpression): void => {
      if (isOutermostText(node) && spellsDarkVariant(joinedText(context, node))) {
        context.report({ node, message: "Use a polarity-aware light-dark() token; dark: cannot follow ThemeScope-derived custom-theme polarity." });
      }
    };
    return { "Literal[value=type(string)]": judge, ["TemplateLiteral"]: judge, "BinaryExpression[operator='+']": judge };
  },
};

interface VariantState {
  open: string[];
  quote: string;
  escaped: boolean;
}
