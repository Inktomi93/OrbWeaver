// `orb/no-hand-spelled-cluster`: a class run that a shared `@orb/ui` lib constant owns is written as that constant, so
// a later change to the cluster reaches every site. The clusters are the exported constants under `packages/ui/src/lib/`
// whose value is two or more class tokens, a template built from other lib constants included. A single utility is
// not a cluster: Tailwind spells it once already. A run is read by `classRuns` (class-runs.ts), the reader the
// `class-cluster-to-constant` codemod moves sites with.
//
// Only class text is read: a string or template that is not a key, a comparison operand, a module specifier, a type,
// a switch case or a JSX attribute other than `className` or `*ClassName`. A constant's own declaration is not a run of
// itself; a larger constant that spells a smaller one by hand is refused like any other site.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import type { ClassCluster, ClassRun } from "../floor/shared-facts/class-runs.ts";
import { classRuns, largestFirst } from "../floor/shared-facts/class-runs.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

/** The directory whose exported constants are the shared clusters, from the repository root. */
export const CLUSTER_HOME = "packages/ui/src/lib/";

/** A shared cluster and the lib file that declares it. */
export interface LibCluster extends ClassCluster {
  /** The declaring file, from the repository root. */
  readonly file: string;
}

const MIN_CLUSTER_TOKENS = 2;

// One template part: literal text, or the name of a lib constant it substitutes.
type Part = { readonly text: string } | { readonly name: string };

function unwrapped(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) ? unwrapped(node.expression) : node;
}

// The parts a constant's initializer is built from, or undefined when a part is not a literal or a plain name.
function partsOf(initializer: ts.Expression): readonly Part[] | undefined {
  const value = unwrapped(initializer);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
    return [{ text: value.text }];
  }
  if (!ts.isTemplateExpression(value)) {
    return undefined;
  }
  const parts: Part[] = [{ text: value.head.text }];
  for (const span of value.templateSpans) {
    if (!ts.isIdentifier(span.expression)) {
      return undefined;
    }
    parts.push({ name: span.expression.text }, { text: span.literal.text });
  }
  return parts;
}

const isExported = (statement: ts.VariableStatement): boolean =>
  ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;

interface Declared {
  readonly file: string;
  readonly parts: readonly Part[];
}

// Each exported constant of the lib files with the parts its value is built from.
function declaredConstants(root: string): ReadonlyMap<string, Declared> {
  const declared = new Map<string, Declared>();
  for (const name of readdirSync(join(root, CLUSTER_HOME))
    .filter((entry) => entry.endsWith(".ts"))
    .sort()) {
    const file = `${CLUSTER_HOME}${name}`;
    const source = ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, false);
    const declarations = source.statements
      .filter(ts.isVariableStatement)
      .filter(isExported)
      .flatMap((statement) => statement.declarationList.declarations);
    for (const { name: binding, initializer } of declarations) {
      const parts = initializer === undefined ? undefined : partsOf(initializer);
      if (parts !== undefined && ts.isIdentifier(binding)) {
        declared.set(binding.text, { file, parts });
      }
    }
  }
  return declared;
}

/** Every exported lib constant whose value resolves to two or more class tokens. */
export function libClusters(root: string): readonly LibCluster[] {
  const declared = declaredConstants(root);
  const resolved = new Map<string, string | undefined>();
  const resolve = (name: string, seen: ReadonlySet<string>): string | undefined => {
    if (resolved.has(name)) {
      return resolved.get(name);
    }
    const entry = declared.get(name);
    const texts =
      entry === undefined || seen.has(name)
        ? undefined
        : entry.parts.map((part) => ("text" in part ? part.text : resolve(part.name, new Set([...seen, name]))));
    const text = texts === undefined || texts.some((part) => part === undefined) ? undefined : texts.join("");
    resolved.set(name, text);
    return text;
  };
  return [...declared].flatMap(([name, { file }]) => {
    const tokens = (resolve(name, new Set()) ?? "").split(/\s+/u).filter(Boolean);
    return tokens.length >= MIN_CLUSTER_TOKENS && new Set(tokens).size === tokens.length ? [{ name, classes: new Set(tokens), file }] : [];
  });
}

const COMPARISONS: ReadonlySet<string> = new Set(["==", "===", "!=", "!=="]);
const NOT_CLASS_PARENTS: ReadonlySet<string> = new Set([
  AST_NODE_TYPES.ImportDeclaration,
  AST_NODE_TYPES.ExportNamedDeclaration,
  AST_NODE_TYPES.ExportAllDeclaration,
  AST_NODE_TYPES.ImportExpression,
  AST_NODE_TYPES.TSLiteralType,
  AST_NODE_TYPES.TSEnumMember,
  AST_NODE_TYPES.TSExternalModuleReference,
  AST_NODE_TYPES.TSImportType,
]);

// Whether the string or template is class text: not a key, a comparison operand, a specifier, a type, a case or a
// non-class attribute.
function isClassText(node: TSESTree.Literal | TSESTree.TemplateLiteral): boolean {
  const { parent } = node;
  if (NOT_CLASS_PARENTS.has(parent.type)) {
    return false;
  }
  switch (parent.type) {
    case AST_NODE_TYPES.Property:
      return parent.key !== node || parent.computed;
    case AST_NODE_TYPES.BinaryExpression:
      return !COMPARISONS.has(parent.operator);
    case AST_NODE_TYPES.SwitchCase:
      return parent.test !== node;
    case AST_NODE_TYPES.JSXAttribute: {
      const name = parent.name.type === AST_NODE_TYPES.JSXIdentifier ? parent.name.name : "";
      return name === "className" || name.endsWith("ClassName");
    }
    case AST_NODE_TYPES.ExpressionStatement:
      return parent.directive === undefined;
    default:
      return true;
  }
}

// The cluster a literal declares when it is a cluster constant's own initializer in its home file.
function declaredCluster(node: TSESTree.Node, file: string, byName: ReadonlyMap<string, LibCluster>): string | undefined {
  let value: TSESTree.Node = node;
  while (value.parent?.type === AST_NODE_TYPES.TSAsExpression || value.parent?.type === AST_NODE_TYPES.TSSatisfiesExpression) {
    value = value.parent;
  }
  const declarator = value.parent;
  if (declarator?.type !== AST_NODE_TYPES.VariableDeclarator || declarator.init !== value || declarator.id.type !== AST_NODE_TYPES.Identifier) {
    return undefined;
  }
  const cluster = byName.get(declarator.id.name);
  return cluster !== undefined && file.endsWith(`/${cluster.file}`) ? cluster.name : undefined;
}

/** Refuses a class run spelled by hand where a shared lib constant owns it. */
export function noHandSpelledClusterRule(clusters: () => readonly LibCluster[]): OrbRule {
  return {
    meta: { type: "problem", schema: [] },
    create(context: OrbRuleContext): RuleVisitor {
      const ordered = largestFirst(clusters());
      const byName = new Map(ordered.map((cluster) => [cluster.name, cluster]));
      const file = posixPath(context.filename);
      const report = (node: TSESTree.Node, runs: readonly ClassRun<LibCluster>[]): void => {
        for (const { cluster } of runs) {
          context.report({
            node,
            message: `The classes "${[...cluster.classes].join(" ")}" are ${cluster.name} (${cluster.file}): use the constant, so a change to the cluster reaches this site.`,
          });
        }
      };
      return {
        Literal: (node: TSESTree.Literal): void => {
          if (typeof node.value === "string" && isClassText(node)) {
            report(node, classRuns(node.value, ordered, declaredCluster(node, file, byName)));
          }
        },
        TemplateLiteral: (node: TSESTree.TemplateLiteral): void => {
          if (node.parent.type === AST_NODE_TYPES.TaggedTemplateExpression || !isClassText(node)) {
            return;
          }
          const claimed = node.expressions.length === 0 ? declaredCluster(node, file, byName) : undefined;
          for (const quasi of node.quasis) {
            report(quasi, classRuns(quasi.value.cooked ?? "", ordered, claimed));
          }
        },
      };
    },
  };
}
