// A string-union axis is declared once as an `as const` tuple and its union derived with `(typeof X)[number]`
// (Spine-TypeScript-and-Patterns §7.5). Two spellings are refused:
//
// - a type alias whose union holds three or more string literals and nothing else;
// - a union of exactly two string literals (`undefined` and `null` beside them allowed) in any type position, when
//   another production module spells the same two literals inline: the pair is a shared axis with no home, so a third
//   member added at one spelling leaves the other on two. A two-member union spelled in one module only stays: a one-off
//   two-state type such as `"ok" | "error"` is not an axis worth homing.
//
// The key list handed to `Pick` or `Omit`, or the members handed to `Extract` or `Exclude` as their second argument, in
// a type or an interface's `extends` clause, names properties or members of the type beside it, not an axis, and
// passes. Their first argument is judged. So does the expected type of a type assertion (`expectTypeOf<X>().toEqualTypeOf<"a" | "b">()`): it
// pins the axis by spelling it, and a derived spelling would assert the type equals itself.
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import ts from "typescript";
import type { ProductionModule } from "./production-modules.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

const STRING_LITERAL_MEMBER = "TSLiteralType[literal.type='Literal'][literal.value=type(string)]";
const ALIAS_UNION = `TSTypeAliasDeclaration > TSUnionType[types.length>=3]:not(:has(> :not(${STRING_LITERAL_MEMBER})))`;
const ALIAS_MESSAGE =
  "A string-union axis is declared once as an `as const` tuple and the union derived with `(typeof X)[number]`, never re-spelled as an inline alias (Spine-TypeScript-and-Patterns.md §7.5).";
const PAIR_SIZE = 2;
// The generics whose union argument lists keys or members of the type beside it.
const KEY_LIST_GENERICS: ReadonlySet<string> = new Set(["Pick", "Omit", "Extract", "Exclude"]);
const KEY_LIST_POSITION = 1;
// The type matchers whose type argument is the expected type.
const TYPE_ASSERTIONS: ReadonlySet<string> = new Set(["toEqualTypeOf", "toMatchTypeOf", "toExtend", "toMatchObjectType"]);

/** One inline two-member union: the pair's key and where it starts in its file. */
interface PairSpelling {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

const isNullishMember = (member: ts.TypeNode): boolean =>
  member.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isLiteralTypeNode(member) && member.literal.kind === ts.SyntaxKind.NullKeyword);

function pairKey(union: ts.UnionTypeNode): string | undefined {
  const members = union.types.filter((member) => !isNullishMember(member));
  const values = members.flatMap((member) => (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal) ? [member.literal.text] : []));
  return members.length === PAIR_SIZE && values.length === PAIR_SIZE ? JSON.stringify(values.toSorted()) : undefined;
}

// A key-list generic in a type position (`Pick<T, K>`) or an interface heritage clause (`extends Omit<T, K>`).
const isKeyListGeneric = (node: ts.Node): node is ts.TypeReferenceNode | ts.ExpressionWithTypeArguments =>
  (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && KEY_LIST_GENERICS.has(node.typeName.text)) ||
  (ts.isExpressionWithTypeArguments(node) && ts.isIdentifier(node.expression) && KEY_LIST_GENERICS.has(node.expression.text));

const isTypeAssertion = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && TYPE_ASSERTIONS.has(node.expression.name.text);

const unparenthesized = (node: ts.TypeNode): ts.TypeNode => (ts.isParenthesizedTypeNode(node) ? unparenthesized(node.type) : node);

/** Every inline two-member string union in a module, in source order. */
function pairSpellings(source: ts.SourceFile): readonly PairSpelling[] {
  const found: PairSpelling[] = [];
  // The production index parses without parent links, so a key list is marked from its generic on the way down.
  const keyLists = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    // Only the second argument lists keys or members; the first is the type they are taken from, which may be the axis.
    const keyList = isKeyListGeneric(node) ? node.typeArguments?.[KEY_LIST_POSITION] : undefined;
    if (keyList !== undefined) {
      keyLists.add(unparenthesized(keyList));
    }
    if (isTypeAssertion(node)) {
      for (const argument of node.typeArguments ?? []) {
        keyLists.add(unparenthesized(argument));
      }
    }
    const key = ts.isUnionTypeNode(node) && !keyLists.has(node) ? pairKey(node) : undefined;
    if (key !== undefined) {
      found.push({ key, start: node.getStart(source), end: node.getEnd() });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Each inline two-member string union's key, to the production modules that spell it. */
export function inlineUnionPairs(modules: readonly ProductionModule[]): ReadonlyMap<string, ReadonlySet<string>> {
  const pairs = new Map<string, Set<string>>();
  for (const { module, text, source } of modules) {
    // A module with no string-literal union member cannot spell a pair; skip its parse.
    if (text.includes("|")) {
      for (const { key } of pairSpellings(source())) {
        pairs.set(key, (pairs.get(key) ?? new Set()).add(module));
      }
    }
  }
  return pairs;
}

/** Refuses an inline string-union alias of three or more members, and a two-member union another module also spells inline. */
export function inlineUnionAliasRule(pairs: () => ReadonlyMap<string, ReadonlySet<string>>): OrbRule {
  return {
    meta: { type: "problem", schema: [] },
    create(context: OrbRuleContext): RuleVisitor {
      const { cwd } = context;
      const self = posixPath(context.filename).slice(posixPath(cwd).length + 1);
      const aliasUnion = (node: TSESTree.Node): void => context.report({ node, message: ALIAS_MESSAGE });
      return {
        ...Object.fromEntries([[ALIAS_UNION, aliasUnion]]),
        "Program:exit": (): void => {
          const { text } = context.sourceCode;
          const source = ts.createSourceFile(self, text, ts.ScriptTarget.Latest, true);
          for (const { key, start, end } of pairSpellings(source)) {
            const others = [...(pairs().get(key) ?? [])].filter((module) => module !== self).toSorted();
            const [other] = others;
            if (other !== undefined) {
              context.report({
                loc: { start: context.sourceCode.getLocFromIndex(start), end: context.sourceCode.getLocFromIndex(end) },
                message: `The two-member union ${key} is spelled inline here and in ${other}${others.length > 1 ? ` and ${String(others.length - 1)} more` : ""}. Declare it once as an \`as const\` tuple, derive the union with \`(typeof X)[number]\`, and import it (Spine-TypeScript-and-Patterns.md §7.5).`,
              });
            }
          }
        },
      };
    },
  };
}
