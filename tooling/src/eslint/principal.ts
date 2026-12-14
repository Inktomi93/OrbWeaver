import type { RuleVisitor } from "@eslint/core";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { inFunctionSite, isFunctionNode } from "./function-site.ts";
import { isValueWrapper } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath, restrictionRule } from "./syntax.ts";
import { forgesThroughTypeParameter, holdsNominal } from "./type-parameter-forge.ts";

const PRINCIPAL_MINT_HOME = "packages/server/src/entry/auth/principal-mint.ts";

const AUTH_SEAM = "packages/server/src/entry/auth/seam.ts";

const HOST_BRIDGE = "packages/server/src/entry/compose/chat.ts";

const PRINCIPAL_MINT_NAME = "mintPrincipal";

const PRINCIPAL_CONSTRUCTOR = { path: PRINCIPAL_MINT_HOME, name: PRINCIPAL_MINT_NAME };

const ROW_MAPPER = { path: AUTH_SEAM, name: "principalFromRow" };

const HOST_FLOOR = { path: HOST_BRIDGE, name: "hostPrincipal" };

const PRINCIPAL_RETURN_SITES = [PRINCIPAL_CONSTRUCTOR, ROW_MAPPER, HOST_FLOOR];

const PRINCIPAL_MINT_CALLERS = [PRINCIPAL_CONSTRUCTOR, ROW_MAPPER, HOST_FLOOR];

const REQUEST_PRINCIPAL_MINT_NAME = "mintRequestPrincipal";

const REQUEST_PRINCIPAL_CONSTRUCTOR = { path: "packages/server/src/entry/auth/request-principal-mint.ts", name: REQUEST_PRINCIPAL_MINT_NAME };

// SECURITY: `ownFunderOf` trusts a RequestPrincipal's enabled read, so only the seam's request paths, each of which
// refuses a disabled account first, may mint one. The row mapper and the host floor stay on the plain mint.
const REQUEST_PRINCIPAL_MINT_CALLERS = [
  REQUEST_PRINCIPAL_CONSTRUCTOR,
  { path: AUTH_SEAM, name: "resolveCookiePrincipal" },
  { path: AUTH_SEAM, name: "resolveHeaderOrFallbackPrincipal" },
  { path: AUTH_SEAM, name: "admitFallbackPrincipal" },
];

const PRINCIPAL_MINTS = [
  { name: PRINCIPAL_MINT_NAME, callers: PRINCIPAL_MINT_CALLERS },
  { name: REQUEST_PRINCIPAL_MINT_NAME, callers: REQUEST_PRINCIPAL_MINT_CALLERS },
];

const typeReferenceNamed = (name: string): string => `TSTypeReference:matches([typeName.name='${name}'], [typeName.right.name='${name}'])`;

const PRINCIPAL_TYPE_REFERENCE = typeReferenceNamed("Principal");

// Each asserted type and the one constructor that may assert it: a cast to the request witness forges the enabled
// read `ownFunderOf` trusts, so even the plain mint may not spell it.
const PRINCIPAL_ASSERTIONS = [
  { reference: PRINCIPAL_TYPE_REFERENCE, mint: PRINCIPAL_CONSTRUCTOR },
  { reference: typeReferenceNamed("RequestPrincipal"), mint: REQUEST_PRINCIPAL_CONSTRUCTOR },
];

const PRINCIPAL_CASTS = new Set(["TSAsExpression", "TSTypeAssertion"]);

const PRINCIPAL_LITERAL_MESSAGE =
  "D1/D40: an object literal in a Principal position is a hand-built identity; tsc accepts it only when the literal is any-typed or asserted past the brand. Receive the caller's Principal or resolve one through the entry mint.";

const isPrincipalType = (type: TSESTree.Node | undefined): boolean =>
  type?.type === AST_NODE_TYPES.TSTypeReference &&
  ((type.typeName.type === AST_NODE_TYPES.Identifier && type.typeName.name === "Principal") ||
    (type.typeName.type === AST_NODE_TYPES.TSQualifiedName && type.typeName.right.name === "Principal"));

function principalLiterals(expression: TSESTree.Node | null | undefined): TSESTree.ObjectExpression[] {
  if (expression === null || expression === undefined) {
    return [];
  }
  if (expression.type === AST_NODE_TYPES.ObjectExpression) {
    return [expression];
  }
  if (expression.type === AST_NODE_TYPES.SequenceExpression) {
    return [...principalLiterals(expression.expressions[0]), ...principalLiterals(expression.expressions.at(-1))];
  }
  switch (expression.type) {
    case AST_NODE_TYPES.TSAsExpression:
    case AST_NODE_TYPES.TSSatisfiesExpression:
    case AST_NODE_TYPES.TSTypeAssertion:
    case AST_NODE_TYPES.TSNonNullExpression:
    case AST_NODE_TYPES.TSInstantiationExpression:
    case AST_NODE_TYPES.ChainExpression:
      return principalLiterals(expression.expression);
    case AST_NODE_TYPES.AwaitExpression:
      return principalLiterals(expression.argument);
    case AST_NODE_TYPES.AssignmentExpression:
      return principalLiterals(expression.right);
    case AST_NODE_TYPES.ConditionalExpression:
      return [expression.test, expression.consequent, expression.alternate].flatMap(principalLiterals);
    case AST_NODE_TYPES.LogicalExpression:
      return [expression.left, expression.right].flatMap(principalLiterals);
    case AST_NODE_TYPES.BinaryExpression:
      return principalLiterals(expression.left);
    case AST_NODE_TYPES.MemberExpression:
      return principalLiterals(expression.object);
    case AST_NODE_TYPES.CallExpression:
      return principalLiterals(expression.callee);
    case AST_NODE_TYPES.TaggedTemplateExpression:
      return principalLiterals(expression.tag);
    default:
      return [];
  }
}

const principalAssertionRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const visitors: Record<string, (node: TSESTree.Node) => void> = {};
    for (const { reference, mint } of PRINCIPAL_ASSERTIONS) {
      // Any Principal inside the asserted type counts: `as Principal[]`, `as Principal | null` and `satisfies` launder alike.
      visitors[`:matches(TSAsExpression, TSTypeAssertion, TSSatisfiesExpression) > .typeAnnotation:matches(${reference}, :has(${reference}))`] = (node) => {
        if (!inFunctionSite(context, node, [mint])) {
          context.report({
            node,
            message: "D1/D40: an asserted Principal skips the entry mint. Receive the caller's Principal or resolve one with createHostPrincipalResolver.",
          });
        }
      };
    }
    return visitors;
  },
};

const principalReturnSiteRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      ":matches(FunctionDeclaration, FunctionExpression, ArrowFunctionExpression, TSDeclareFunction)"(
        fn: TSESTree.FunctionDeclaration | TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression | TSESTree.TSDeclareFunction,
      ): void {
        const type = fn.returnType?.typeAnnotation;
        if (isPrincipalType(type) && !(isFunctionNode(fn) && inFunctionSite(context, fn, PRINCIPAL_RETURN_SITES))) {
          context.report({
            node: type as TSESTree.TSTypeReference,
            message:
              "D1/D40: a function returning a bare Principal is a mint site. Receive the caller's Principal or resolve one with createHostPrincipalResolver.",
          });
        }
      },
    };
  },
};

const principalMintSiteRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const visitors: Record<string, (node: TSESTree.Node) => void> = {};
    for (const { name, callers } of PRINCIPAL_MINTS) {
      const report = (node: TSESTree.Node) => {
        if (!inFunctionSite(context, node, callers)) {
          context.report({
            node,
            message: `D1/D40: only the registered entry mint sites (PRINCIPAL_MINTS in @orb/tooling/eslint) name ${name}. Receive the caller's Principal or resolve one with createHostPrincipalResolver.`,
          });
        }
      };
      visitors[`Identifier[name='${name}']`] = (node) => {
        // A plain import is the edge policy `mint-importers-principal` judges; an alias hides later calls.
        const { parent } = node;
        const plainImport =
          parent?.type === AST_NODE_TYPES.ImportSpecifier &&
          parent.imported.type === AST_NODE_TYPES.Identifier &&
          parent.imported.name === name &&
          parent.local.name === name;
        if (!plainImport) {
          report(node);
        }
      };
      // A computed member or a string import name spells the constructor without an identifier.
      visitors[
        `:matches(MemberExpression[computed=true] > Literal.property, ImportSpecifier > Literal.imported, ExportSpecifier > Literal.local)[value='${name}']`
      ] = report;
      visitors[`MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0][quasis.0.value.cooked='${name}']`] = report;
    }
    return visitors;
  },
};

const principalLiteralRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const judge = (type: TSESTree.Node | undefined, value: TSESTree.Node | null | undefined) => {
      if (isPrincipalType(type)) {
        for (const node of principalLiterals(value)) {
          context.report({ node, message: PRINCIPAL_LITERAL_MESSAGE });
        }
      }
    };
    const enclosingReturnType = (node: TSESTree.Node) => context.sourceCode.getAncestors(node).findLast(isFunctionNode)?.returnType?.typeAnnotation;
    return {
      "VariableDeclarator[init]"(node: TSESTree.VariableDeclarator): void {
        judge(node.id.typeAnnotation?.typeAnnotation, node.init);
      },
      "AssignmentPattern[right]"(node: TSESTree.AssignmentPattern): void {
        judge(node.left.typeAnnotation?.typeAnnotation, node.right);
      },
      // An `accessor` field is its own node type; abstract fields cannot carry an initializer (TS1267).
      ":matches(PropertyDefinition, AccessorProperty, TSAbstractPropertyDefinition, TSAbstractAccessorProperty)"(
        node: TSESTree.PropertyDefinition | TSESTree.AccessorProperty | TSESTree.TSAbstractPropertyDefinition | TSESTree.TSAbstractAccessorProperty,
      ): void {
        judge(node.typeAnnotation?.typeAnnotation, node.value);
      },
      "ReturnStatement[argument]"(node: TSESTree.ReturnStatement): void {
        judge(enclosingReturnType(node), node.argument);
      },
      "ArrowFunctionExpression[expression=true]"(node: TSESTree.ArrowFunctionExpression): void {
        judge(node.returnType?.typeAnnotation, node.body);
      },
      "CallExpression:matches([callee.property.name='assign'], [callee.property.value='assign'])[callee.object.name='Object']"(
        node: TSESTree.CallExpression,
      ): void {
        context.report({
          node,
          message:
            "D1/D40: Object.assign returns an intersection, so it can graft a new userId or role onto a minted Principal past the brand. Use an object spread, which the brand type-checks.",
        });
      },
    };
  },
};

const principalBrandLaunderRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    return {
      ":matches(TSAsExpression, TSTypeAssertion) > TSNeverKeyword.typeAnnotation"(node: TSESTree.TSNeverKeyword): void {
        context.report({
          node,
          message:
            "D1/D40: `never` is assignable to every type, so this assertion would let a hand-built value pass for a Principal past the entry mint. Narrow the value to its real type instead.",
        });
      },
      ":matches(TSAsExpression, TSSatisfiesExpression, TSTypeAssertion, TSNonNullExpression) > ObjectExpression.expression"(
        node: TSESTree.ObjectExpression,
      ): void {
        let casts = 0;
        for (let child: TSESTree.Node = node; isValueWrapper(child.parent) && child.parent.expression === child; child = child.parent) {
          casts += PRINCIPAL_CASTS.has(child.parent.type) ? 1 : 0;
        }
        if (casts >= 2) {
          context.report({
            node,
            message:
              "D1/D40: an object literal asserted through a second assertion can pass for any type, the Principal brand included. Build the value with its real type, or receive the caller's Principal.",
          });
        }
      },
    };
  },
};

const PRINCIPAL_NAME = "Principal";

const PRINCIPAL_ALIAS_MESSAGE =
  "D1/D40: every Principal rule keys on the name `Principal`, so a renamed spelling would walk past all of them. Name the type `Principal` where it is used.";

const isPrincipalName = (node: TSESTree.Node | undefined): boolean =>
  (node?.type === AST_NODE_TYPES.Identifier && node.name === PRINCIPAL_NAME) || (node?.type === AST_NODE_TYPES.Literal && node.value === PRINCIPAL_NAME);

const isPrincipalExpression = (node: TSESTree.Node | undefined): boolean =>
  isPrincipalName(node) || (node?.type === AST_NODE_TYPES.MemberExpression && isPrincipalName(node.property));

function namesPrincipal(type: TSESTree.Node | undefined): boolean {
  switch (type?.type) {
    case AST_NODE_TYPES.TSTypeReference:
      return isPrincipalType(type) || (type.typeArguments?.params ?? []).some(namesPrincipal);
    case AST_NODE_TYPES.TSUnionType:
    case AST_NODE_TYPES.TSIntersectionType:
      return type.types.some(namesPrincipal);
    case AST_NODE_TYPES.TSTupleType:
      return type.elementTypes.some(namesPrincipal);
    case AST_NODE_TYPES.TSArrayType:
    case AST_NODE_TYPES.TSNamedTupleMember:
    case AST_NODE_TYPES.TSOptionalType:
    case AST_NODE_TYPES.TSRestType:
      return namesPrincipal(type.type === AST_NODE_TYPES.TSOptionalType || type.type === AST_NODE_TYPES.TSRestType ? type.typeAnnotation : type.elementType);
    case AST_NODE_TYPES.TSTypeOperator:
      return namesPrincipal(type.typeAnnotation);
    case AST_NODE_TYPES.TSIndexedAccessType:
      return namesPrincipal(type.objectType);
    default:
      return false;
  }
}

function principalTypedBinding(context: OrbRuleContext, identifier: TSESTree.Identifier): boolean {
  for (let scope: TSESLint.Scope.Scope | null = context.sourceCode.getScope(identifier); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) {
      return variable.defs.some((def) => namesPrincipal(def.name.type === AST_NODE_TYPES.Literal ? undefined : def.name.typeAnnotation?.typeAnnotation));
    }
  }
  return false;
}

const principalAliasRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const report = (node: TSESTree.Node) => context.report({ node, message: PRINCIPAL_ALIAS_MESSAGE });
    return {
      "ImportSpecifier[imported]"(node: TSESTree.ImportSpecifier): void {
        if (isPrincipalName(node.imported) && node.local.name !== PRINCIPAL_NAME) {
          report(node);
        }
      },
      "ExportSpecifier[local]"(node: TSESTree.ExportSpecifier): void {
        if (isPrincipalName(node.local) && !isPrincipalName(node.exported)) {
          report(node);
        }
      },
      "TSTypeAliasDeclaration[typeAnnotation]"(node: TSESTree.TSTypeAliasDeclaration): void {
        if (namesPrincipal(node.typeAnnotation)) {
          report(node.id);
        }
      },
      ":matches(TSInterfaceHeritage, TSClassImplements)"(node: TSESTree.TSInterfaceHeritage | TSESTree.TSClassImplements): void {
        if (isPrincipalExpression(node.expression)) {
          report(node);
        }
      },
      "TSTypeParameter[constraint]"(node: TSESTree.TSTypeParameter): void {
        if (namesPrincipal(node.constraint)) {
          report(node);
        }
      },
      // `typeof caller` in any type position, an assertion included, is a Principal spelled through its binding.
      "TSTypeQuery > Identifier.exprName"(node: TSESTree.Identifier): void {
        if (principalTypedBinding(context, node)) {
          report(node.parent);
        }
      },
    };
  },
};

const PRINCIPAL_HOME = "/packages/contracts/src/identity/index.ts";

// Principal's private member, which RequestPrincipal inherits: the one mark every spelling of either type carries.
const PRINCIPAL_BRAND = { owner: "PrincipalMint", member: "principalMint" } as const;

const carriesPrincipalBrand = (type: ts.Type): boolean =>
  !type.isUnion() &&
  (type.getProperty(PRINCIPAL_BRAND.member)?.declarations ?? []).some(
    (declaration) => ts.isClassDeclaration(declaration.parent) && declaration.parent.name?.text === PRINCIPAL_BRAND.owner,
  );

// The bare `Principal` interface, the one return `orb/principal-return-site` keys on, reached by any spelling.
const isBarePrincipal = (type: ts.Type): boolean => {
  const symbol = type.getSymbol();
  return (
    symbol?.getName() === PRINCIPAL_NAME &&
    (symbol.declarations ?? []).some((declaration) => posixPath(declaration.getSourceFile().fileName).endsWith(PRINCIPAL_HOME))
  );
};

const TYPE_RENAME_MESSAGE =
  "D1/D40: this type reaches a Principal without the name `Principal`, so the Principal rules that key on that name do not see it. Name the type `Principal` where it is used.";

const TYPE_RETURN_MESSAGE =
  "D1/D40: a function returning a bare Principal is a mint site, whether its return is inferred or spelled through another type. Receive the caller's Principal or resolve one with createHostPrincipalResolver.";

const TYPE_FORGE_MESSAGE =
  "D1/D40: a generic call that makes a Principal from a type parameter no argument carries casts the Principal into being inside its callee. Receive the caller's Principal or resolve one with createHostPrincipalResolver.";

// The Principal rules above judge spellings without a program. This one asks the checker for the paths no spelling
// shows: a type alias or bound that reaches a Principal without its name (`Ctx["principal"]`, `ReturnType<typeof f>`,
// `Parameters<typeof can>[0]`), a function whose inferred or indirectly spelled return is a bare Principal, and a
// generic call that makes one through a type parameter (`forgesThroughTypeParameter` in `type-parameter-forge.ts`). A
// cast through such a spelling is refused by type by `@typescript-eslint/no-unsafe-class-instance-assignment`, which
// reads the brand's private class.
const principalTypeSpellingRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const reachesUnnamed = (type: TSESTree.TypeNode): boolean =>
      !namesPrincipal(type) && holdsNominal(checker, checker.getTypeAtLocation(toTs.get(type)), carriesPrincipalBrand);
    return {
      "TSTypeAliasDeclaration[typeAnnotation]"(node: TSESTree.TSTypeAliasDeclaration): void {
        if (reachesUnnamed(node.typeAnnotation)) {
          context.report({ node: node.id, message: TYPE_RENAME_MESSAGE });
        }
      },
      "TSTypeParameter[constraint]"(node: TSESTree.TSTypeParameter & { constraint: TSESTree.TypeNode }): void {
        if (reachesUnnamed(node.constraint)) {
          context.report({ node, message: TYPE_RENAME_MESSAGE });
        }
      },
      ":matches(FunctionDeclaration, FunctionExpression, ArrowFunctionExpression, TSDeclareFunction)"(
        fn: TSESTree.FunctionDeclaration | TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression | TSESTree.TSDeclareFunction,
      ): void {
        // A return spelled `Principal` is `orb/principal-return-site`'s to judge.
        if (isPrincipalType(fn.returnType?.typeAnnotation) || (isFunctionNode(fn) && inFunctionSite(context, fn, PRINCIPAL_RETURN_SITES))) {
          return;
        }
        const signature = checker.getSignatureFromDeclaration(toTs.get(fn));
        if (signature !== undefined && isBarePrincipal(checker.getReturnTypeOfSignature(signature))) {
          context.report({ node: fn.returnType ?? fn, message: TYPE_RETURN_MESSAGE });
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        if (forgesThroughTypeParameter(checker, toTs.get(node), carriesPrincipalBrand)) {
          context.report({ node, message: TYPE_FORGE_MESSAGE });
        }
      },
    };
  },
};

export const PRINCIPAL_RULES = [
  { id: "principal-alias", rule: principalAliasRule, scope: "all" },
  { id: "principal-type-spelling", rule: principalTypeSpellingRule, scope: "all" },
  { id: "principal-assertion", rule: principalAssertionRule, scope: "all" },
  { id: "principal-return-site", rule: principalReturnSiteRule, scope: "all" },
  { id: "principal-mint-site", rule: principalMintSiteRule, scope: "all" },
  { id: "principal-literal", rule: principalLiteralRule, scope: "all" },
  { id: "principal-brand-launder", rule: principalBrandLaunderRule, scope: "all" },
  {
    id: "principal-synthetic-role",
    scope: "outside-entry",
    rule: restrictionRule({
      selectors: [
        {
          selector:
            "ObjectExpression:has(> Property:matches([key.name='externalId'], [key.value='externalId'])):has(> Property:matches([key.name='via'], [key.value='via'])) > Property:matches([key.name='role'], [key.value='role'])[value.value='user']",
          message: 'D1: a Principal-shaped literal with a hardcoded role: "user" belongs only in the entry layer; receive the Principal from the caller.',
        },
      ],
    }),
  },
] as const satisfies readonly { readonly id: string; readonly rule: OrbRule; readonly scope: "all" | "outside-entry" }[];
