// Code reads a route's facts, never who the route is (.claude/rules/inference.md, docs/law/inference-model-facts-detail.md). The
// rule refuses, by the checker's type and never by the operand's name, a branch on a route's identity: a comparison or
// membership test whose operand is one of the closed axes in {@link AXES} (a wire, an api, a dialect, a server's native
// chat, model-info, catalog-reader or diagnostics protocol, an image-plan wire), and a `ProviderId` or `ModelId` compared
// with a literal or a module constant (a provider-id or model-name branch). A membership test of any axis over a fixed
// list or set (`.includes`, `.indexOf`, `.has`, or a predicate such as `LIST.some((x) => x === api)`) is a name
// comparison written another way; over route data, or against a total table keyed by the axis, it passes. A pattern
// run over an open id, or a part of its spelling (a prefix, a split segment) compared with a constant, is the same
// branch, and a literal api handed to `foldRouteFeatures` folds a fixed route's defaults in place of the resolved
// route's.
//
// The legal dispatch on a closed axis is total, so a new member fails `tsc` where it must be handled (type law 3 in
// docs/law/Spine-TypeScript-and-Patterns.md): a keyed read of a table typed by the axis, or a switch whose default is a `never` check
// on its own discriminant (`assertNever`, `satisfies never`). A switch with any other default, a nested switch's own
// `never` check included, absorbs the next member silently and is refused.
// A union that adds a sentinel to a closed axis (`ConnectionApi`, a `ChatApi` or `"auto"`) may be compared with the
// sentinel; compared with a member of the axis it is the same branch.
//
// Scope `planner` (`packages/inference/src/plan/`) refuses more, because a planner reads route data alone:
// • a keyed lookup by a wire or an api, and a `Record` or mapped type over either: a per-api table is the shape the
//   two-servers-on-one-api case exists to rule out;
// • a read of the protocol defaults or the wire tables, by name or through a namespace import, which are the fold's
//   lowest layer and reach a planner only through the folded features.
// Scope `backend` (`packages/inference/src/backends/`): a dialect, provider id or model name never decides a body, a
// threshold, a metadata reader or an error class, whether by a comparison, a membership test, a string probe or a keyed
// read. The one keyed dialect read is {@link TRANSPORT_TABLE}: the dialect names the SDK package a call is built with,
// and that table holds each package's factories and the facts that differ by package (its options key, its body shape,
// where it reads the fingerprint). Any other dialect fact is a route feature.
// Scope `inference` (the rest of `packages/inference/src/`) and scope `server` (`packages/server/src/`) refuse the
// branches above and read tables freely. A file whose job is one named provider row holds an axis by a row of
// {@link ALLOWANCES}, with its reason, never by an inline suppression.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { readMember } from "../floor/instrument/member.ts";
import { requireTypeServices } from "./checker.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MESSAGE =
  "Read a route feature, a capability fact or a total table keyed by the axis instead: inference and the server never branch on the route's wire, api, dialect, server protocol, provider id or model name (.claude/rules/inference.md).";
const SWITCH_MESSAGE =
  "A switch on a route's identity is total or refused: end it in a default that checks `never` (assertNever, satisfies never), or read a total table keyed by the axis (.claude/rules/inference.md).";
const TABLE_MESSAGE =
  "A planner reads the folded route features, never a table keyed by wire or api: the protocol default is the fold's lowest layer (docs/law/inference-model-facts-detail.md).";

/** The identity axes, each at the one file that declares its type. `literal` axes are open strings, branched on only
 *  against a literal or a constant; the others are closed unions, refused against anything. The server protocols are
 *  the `features` members that name who a server is rather than how it spells a request. */
const AXES = [
  { file: "/packages/contracts/src/inference/wires.ts", name: "Wire", axis: "wire", literal: false },
  { file: "/packages/contracts/src/inference/apis.ts", name: "ChatApi", axis: "api", literal: false },
  { file: "/packages/contracts/src/inference/provider-schema.ts", name: "Dialect", axis: "dialect", literal: false },
  { file: "/packages/contracts/src/inference/features.ts", name: "NativeChatApi", axis: "nativeChat", literal: false },
  { file: "/packages/contracts/src/inference/features.ts", name: "ModelInfoApi", axis: "modelInfoApi", literal: false },
  { file: "/packages/contracts/src/inference/wires.ts", name: "CatalogReader", axis: "catalogReader", literal: false },
  { file: "/packages/contracts/src/inference/wires.ts", name: "ServerDiagnostics", axis: "diagnostics", literal: false },
  { file: "/packages/inference/src/plan/media.ts", name: "ImageWire", axis: "imageWire", literal: false },
  { file: "/packages/contracts/src/inference/provider-id.ts", name: "ProviderId", axis: "provider", literal: true },
  { file: "/packages/kit/src/ids/index.ts", name: "ModelId", axis: "model", literal: true },
] as const;
type Axis = (typeof AXES)[number]["axis"];

const SCOPES = ["planner", "inference", "backend", "server"] as const;
type Scope = (typeof SCOPES)[number];

/** The files and directories whose job is one named provider row rather than a route fact, and the axis each may branch
 *  on there. Everywhere else the fact is read. */
const ALLOWANCES: readonly { readonly path: string; readonly axis: Axis; readonly reason: string }[] = [
  {
    path: "/packages/server/src/entry/boot/seed-credential.ts",
    axis: "provider",
    reason: "the boot seed stores the OpenRouter env key on the OpenRouter row, and finds an existing key by that row's id",
  },
];
/** The axes a backend may not key a read by: the route's wire and api pick its own table rows, a dialect only the
 *  transport table's. */
const BACKEND_KEYED_AXES: ReadonlySet<Axis> = new Set<Axis>(["dialect", "provider", "model"]);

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
/** Where the protocol tables are declared. */
const PROTOCOL_TABLE_HOME = "/packages/contracts/src/inference/";

const EQUALITY = new Set(["===", "!==", "==", "!="]);
const MEMBERSHIP_READS = new Set(["includes", "indexOf", "lastIndexOf", "has"]);
/** The array methods whose callback is handed each member in turn, so a comparison inside it is a membership test
 *  (`LIST.some((x) => x === api)`). */
const PREDICATE_READS = new Set(["some", "every", "find", "findIndex", "findLast", "findLastIndex", "filter"]);
/** The constructor of a literal set (`new Set(["responses"]).has(api)`). */
const SET_CONSTRUCTOR = "Set";
/** The string methods that branch an open id on its spelling (`providerId.startsWith("plugin:")`). */
const STRING_PROBES = new Set(["startsWith", "endsWith", "includes", "match", "search"]);
/** The regular-expression methods that probe the string they are handed (`/^claude-/.test(model)`). */
const PATTERN_PROBES = new Set(["test", "exec"]);
/** The string methods whose result is still the id's spelling, so a prefix or a part of it compared with a constant
 *  branches on the id (`model.split("/")[0] === "anthropic"`). */
const STRING_DERIVATIONS = new Set(["slice", "substring", "substr", "split", "at", "charAt", "toLowerCase", "toUpperCase", "trim", "replace"]);
/** The route-feature fold, whose api names the protocol default layer: a literal api there folds a fixed route's
 *  defaults rather than the resolved route's. */
const ROUTE_FOLD = { name: "foldRouteFeatures", file: "/packages/contracts/src/inference/features.ts" } as const;
/** The backend scope's one sanctioned keyed dialect read: the SDK transport table, at its one declaring file. */
const TRANSPORT_TABLE = { name: "TRANSPORTS", file: "/packages/inference/src/backends/openai-compat/model.ts" } as const;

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
    // Read from the declaration itself, so a module-private axis (a planner's own wire vocabulary) is found as well.
    const declaration = home?.statements.filter(ts.isTypeAliasDeclaration).find((statement) => statement.name.text === name);
    const alias = declaration === undefined ? undefined : checker.getSymbolAtLocation(declaration.name);
    return alias === undefined ? [] : [{ axis, literal, alias, type: checker.getDeclaredTypeOfSymbol(alias) }];
  });
  typesByProgram.set(program, found);
  return found;
}

// The schema requires the scope, so a mount that leaves it out is a config error and never takes the strictest or the
// loosest scope by default.
function scopeOf(options: readonly unknown[]): Scope {
  const [option] = options;
  const scope: unknown = typeof option === "object" && option !== null ? readMember(option, "scope") : undefined;
  const found = SCOPES.find((member) => member === scope);
  if (found === undefined) {
    throw new Error(`orb/no-route-identity-branch needs a scope option, one of ${SCOPES.join(", ")}`);
  }
  return found;
}

/** Refuses a branch on a route's identity in inference and the server. */
export const routeIdentityRule: OrbRule = {
  meta: {
    type: "problem",
    schema: {
      type: "array",
      minItems: 1,
      maxItems: 1,
      items: [{ type: "object", properties: { scope: { enum: [...SCOPES] } }, required: ["scope"], additionalProperties: false }],
    },
  },
  create(context: OrbRuleContext): RuleVisitor {
    const scope = scopeOf(context.options);
    const filename = context.filename.replaceAll("\\", "/");
    const allowed = new Set(ALLOWANCES.filter(({ path }) => (path.endsWith("/") ? filename.includes(path) : filename.endsWith(path))).map(({ axis }) => axis));
    const refused = new Set(AXES.map(({ axis }) => axis).filter((axis) => !allowed.has(axis)));
    const planner = scope === "planner";
    const backend = scope === "backend";
    const { program, checker, esTreeNodeToTSNodeMap: toTs, tsNodeToESTreeNodeMap: toEs } = requireTypeServices(context);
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
      // An imported constant is an alias whose declaration sits at its home module.
      const declaration = symbol === undefined ? undefined : target(symbol).valueDeclaration;
      return (
        declaration !== undefined &&
        ts.isVariableDeclaration(declaration) &&
        // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript NodeFlags is a compiler-owned bitfield.
        (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
        ts.isSourceFile(declaration.parent.parent.parent)
      );
    };
    // The open id a string derivation was taken from (`model.split("/")[0]`, `provider.toLowerCase()`), or the node itself.
    const derivedRoot = (node: TSESTree.Node): TSESTree.Node => {
      if (node.type === AST_NODE_TYPES.MemberExpression && node.computed && node.object.type === AST_NODE_TYPES.CallExpression) {
        return derivedRoot(node.object);
      }
      if (node.type === AST_NODE_TYPES.CallExpression && node.callee.type === AST_NODE_TYPES.MemberExpression) {
        const name = staticMemberName(node.callee);
        return typeof name === "string" && STRING_DERIVATIONS.has(name) ? derivedRoot(node.callee.object) : node;
      }
      return node;
    };
    // An open id (a provider id or a model name), read whole or through a string derivation.
    const openIdAxis = (node: TSESTree.Node): AxisType | undefined => {
      const found = refusedAxis(derivedRoot(node));
      return found?.literal === true ? found : undefined;
    };
    const membersOf = (type: ts.Type): readonly ts.Type[] => (type.isUnion() ? type.types : [type]).filter((member) => !isNullish(member));
    // The closed axis a declared union holds whole beside members of its own, such as a pin's sentinel (`ChatApi | "auto"`).
    const widenedAxis = (node: TSESTree.Node): AxisType | undefined => {
      if (node.type === AST_NODE_TYPES.Literal || node.type === AST_NODE_TYPES.TemplateLiteral) {
        return undefined;
      }
      const tsNode = toTs.get(node);
      const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(tsNode) ? tsNode.name : tsNode);
      const members = membersOf(symbol === undefined ? checker.getTypeAtLocation(tsNode) : checker.getTypeOfSymbol(symbol));
      return types.find(
        ({ type: home, axis, literal }) =>
          !literal && refused.has(axis) && home.isUnion() && members.length > home.types.length && home.types.every((member) => members.includes(member)),
      );
    };
    // Whether an operand's type is one member of the axis, so a widened union compared with it branches on the axis and
    // not on its sentinel.
    const namesMember = (node: TSESTree.Node, found: AxisType): boolean => {
      const own = membersOf(checker.getTypeAtLocation(toTs.get(node)));
      return own.length === 1 && membersOf(found.type).some((member) => own.includes(member));
    };
    const widenedBranch = (operand: TSESTree.Node, other: TSESTree.Node): boolean => {
      const found = widenedAxis(operand);
      return found !== undefined && namesMember(other, found);
    };
    // The list a predicate callback's first parameter walks (`LIST` in `LIST.some((x) => x === api)`), or undefined
    // when the name is no such parameter.
    const walkedList = (symbol: ts.Symbol): TSESTree.Node | undefined => {
      const parameter = symbol.valueDeclaration;
      if (parameter === undefined || !ts.isParameter(parameter)) {
        return undefined;
      }
      const callback = parameter.parent;
      const call = callback.parent;
      const isCallback = (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && callback.parameters[0] === parameter;
      if (!(isCallback && ts.isCallExpression(call) && call.arguments[0] === callback && ts.isPropertyAccessExpression(call.expression))) {
        return undefined;
      }
      if (!PREDICATE_READS.has(call.expression.name.text)) {
        return undefined;
      }
      let receiver: ts.Expression = call.expression.expression;
      while (ts.isParenthesizedExpression(receiver)) {
        receiver = receiver.expression;
      }
      return toEs.get(receiver);
    };
    // A value the source fixes rather than reads from route data: a literal (a string, a pattern, an array or a set of
    // them), a module constant, a name declared as one string literal, or a member a predicate callback is handed from a
    // fixed list. Two routes' identities compared with each other, or a pattern a curated row supplies, branch on data
    // and pass.
    const fixed = (node: TSESTree.Node): boolean => {
      if (node.type === AST_NODE_TYPES.TSAsExpression || node.type === AST_NODE_TYPES.TSSatisfiesExpression) {
        return fixed(node.expression);
      }
      if (node.type === AST_NODE_TYPES.ArrayExpression) {
        return node.elements.every((element) => element !== null && element.type !== AST_NODE_TYPES.SpreadElement && fixed(element));
      }
      if (node.type === AST_NODE_TYPES.NewExpression) {
        const [members] = node.arguments;
        return node.callee.type === AST_NODE_TYPES.Identifier && node.callee.name === SET_CONSTRUCTOR && members !== undefined && fixed(members);
      }
      return isConstant(node) || fixedName(node);
    };
    // A name declared as one string literal, or a member a predicate callback is handed from a fixed list.
    const fixedName = (node: TSESTree.Node): boolean => {
      const tsNode = toTs.get(node);
      const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(tsNode) ? tsNode.name : tsNode);
      if (symbol === undefined) {
        return false;
      }
      const list = walkedList(symbol);
      return (list !== undefined && fixed(list)) || checker.getTypeOfSymbol(symbol).isStringLiteral();
    };
    const branches = (left: TSESTree.Node, right: TSESTree.Node): boolean => {
      if (refusedAxis(left) !== undefined && fixed(right)) {
        return true;
      }
      if (refusedAxis(right) !== undefined && fixed(left)) {
        return true;
      }
      if (widenedBranch(left, right) || widenedBranch(right, left)) {
        return true;
      }
      // A part of an open id compared with a constant is a prefix or a family sniff on its spelling.
      return (openIdAxis(left) !== undefined && isConstant(right)) || (openIdAxis(right) !== undefined && isConstant(left));
    };
    const spelling = (node: ts.Node): string => {
      let value = node;
      while (ts.isParenthesizedExpression(value)) {
        value = value.expression;
      }
      return value.getText();
    };
    // Whether a statement holds a `never` check on the switch's own discriminant: `x satisfies never`, or a call that
    // hands it to a `never` parameter. A check on another value (a nested switch's own default) proves nothing here.
    const checksNever = (node: ts.Node, discriminant: string): boolean => {
      if (ts.isSatisfiesExpression(node) && node.type.kind === ts.SyntaxKind.NeverKeyword && spelling(node.expression) === discriminant) {
        return true;
      }
      if (ts.isCallExpression(node)) {
        const parameters = checker.getResolvedSignature(node)?.parameters ?? [];
        const fed = (parameter: ts.Symbol, index: number): boolean => {
          const argument = node.arguments[index];
          // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
          return argument !== undefined && (checker.getTypeOfSymbol(parameter).flags & ts.TypeFlags.Never) !== 0 && spelling(argument) === discriminant;
        };
        if (parameters.some(fed)) {
          return true;
        }
      }
      return ts.forEachChild(node, (child) => checksNever(child, discriminant)) === true;
    };
    // A switch is total when its default checks `never` on its discriminant: a case left out then fails `tsc` there.
    const isTotal = (node: TSESTree.SwitchStatement): boolean => {
      const discriminant = spelling(toTs.get(node.discriminant));
      return node.cases.some(({ test, consequent }) => test === null && consequent.some((statement) => checksNever(toTs.get(statement), discriminant)));
    };
    // Whether a widened union's switch names a member of its axis in a case.
    const switchesWidened = (node: TSESTree.SwitchStatement): boolean => {
      const found = widenedAxis(node.discriminant);
      return found !== undefined && node.cases.some(({ test }) => test !== null && namesMember(test, found));
    };
    const isRouteFold = (callee: TSESTree.Node): boolean => {
      const symbol = callee.type === AST_NODE_TYPES.Identifier ? checker.getSymbolAtLocation(toTs.get(callee)) : undefined;
      const fold = symbol === undefined ? undefined : target(symbol);
      const declared = fold?.valueDeclaration;
      return fold?.name === ROUTE_FOLD.name && declared !== undefined && declared.getSourceFile().fileName.replaceAll("\\", "/").endsWith(ROUTE_FOLD.file);
    };
    const isProtocolTable = (node: TSESTree.Identifier): boolean => {
      const symbol = checker.getSymbolAtLocation(toTs.get(node));
      const declared = symbol === undefined ? undefined : target(symbol).valueDeclaration;
      return declared?.getSourceFile().fileName.replaceAll("\\", "/").includes(PROTOCOL_TABLE_HOME) === true;
    };
    const isTransportTable = (node: TSESTree.Node): boolean => {
      const symbol = node.type === AST_NODE_TYPES.Identifier ? checker.getSymbolAtLocation(toTs.get(node)) : undefined;
      const table = symbol === undefined ? undefined : target(symbol);
      const declared = table?.valueDeclaration;
      return (
        table?.name === TRANSPORT_TABLE.name && declared !== undefined && declared.getSourceFile().fileName.replaceAll("\\", "/").endsWith(TRANSPORT_TABLE.file)
      );
    };
    // A literal api handed to the route-feature fold.
    const literalRouteFold = (node: TSESTree.CallExpression, probe: TSESTree.CallExpressionArgument | undefined): boolean =>
      probe !== undefined &&
      (probe.type === AST_NODE_TYPES.TemplateLiteral || (probe.type === AST_NODE_TYPES.Literal && probe.value !== null)) &&
      isRouteFold(node.callee);
    // A fixed pattern run over an open id (`/^claude-/.test(model)`), or a fixed list or set probed for an identity.
    const fixedProbe = (name: string, receiver: TSESTree.Node, argument: TSESTree.Node): boolean =>
      fixed(receiver) &&
      ((PATTERN_PROBES.has(name) && openIdAxis(argument) !== undefined) || (MEMBERSHIP_READS.has(name) && refusedAxis(argument) !== undefined));
    // Whether a call branches on a route's identity: a literal api handed to the fold, a fixed probe, or an open id probed
    // by its spelling.
    const callBranches = (node: TSESTree.CallExpression): boolean => {
      const [probe] = node.arguments;
      if (literalRouteFold(node, probe)) {
        return true;
      }
      const name = staticMemberName(node.callee);
      if (typeof name !== "string") {
        return false;
      }
      const argument = probe === undefined || probe.type === AST_NODE_TYPES.SpreadElement ? undefined : probe;
      const receiver = node.callee.type === AST_NODE_TYPES.MemberExpression ? node.callee.object : undefined;
      if (argument !== undefined && receiver !== undefined && fixedProbe(name, receiver, argument)) {
        return true;
      }
      return node.callee.type === AST_NODE_TYPES.MemberExpression && STRING_PROBES.has(name) && openIdAxis(node.callee.object) !== undefined;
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
        if (found?.literal === true && node.cases.some(({ test }) => test !== null && isConstant(test))) {
          report(node.discriminant);
          return;
        }
        if (((found !== undefined && !found.literal) || switchesWidened(node)) && !isTotal(node)) {
          report(node.discriminant, SWITCH_MESSAGE);
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        if (callBranches(node)) {
          report(node);
        }
      },
    };
    if (backend) {
      return {
        ...visitor,
        // A vendor bag read under one fixed key (`metadata[PROVIDER_OPTIONS_KEY.anthropic]`, a single literal type) names no
        // route; only a key the route supplies branches on it.
        MemberExpression: (node: TSESTree.MemberExpression): void => {
          const keyed = node.computed ? refusedAxis(node.property) : undefined;
          const found = keyed !== undefined && BACKEND_KEYED_AXES.has(keyed.axis) ? keyed : undefined;
          const fixedKey = checker.getTypeAtLocation(toTs.get(node.property)).isStringLiteral() || (found?.literal === true && isConstant(node.property));
          if (found !== undefined && !fixedKey && !isTransportTable(node.object)) {
            report(node);
          }
        },
      };
    }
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
        if (!PROTOCOL_TABLES.has(node.name)) {
          return;
        }
        // Judged by the declaration the name resolves to, so an import, a bare read and a namespace member are the table and
        // another object's field of the same name is not.
        if (isProtocolTable(node)) {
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
