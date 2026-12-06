// A planner reads the folded capability and the resolved route entry's features, never who the route is
// (docs/plans/model-facts/design.md). The rule refuses, by the checker's type and never by the operand's name, a branch on
// a route's identity: a comparison, switch or membership test whose operand is a `Wire`, a `ChatApi` or a `Dialect`, and
// a `ProviderId` or `ModelId` compared with a literal or a module constant (a provider-id or model-name branch).
//
// Scope `planner` (`packages/inference/src/plan/`) refuses more, because a planner reads route data alone:
// • a keyed lookup by a wire or an api, and a `Record` or mapped type over either: a per-api table is the shape the
//   two-servers-on-one-api case exists to rule out;
// • a read of the protocol defaults or the wire tables, which are the fold's lowest layer and reach a planner only
//   through the folded features;
// • the model-family sniff `detectModelFamily`.
// Scope `resolver` (`packages/inference/src/resolve/`) picks routes by api, so an api comparison stays legal there, and a
// keyed read or a registry lookup by wire is the wire's own fact.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MESSAGE =
  "Read a route feature or a capability fact instead: a planner or the resolver never branches on the route's wire, api, dialect, provider id or model name (docs/plans/model-facts/design.md).";
const TABLE_MESSAGE =
  "A planner reads the folded route features, never a table keyed by wire or api: the protocol default is the fold's lowest layer (docs/plans/model-facts/design.md).";
const SNIFF_MESSAGE = "A model family is a curated capability fact, never a sniff of the model name (docs/plans/model-facts/design.md).";

/** The identity axes, each at the one file that declares its type. `literal` axes are open strings, branched on only
 *  against a literal or a constant; the others are closed unions, refused against anything. */
const AXES = [
  { file: "/packages/contracts/src/inference/wires.ts", name: "Wire", axis: "wire", literal: false },
  { file: "/packages/contracts/src/inference/apis.ts", name: "ChatApi", axis: "api", literal: false },
  { file: "/packages/contracts/src/inference/provider-schema.ts", name: "Dialect", axis: "dialect", literal: false },
  { file: "/packages/contracts/src/inference/provider-id.ts", name: "ProviderId", axis: "provider", literal: true },
  { file: "/packages/kit/src/ids/index.ts", name: "ModelId", axis: "model", literal: true },
] as const;
type Axis = (typeof AXES)[number]["axis"];

const SCOPES = ["planner", "resolver"] as const;
type Scope = (typeof SCOPES)[number];

/** The axes each scope refuses a comparison on. */
const SCOPE_AXES: { readonly [S in Scope]: ReadonlySet<Axis> } = {
  planner: new Set<Axis>(["wire", "api", "dialect", "provider", "model"]),
  resolver: new Set<Axis>(["wire", "dialect", "provider", "model"]),
};

/** The axes a keyed lookup, a `Record` or a mapped type may not be keyed by in the planner scope. */
const TABLE_AXES: ReadonlySet<Axis> = new Set<Axis>(["wire", "api"]);
/** The fold's lowest layer and the wire tables, which a planner reads only through the folded features. */
const PROTOCOL_TABLES: ReadonlySet<string> = new Set([
  "PROTOCOL_DEFAULT_FEATURES",
  "NON_CHAT_ROUTE_DEFAULTS",
  "WIRE_DEFS",
  "WIRE_ADDS_THINKING_BUDGET",
  "WIRE_REQUIRES_OUTPUT_CAP",
]);
const SNIFFS: ReadonlySet<string> = new Set(["detectModelFamily"]);

const EQUALITY = new Set(["===", "!==", "==", "!="]);
const MEMBERSHIP_READS = new Set(["includes", "indexOf", "lastIndexOf", "has"]);

interface AxisType {
  readonly axis: Axis;
  readonly literal: boolean;
  readonly type: ts.Type;
  readonly alias: ts.Symbol;
}

const typesByProgram = new WeakMap<ts.Program, readonly AxisType[]>();

function isNullish(type: ts.Type): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
  return (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
}

function axisTypes(program: ts.Program, checker: ts.TypeChecker): readonly AxisType[] {
  const held = typesByProgram.get(program);
  if (held !== undefined) {
    return held;
  }
  const sources = program.getSourceFiles();
  const found = AXES.flatMap(({ file, name, axis, literal }) => {
    const home = sources.find(({ fileName }) => fileName.replaceAll("\\", "/").endsWith(file));
    const module = home === undefined ? undefined : checker.getSymbolAtLocation(home);
    const alias = module === undefined ? undefined : checker.getExportsOfModule(module).find((symbol) => symbol.name === name);
    return alias === undefined ? [] : [{ axis, literal, alias, type: checker.getDeclaredTypeOfSymbol(alias) }];
  });
  typesByProgram.set(program, found);
  return found;
}

function scopeOf(options: readonly unknown[]): Scope {
  const [option] = options;
  const scope: unknown = typeof option === "object" && option !== null ? Reflect.get(option, "scope") : undefined;
  return SCOPES.find((member) => member === scope) ?? "planner";
}

/** Refuses a branch on a route's identity in a planner or the resolver. */
export const routeIdentityRule: OrbRule = {
  meta: { type: "problem", schema: [{ type: "object", properties: { scope: { enum: [...SCOPES] } }, additionalProperties: false }] },
  create(context: OrbRuleContext): RuleVisitor {
    const scope = scopeOf(context.options);
    const refused = SCOPE_AXES[scope];
    const planner = scope === "planner";
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const types = axisTypes(program, checker);
    const target = (symbol: ts.Symbol): ts.Symbol =>
      // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
      (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);
    // Whether a type node names the axis type anywhere (`Exclude<Wire, "agent-sdk">`).
    const names = (node: ts.Node, axis: ts.Symbol): boolean => {
      if (ts.isTypeReferenceNode(node)) {
        const symbol = checker.getSymbolAtLocation(node.typeName);
        if (symbol !== undefined && target(symbol) === axis) {
          return true;
        }
      }
      return ts.forEachChild(node, (child) => names(child, axis)) === true;
    };
    // Whether a type alias's declaration is written from the axis type.
    const declaredFrom = (named: ts.Symbol, axis: ts.Symbol): boolean =>
      (named.declarations ?? []).some((declaration) => ts.isTypeAliasDeclaration(declaration) && names(declaration.type, axis));
    // The axis a type belongs to, its nullish members and a type parameter's constraint set aside. `annotated` is the type
    // alias a declaration names, which an interned union does not remember.
    const axisOfType = (type: ts.Type, annotated?: ts.Symbol): AxisType | undefined => {
      const resolved = type.isTypeParameter() ? (checker.getBaseConstraintOfType(type) ?? type) : type;
      const members = (resolved.isUnion() ? resolved.types : [resolved]).filter((member) => !isNullish(member));
      return types.find(({ type: home, alias }) => {
        if (resolved === home || resolved.aliasSymbol === alias || annotated === alias) {
          return true;
        }
        const homeMembers = home.isUnion() ? home.types : [home];
        // A narrowed or re-derived subset of a closed union (`"openai-compat" | "google-generative-ai"`) is still that
        // axis; an open branded string matches only itself. A named type of its own is another vocabulary whose members
        // happen to be spelled alike (a route's image spelling shares `"openai"` with the dialect) unless its
        // declaration is written from the axis.
        const named = annotated ?? resolved.aliasSymbol;
        if (named !== undefined && !declaredFrom(named, alias)) {
          return false;
        }
        return home.isUnion() && members.length > 0 && members.every((member) => homeMembers.includes(member));
      });
    };
    const annotationOf = (declaration: ts.Declaration | undefined): ts.TypeReferenceNode | undefined => {
      const typed =
        declaration !== undefined &&
        (ts.isVariableDeclaration(declaration) || ts.isParameter(declaration) || ts.isPropertySignature(declaration) || ts.isPropertyDeclaration(declaration))
          ? declaration.type
          : undefined;
      return typed !== undefined && ts.isTypeReferenceNode(typed) ? typed : undefined;
    };
    // A name is judged by the type it is declared with, not the type control flow narrowed it to, so a narrowed route
    // feature keeps its own vocabulary and a narrowed wire stays a wire.
    const declaredAxis = (node: TSESTree.Node): AxisType | undefined => {
      const tsNode = toTs.get(node);
      const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(tsNode) ? tsNode.name : tsNode);
      if (symbol === undefined) {
        return axisOfType(checker.getTypeAtLocation(tsNode));
      }
      const annotation = annotationOf(symbol.valueDeclaration);
      // An annotation that spells the axis in its own arguments (`Exclude<Wire, "agent-sdk">`) is judged by its type alone.
      const ownSpelling = annotation !== undefined && types.some(({ alias }) => names(annotation, alias));
      const annotated = annotation === undefined || ownSpelling ? undefined : checker.getSymbolAtLocation(annotation.typeName);
      return axisOfType(checker.getTypeOfSymbol(symbol), annotated === undefined ? undefined : target(annotated));
    };
    // A literal expression is never an axis by itself: `"openrouter"` spells a catalog reader as well as a dialect, so
    // only the operand it is compared with decides.
    const axisOf = (node: TSESTree.Node): AxisType | undefined =>
      node.type === AST_NODE_TYPES.Literal || node.type === AST_NODE_TYPES.TemplateLiteral ? undefined : declaredAxis(node);
    const refusedAxis = (node: TSESTree.Node): AxisType | undefined => {
      const found = axisOf(node);
      return found !== undefined && refused.has(found.axis) ? found : undefined;
    };
    // A literal or a module constant: what a provider-id or model-name branch compares an open id with.
    const isConstant = (node: TSESTree.Node): boolean => {
      if (node.type === AST_NODE_TYPES.Literal || node.type === AST_NODE_TYPES.TemplateLiteral) {
        return true;
      }
      const tsNode = toTs.get(node);
      const name = ts.isPropertyAccessExpression(tsNode) ? tsNode.name : tsNode;
      const symbol = checker.getSymbolAtLocation(name);
      const declaration = symbol?.valueDeclaration;
      return (
        declaration !== undefined &&
        ts.isVariableDeclaration(declaration) &&
        // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript NodeFlags is a compiler-owned bitfield.
        (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
        ts.isSourceFile(declaration.parent.parent.parent)
      );
    };
    const branches = (left: TSESTree.Node, right: TSESTree.Node): boolean => {
      const leftAxis = refusedAxis(left);
      const rightAxis = refusedAxis(right);
      if (leftAxis !== undefined && (!leftAxis.literal || isConstant(right))) {
        return true;
      }
      return rightAxis !== undefined && (!rightAxis.literal || isConstant(left));
    };
    const nullish = (node: TSESTree.Node): boolean => isNullish(checker.getTypeAtLocation(toTs.get(node)));
    const report = (node: TSESTree.Node, message = MESSAGE): void => context.report({ node, message });
    const tableKeyed = (node: TSESTree.TypeNode): boolean => {
      const tsNode = toTs.get(node);
      const found = ts.isTypeNode(tsNode) ? axisOfType(checker.getTypeFromTypeNode(tsNode)) : undefined;
      return found !== undefined && TABLE_AXES.has(found.axis);
    };
    const visitor: RuleVisitor = {
      BinaryExpression: (node: TSESTree.BinaryExpression): void => {
        if (EQUALITY.has(node.operator) && !nullish(node.left) && !nullish(node.right) && branches(node.left, node.right)) {
          report(node);
        }
      },
      SwitchStatement: (node: TSESTree.SwitchStatement): void => {
        const found = refusedAxis(node.discriminant);
        if (found !== undefined && (!found.literal || node.cases.some(({ test }) => test !== null && isConstant(test)))) {
          report(node.discriminant);
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        const [probe] = node.arguments;
        const name = staticMemberName(node.callee);
        if (planner && probe !== undefined && probe.type !== AST_NODE_TYPES.SpreadElement && typeof name === "string" && MEMBERSHIP_READS.has(name)) {
          const found = refusedAxis(probe);
          if (found !== undefined && !found.literal) {
            report(node);
          }
        }
        if (planner && node.callee.type === AST_NODE_TYPES.Identifier && SNIFFS.has(node.callee.name)) {
          report(node, SNIFF_MESSAGE);
        }
      },
    };
    if (!planner) {
      return visitor;
    }
    return {
      ...visitor,
      MemberExpression: (node: TSESTree.MemberExpression): void => {
        const found = node.computed ? axisOf(node.property) : undefined;
        if (found !== undefined && TABLE_AXES.has(found.axis)) {
          report(node, TABLE_MESSAGE);
        }
      },
      Identifier: (node: TSESTree.Identifier): void => {
        if (PROTOCOL_TABLES.has(node.name) && node.parent.type !== AST_NODE_TYPES.MemberExpression) {
          report(node, TABLE_MESSAGE);
        }
      },
      TSMappedType: (node: TSESTree.TSMappedType): void => {
        if (tableKeyed(node.constraint)) {
          report(node, TABLE_MESSAGE);
        }
      },
      TSTypeReference: (node: TSESTree.TSTypeReference): void => {
        const [key] = node.typeArguments?.params ?? [];
        if (node.typeName.type === AST_NODE_TYPES.Identifier && node.typeName.name === "Record" && key !== undefined && tableKeyed(key)) {
          report(node, TABLE_MESSAGE);
        }
      },
    };
  },
};
