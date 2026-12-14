// `pnpm unwired all --lenses=params` as a query over the reference graph (D357): optional parameters and optional props no product
// call or JSX element supplies, and parameters every product call passes the same literal. The callables are the
// graph's declarations; their calls are the name sites the build resolved to them (GraphFacts.roleSites), and a
// reference that is no call is judged by the graph's value-use reader (roles.ts valueUse).
//
// - A callable whose value escapes in product code (handed on, stored, exported as a default, read by a namespace
//   member as a dynamic import's loader does) is never judged: a call the scan cannot see may supply anything.
// - A usage counts for a callable only where the checker resolves its name to that callable's own declaration, so a
//   sibling or base member find-references groups with it neither calls nor escapes it.
// - A shorthand key (`{ listed }`) hands on the binding it names, so it is resolved through that binding.
// - An argument sets a prop only where the key resolver (../../engine/resolve.ts) places one of its keys or attributes on the
//   prop's declaration: a same-named key of another shape sets nothing.
// - A prop belongs to its declaration, not to one callable: a product construction anywhere in find-references' own
//   group for the prop (a sibling callee's argument, a spread a pipeline adds) supplies it for every callable whose
//   parameter carries it. Find-references does not search a literal whose slot is a generic parameter, so every product
//   write the graph kept for the prop (GraphFacts.roleSites, kept for {@link PARAMS_HOMES}) is judged as a construction too. A construction whose value
//   reads the same prop only relays it, and a literal that reaches no call or JSX attribute (a callee's own default
//   fill, a constant nothing passes) supplies nothing.
// - The buckets are the engine scan's, less its `disagreements` list: the graph is the one engine.

import type {
  Expression,
  Identifier,
  MethodSignatureDeclaration,
  Node,
  ObjectLiteralElementLike,
  ObjectLiteralExpression,
  ParameterDeclaration,
  PropertySignatureDeclaration,
} from "@typescript/native/ast";
import {
  isArrowFunction,
  isAsExpression,
  isBigIntLiteral,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionTypeNode,
  isIdentifier,
  isInterfaceDeclaration,
  isJsxAttribute,
  isJsxAttributes,
  isJsxElement,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isJsxSpreadAttribute,
  isMethodDeclaration,
  isMethodSignatureDeclaration,
  isNewExpression,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  NodeFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, NodeHandle } from "@typescript/native/sync";
import { SymbolFlags, TypeFlags } from "@typescript/native/sync";
import type { Graph } from "../../engine/build.ts";
import type { DeclKey } from "../../engine/decl-key.ts";
import { declKeyParts } from "../../engine/decl-key.ts";
import { nodeAt } from "../../engine/declared.ts";
import type { LibraryNames } from "../../engine/library-names.ts";
import { libraryNames } from "../../engine/library-names.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { childrenOf, declarationKeys, hasFlag, sameNode, walkNodes } from "../../engine/native.ts";
import { reachedByGuests } from "../../engine/plugin-surface.ts";
import type { KeyRequest, Resolver } from "../../engine/resolve.ts";
import { allOf, answer, keyText, shorthandValuesOf, symbolsAtOf, unwrap } from "../../engine/resolve.ts";
import type { ValueUse } from "../../engine/roles.ts";
import { occurrenceRoles, valueUse } from "../../engine/roles.ts";
import { declarationNameOf } from "../../engine/sites.ts";
import type { RoleSite } from "../../engine/state.ts";
import { isProduction } from "../../engine/worlds.ts";
import type { DeliberateMark, LedgerSplit, ScanLedger } from "../../ledger/ledger.ts";
import { splitScan } from "../../ledger/ledger.ts";

const PARAM_KINDS = ["unsupplied", "same-literal", "unsupplied-prop"] as const;
/** `unsupplied`: an optional parameter no product call passes. `same-literal`: every product call passes the same
 *  literal. `unsupplied-prop`: an optional property of a parameter's type no product call or JSX element sets. */
type ParamKind = (typeof PARAM_KINDS)[number];

interface UnwiredParam {
  readonly key: string;
  readonly file: string;
  readonly line: number;
  /** The callable: a function, or `Home.member` for a method of a named type or class. */
  readonly home: string;
  /** The parameter, or `parameter.prop` for an unsupplied prop. */
  readonly member: string;
  readonly kind: ParamKind;
  /** The literal every call passes, for `same-literal`. */
  readonly literal: string | null;
  readonly calls: number;
  /** Test calls that supply what the product never does. */
  readonly tests: number;
}

/** The root and the review ledger a params report splits its rows by. */
export type ParamsLists = ScanLedger;

/** The params report: its rows split by the review ledger, and what the scan cannot see. */
export interface ParamsReport {
  readonly scanned: number;
  readonly unwired: readonly UnwiredParam[];
  readonly deliberate: readonly (UnwiredParam & DeliberateMark)[];
  /** Rows the review ledger gives a verdict, with it. */
  readonly judged: LedgerSplit<UnwiredParam>["judged"];
  /** Verdicts whose item closed while their row still reports. */
  readonly rejudge: LedgerSplit<UnwiredParam>["rejudge"];
  readonly limits: readonly string[];
}

/** What the params scan cannot see, printed with every run. */
const PARAM_LIMITS: readonly string[] = [
  "A callable whose value escapes (handed on, stored in a registry or object, exported as a default, read through a namespace) is never judged: a call the scan cannot see may supply anything.",
  "A call through a computed name (obj[name](...)) or from outside the tree (a plugin guest, the published SDK, a script) is not seen; a callable only such a caller reaches reports its options unsupplied.",
  "Only a file the graph walks (knip's project population) declares a callable.",
  "A spread argument or a spread inside an argument object literal supplies every prop; a non-literal argument supplies every prop of its type.",
  "A call counts only where its name resolves to the callable's own declaration: a call through an interface a class implements is the interface member's, not the class method's.",
  "A value supplied only from a JSON or scenario file is not a supply; a reference in a type position is neither a call nor an escape.",
  "A prop any product construction of its declaration sets is supplied for every callable that takes it, so a callable whose own callers never set a shared prop keeps its default path unreported.",
  "A construction supplies a prop only when its literal reaches a call argument or is a JSX attribute, or is a `const` object literal a product call hands by name to a callable whose parameter carries the prop, and its value does not read the same prop. A literal stored in a `let` or reached through any other hop (a returned object, a property of another constant) is not seen as a supply.",
  "Two declarations of one concept are separate homes: a prop supplied only through a restated options type reports on the other; judge it with the shapes scan.",
  "A parameter typed by a single literal is never same-literal: its type, not its callers, fixes the value, as in a structural view of a platform method.",
];

/** The declaration files whose role sites the build keeps for params: every product package, so each product write of
 *  a prop is judged. */
export const PARAMS_HOMES = ["packages/"] as const;

// The minimum calls before an identical literal says more than "it has one caller".
const SAME_LITERAL_CALLS = 2;

// The declaration kinds a callable can be, before its syntax is read.
const CALLABLE_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.VariableDeclaration,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.MethodSignature,
  SyntaxKind.PropertySignature,
]);

interface Prop {
  readonly name: string;
  /** The declaration keys of the property symbol: a find-references group is this prop's when its symbol shares one. */
  readonly keys: readonly string[];
  /** The product declarations, the first of which find-references is asked at. */
  readonly declarations: readonly NodeHandle[];
  /** The product declarations as the resolver keys them: a key the resolver places on one of them sets the prop. */
  readonly decls: readonly DeclKey[];
}

interface Parameter {
  readonly name: string;
  readonly optional: boolean;
  readonly rest: boolean;
  /** Its declared type admits one literal, so every call passes that literal whatever its caller wants. */
  readonly unit: boolean;
  /** Optional properties of its type that the product declares. */
  readonly props: readonly Prop[];
}

/** One argument a call passes: its literal text, and the members it sets when it is an object literal or a JSX
 *  element's attributes, as the resolver places its keys. `supplied` is null when a spread or a non-literal may supply
 *  any key. */
interface ArgumentShape {
  readonly literal: string | null;
  readonly supplied: ReadonlySet<DeclKey> | null;
  /** The argument when it is a name, whose `const` object literal may set props for every callable of their type. */
  readonly named: Identifier | null;
}

/** A call, `new` or JSX element that invokes the callable. `arguments` is null when a spread hides them. */
interface CallShape {
  readonly arguments: readonly ArgumentShape[] | null;
}

/** An argument as its syntax reads, before the resolver places its keys. */
type ArgumentSyntax = Omit<ArgumentShape, "supplied"> & { readonly keys: readonly KeyRequest[] | null };

/** A call as its syntax reads. */
interface CallSyntax {
  readonly arguments: readonly ArgumentSyntax[] | null;
}

/** A callable as written: its declarations (overloads and merged declarations share one row) and their syntax. */
interface Written {
  readonly key: string;
  readonly decls: readonly DeclKey[];
  readonly file: string;
  readonly line: number;
  readonly home: string;
  /** The node getSignatureUsage is asked about. */
  readonly declaration: Node;
  readonly declared: readonly ParameterDeclaration[];
}

interface Callable extends Omit<Written, "declared"> {
  readonly parameters: readonly Parameter[];
}

interface Calls {
  readonly production: readonly CallShape[];
  readonly tests: readonly CallShape[];
  /** Product references that hand the value on, so a call the scan cannot see may supply anything. */
  readonly escapes: number;
}

// A method signature's parameters, or those of a function type written on a property; a property typed any other way
// names no parameters of its own.
function signatureParameters(node: MethodSignatureDeclaration | PropertySignatureDeclaration): readonly ParameterDeclaration[] {
  if (isMethodSignatureDeclaration(node)) {
    return node.parameters;
  }
  return node.type !== undefined && isFunctionTypeNode(node.type) ? node.type.parameters : [];
}

// The named object type a type member belongs to, as `Home` or `Home.nested`; null for a member of any other type
// literal (a parameter's, a return's), which the scan does not judge as a callable.
function memberHome(member: Node): string | null {
  const owner = member.parent;
  if (isInterfaceDeclaration(owner)) {
    return owner.name.text;
  }
  if (!isTypeLiteralNode(owner)) {
    return null;
  }
  const holder = owner.parent;
  if (isTypeAliasDeclaration(holder)) {
    return holder.name.text;
  }
  if (isPropertySignatureDeclaration(holder) && isIdentifier(holder.name)) {
    const outer = memberHome(holder);
    return outer === null ? null : `${outer}.${holder.name.text}`;
  }
  return null;
}

// A function as a value: a declaration, or a variable holding an arrow or function expression.
function valueCallable(node: Node): Pick<Written, "home" | "declared"> | null {
  if (isFunctionDeclaration(node) && node.name !== undefined) {
    return { home: node.name.text, declared: node.parameters };
  }
  if (!(isVariableDeclaration(node) && isIdentifier(node.name))) {
    return null;
  }
  const value = unwrap(node.initializer);
  return value !== undefined && (isArrowFunction(value) || isFunctionExpression(value)) ? { home: node.name.text, declared: value.parameters } : null;
}

// A member reached as a property: a class method, or a callable member of a named object type that takes parameters.
function memberCallable(node: Node): Pick<Written, "home" | "declared"> | null {
  const owner = node.parent;
  if (isMethodDeclaration(node) && isIdentifier(node.name) && (isClassDeclaration(owner) || isClassExpression(owner))) {
    return { home: `${owner.name?.text ?? "<class>"}.${node.name.text}`, declared: node.parameters };
  }
  if (!((isMethodSignatureDeclaration(node) || isPropertySignatureDeclaration(node)) && isIdentifier(node.name))) {
    return null;
  }
  const home = memberHome(node);
  const declared = signatureParameters(node);
  return home === null || declared.length === 0 ? null : { home: `${home}.${node.name.text}`, declared };
}

// The graph's product declarations that are callables, one row per `file:home`; the first declaration speaks for its
// overloads.
function writtenCallables(graph: Graph, world: NativeWorld): readonly Written[] {
  const rows = new Map<string, { written: Written; decls: DeclKey[] }>();
  const parts = new Map(
    [...graph.facts.decls]
      .filter(
        ([key, info]) =>
          CALLABLE_KINDS.has(info.kind) &&
          isProduction(info.file) &&
          !reachedByGuests(graph.sdk, graph.facts.guestHandled, { key, file: info.file, name: info.name }),
      )
      .map(([key, info]) => [key, { info, ...declKeyParts(key) }] as const),
  );
  const keys = [...parts]
    .toSorted(([, left], [, right]) => (left.file === right.file ? left.pos - right.pos : left.file.localeCompare(right.file)))
    .map(([key, { info }]) => [key, info] as const);
  for (const [key, info] of keys) {
    const source = world.source(info.file);
    const node = source === undefined ? undefined : nodeAt(source, declKeyParts(key));
    const shape = node === undefined ? null : (valueCallable(node) ?? memberCallable(node));
    if (node === undefined || shape === null) {
      continue;
    }
    const row = `${info.file}:${shape.home}`;
    const known = rows.get(row);
    if (known === undefined) {
      rows.set(row, { written: { key: row, decls: [], file: info.file, line: info.line, declaration: node, ...shape }, decls: [key] });
    } else {
      known.decls.push(key);
    }
  }
  return [...rows.values()].map(({ written, decls }) => ({ ...written, decls }));
}

// A destructured parameter has no name of its own; its position stands in.
const parameterName = (parameter: ParameterDeclaration, index: number): string => (isIdentifier(parameter.name) ? parameter.name.text : `#${String(index)}`);

function* callables(world: NativeWorld, resolver: Resolver, written: readonly Written[]): APIRequestGenerator<readonly Callable[]> {
  const { checker } = world;
  const product = (handle: NodeHandle): boolean => {
    const file = world.fileOf(handle);
    return file !== null && isProduction(file);
  };
  const found = yield* allOf(
    written.map(function* ({ declared }) {
      const out: { readonly unit: boolean; readonly props: readonly Omit<Prop, "decls">[] }[] = [];
      for (const parameter of declared) {
        const type = yield* checker.getNonNullableType.gen(yield* checker.getTypeAtLocation.gen(parameter));
        const members = yield* checker.getPropertiesOfType.gen(type);
        out.push({
          unit: hasFlag(type.flags, TypeFlags.Literal),
          props: members.flatMap((member) => {
            const declarations = member.declarations.filter(product);
            return hasFlag(member.flags, SymbolFlags.Optional) && declarations.length > 0
              ? [{ name: member.name, keys: declarationKeys(member), declarations }]
              : [];
          }),
        });
      }
      return out;
    }),
  );
  const keyed = yield* allOf(found.flat().flatMap(({ props }) => props.map((prop) => resolver.handleKeysOf(prop.declarations))));
  let next = 0;
  const facts = found.map((parameters) =>
    parameters.map(({ unit, props }) => ({ unit, props: props.map((prop): Prop => ({ ...prop, decls: keyed[next++] ?? [] })) })),
  );
  return written.map(({ declared, ...callable }, at) => ({
    ...callable,
    parameters: declared.map((parameter, index) => ({
      name: parameterName(parameter, index),
      optional: parameter.questionToken !== undefined || parameter.initializer !== undefined,
      rest: parameter.dotDotDotToken !== undefined,
      unit: facts[at]?.[index]?.unit ?? false,
      props: facts[at]?.[index]?.props ?? [],
    })),
  }));
}

const LITERAL_KEYWORDS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword, SyntaxKind.NullKeyword]);

function literalText(node: Expression): string | null {
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node) || isNumericLiteral(node) || isBigIntLiteral(node) || LITERAL_KEYWORDS.has(node.kind)) {
    return node.getText();
  }
  if (isIdentifier(node) && node.text === "undefined") {
    return "undefined";
  }
  return isPrefixUnaryExpression(node) && node.operator === SyntaxKind.MinusToken && isNumericLiteral(node.operand) ? node.getText() : null;
}

// The key node the resolver places for a literal's property name: a computed name's string, else the name itself.
function keyNode(name: Node): Node | undefined {
  if (isComputedPropertyName(name)) {
    return isStringLiteral(name.expression) || isNoSubstitutionTemplateLiteral(name.expression) ? name.expression : undefined;
  }
  return keyText(name) === undefined ? undefined : name;
}

// An object literal's keys, or null when a spread or a computed key may supply any.
function literalKeys(node: Expression): readonly KeyRequest[] | null {
  if (!isObjectLiteralExpression(node)) {
    return null;
  }
  const keys: KeyRequest[] = [];
  for (const property of node.properties) {
    const key = isSpreadAssignment(property) ? undefined : keyNode(property.name);
    if (key === undefined) {
      return null;
    }
    keys.push({ node: key });
  }
  return keys;
}

function callShape(call: Node): CallSyntax | null {
  if (!(isCallExpression(call) || isNewExpression(call))) {
    return null;
  }
  const args = call.arguments ?? [];
  return {
    arguments: args.some(isSpreadElement)
      ? null
      : args.map((argument) => ({ literal: literalText(argument), keys: literalKeys(argument), named: isIdentifier(argument) ? argument : null })),
  };
}

// The children prop, which the element's content sets with no attribute that names it.
const CHILDREN = "children";

// A JSX element whose tag is the name: its attributes are one props argument, children between the tags included.
function jsxShape(name: Node): CallSyntax | null {
  const tag = isPropertyAccessExpression(name.parent) && sameNode(name.parent.name, name) ? name.parent : name;
  const element = tag.parent;
  if (!((isJsxOpeningElement(element) || isJsxSelfClosingElement(element)) && sameNode(element.tagName, tag))) {
    return null;
  }
  const keys: KeyRequest[] = [];
  for (const attribute of element.attributes.properties) {
    if (isJsxSpreadAttribute(attribute)) {
      return { arguments: [{ literal: null, keys: null, named: null }] };
    }
    keys.push({ node: attribute.name });
  }
  if (isJsxOpeningElement(element) && isJsxElement(element.parent) && element.parent.children.length > 0) {
    keys.push({ key: CHILDREN, holder: element.attributes, at: element });
  }
  return { arguments: [{ literal: null, keys, named: null }] };
}

// Whether a product reference that is no call hands the value on, by the graph's value-use reader (roles.ts valueUse):
// a type position and a forwarding specifier only label it; a doc comment, which occurrenceRoles gives no role, is
// not code. A store into the callable's member (`o.send = f`, `[o.send] = list`) replaces its value and hands nothing
// on. An implementation supplying a member (`{ send: () => … }`) never reaches here, since its name resolves to the
// literal's own member.
const LABELLING_USES: ReadonlySet<ValueUse> = new Set<ValueUse>(["type", "store"]);
const escapes = (name: Node, names: LibraryNames): boolean => !LABELLING_USES.has(valueUse(name, names)) && occurrenceRoles(name).length > 0;

function* noNode(): APIRequestGenerator<Node | undefined> {
  return yield* answer<Node | undefined>(undefined);
}

// What one usage does: a call or JSX element with its shape, a product reference that hands the value on, or nothing.
type Usage<Shape = CallShape> =
  | { readonly kind: "call"; readonly shape: Shape; readonly product: boolean }
  | { readonly kind: "escape" }
  | { readonly kind: "none" };

function usageOf(world: NativeWorld, name: Node, call: Node | undefined): Usage<CallSyntax> {
  const product = isProduction(world.fileOfSource(name.getSourceFile()));
  const names = libraryNames(world);
  const shape = valueUse(name, names) === "call" ? ((call === undefined ? null : callShape(call)) ?? jsxShape(name)) : null;
  if (shape !== null) {
    return { kind: "call", shape, product };
  }
  return product && escapes(name, names) ? { kind: "escape" } : { kind: "none" };
}

function tally(usages: readonly Usage[]): Calls {
  const production: CallShape[] = [];
  const tests: CallShape[] = [];
  let escaped = 0;
  for (const usage of usages) {
    if (usage.kind === "call") {
      (usage.product ? production : tests).push(usage.shape);
    } else if (usage.kind === "escape") {
      escaped++;
    }
  }
  return { production, tests, escapes: escaped };
}

// Each callable's calls: the names that resolve to one of its own declarations, each kept once. The candidates are the
// role sites the build kept for the declarations (GraphFacts.roleSites, kept for {@link PARAMS_HOMES}), a reader's
// outside the judged files (a showcase bundle, a package config) among them. Resolving each candidate drops the role sites that are no reference: an implementing member's own name, a literal's key.
function* callsOf(world: NativeWorld, graph: Graph, resolver: Resolver, written: readonly Pick<Written, "decls">[]): APIRequestGenerator<readonly Calls[]> {
  const candidates = new Set(
    written.flatMap(({ decls }) =>
      decls
        .flatMap((key) => graph.facts.roleSites.get(key) ?? [])
        .flatMap(({ file, at }) => {
          const source = world.source(file);
          const name = source === undefined ? undefined : namesAt(source).get(at);
          return name === undefined ? [] : [name];
        }),
    ),
  );
  const names = [...candidates];
  // A shorthand key's name resolves to the literal's own member; the value it hands on is the binding it names.
  const shorthand = names.flatMap((name) => (isShorthandPropertyAssignment(name.parent) && sameNode(name.parent.name, name) ? [name.parent] : []));
  const values = yield* shorthandValuesOf(world, shorthand);
  const symbols = yield* symbolsAtOf(world, names);
  let next = 0;
  const owners = yield* resolver.declarationsOf(
    names.map((name, y) => (isShorthandPropertyAssignment(name.parent) && sameNode(name.parent.name, name) ? values[next++] : symbols[y])),
  );
  const callablesOf = new Map<DeclKey, number[]>();
  for (const [x, { decls }] of written.entries()) {
    for (const key of new Set(decls)) {
      callablesOf.getOrInsertComputed(key, () => []).push(x);
    }
  }
  const usages = written.map((): Usage<CallSyntax>[] => []);
  for (const [y, name] of names.entries()) {
    // a declaration's own name, as a class method implementing an interface member, is no use of it
    const own = resolver.keyOf(name.parent);
    const used = (owners[y] ?? []).filter((owner) => owner !== own);
    for (const x of new Set(used.flatMap((owner) => callablesOf.get(owner) ?? []))) {
      usages[x]?.push(usageOf(world, name, invokingCall(name)));
    }
  }
  return (yield* placedShapes(resolver, usages)).map((list) => tally(list));
}

// The call or `new` whose callee is the name, `f()` or `o.f()`; a JSX tag is its element's, which jsxShape reads.
function invokingCall(name: Node): Node | undefined {
  const callee = isPropertyAccessExpression(name.parent) && sameNode(name.parent.name, name) ? name.parent : name;
  const { parent } = callee;
  return (isCallExpression(parent) || isNewExpression(parent)) && sameNode(parent.expression, callee) ? parent : undefined;
}

// A file's reference names by full start, the position the build records a role site at: an identifier, a private
// name, or the string key of an element access. One walk per file serves every callable.
const NAMES_AT = new WeakMap<Node, ReadonlyMap<number, Node>>();

function namesAt(source: Node): ReadonlyMap<number, Node> {
  return NAMES_AT.getOrInsertComputed(source, () => {
    const found = new Map<number, Node>();
    const visit = (node: Node): boolean => {
      if (isIdentifier(node) || isPrivateIdentifier(node) || isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
        found.set(node.pos, node);
      }
      return true;
    };
    walkNodes([source], visit);
    return found;
  });
}

// Each call's argument keys placed by the resolver in one batch: an argument sets the members its keys resolve to.
function* placedShapes(resolver: Resolver, usages: readonly (readonly Usage<CallSyntax>[])[]): APIRequestGenerator<readonly (readonly Usage[])[]> {
  const requests = usages.flat().flatMap((usage) => (usage.kind === "call" ? (usage.shape.arguments ?? []).flatMap((argument) => argument.keys ?? []) : []));
  const resolved = yield* resolver.keysOf(requests);
  let next = 0;
  const place = ({ keys, ...argument }: ArgumentSyntax): ArgumentShape => {
    if (keys === null) {
      return { ...argument, supplied: null };
    }
    const supplied = new Set<DeclKey>();
    for (const _ of keys) {
      const resolution = resolved[next++];
      for (const key of resolution?.outcome === "members" ? resolution.decls : []) {
        supplied.add(key);
      }
    }
    return { ...argument, supplied };
  };
  return usages.map((list) =>
    list.map((usage): Usage => (usage.kind === "call" ? { ...usage, shape: { arguments: usage.shape.arguments?.map(place) ?? null } } : usage)),
  );
}

const passes = (call: CallShape, index: number): boolean => call.arguments === null || call.arguments.length > index;

function setsProp(call: CallShape, index: number, prop: Prop): boolean {
  if (call.arguments === null) {
    return true;
  }
  const argument = call.arguments[index];
  return argument !== undefined && (argument.supplied === null || prop.decls.some((key) => argument.supplied?.has(key) === true));
}

function sameLiteral(calls: readonly CallShape[], index: number): string | null {
  const literals = new Set(calls.map((call) => call.arguments?.[index]?.literal ?? null));
  const [only] = literals;
  return calls.length >= SAME_LITERAL_CALLS && literals.size === 1 && only !== undefined ? only : null;
}

// The literal a construction sits in reaches a call or `new` argument, through nested literals, spreads, parentheses,
// assertions and conditional branches. A literal stored in a local or a module constant supplies nothing by itself:
// a callee's own default fill (`const filled = { ...options, color: options.color ?? "red" }`) is such a store, and a
// constant handed on by name supplies through its call (`handedConstants`).
function reachesCall(literal: Node): boolean {
  let at = literal;
  while (true) {
    const { parent } = at;
    if (isParenthesizedExpression(parent) || isAsExpression(parent) || isSatisfiesExpression(parent) || isNonNullExpression(parent)) {
      at = parent;
    } else if (isConditionalExpression(parent) && !sameNode(parent.condition, at)) {
      at = parent;
    } else if ((isSpreadAssignment(parent) || isPropertyAssignment(parent)) && isObjectLiteralExpression(parent.parent)) {
      at = parent.parent;
    } else {
      const argument = at;
      return (isCallExpression(parent) || isNewExpression(parent)) && (parent.arguments ?? []).some((candidate) => sameNode(candidate, argument));
    }
  }
}

interface Construction {
  readonly file: string;
  /** The span of the value the construction gives, so a read of the same prop inside it marks a relay. */
  readonly start: number;
  readonly end: number;
}

// The construction whose key is `node`: an object literal key whose literal reaches a call, or a JSX attribute. A store
// through an access (`options.x ??= fallback`) is a callee filling its own default, never a supply.
function constructionAt(node: Node, file: string): Construction | null {
  const { parent } = node;
  const source = node.getSourceFile();
  if (isJsxAttribute(parent) && sameNode(parent.name, node)) {
    return { file, start: parent.initializer?.getStart(source) ?? parent.end, end: parent.end };
  }
  if ((isPropertyAssignment(parent) || isShorthandPropertyAssignment(parent)) && sameNode(parent.name, node) && reachesCall(parent.parent)) {
    const value = isPropertyAssignment(parent) ? parent.initializer : parent.name;
    return { file, start: value.getStart(source), end: value.end };
  }
  return null;
}

interface Reference {
  readonly node: Node;
  readonly file: string;
}

// Each prop's occurrences in find-references' group for its own symbol: a group another declaration heads is a base's
// or a sibling's, not this prop's.
function* referencesOf(world: NativeWorld, props: readonly Prop[]): APIRequestGenerator<readonly (readonly Reference[])[]> {
  const declarations = yield* allOf(props.map(({ declarations: [first] }) => (first === undefined ? noNode() : first.resolve.gen())));
  const names = declarations.map((node) => (node === undefined ? undefined : declarationNameOf(node)));
  const groups = yield* allOf(names.map((name) => (name === undefined ? noGroups() : world.referencedSymbolsOf(name))));
  const handles = props.map(({ keys }, x) =>
    (groups[x] ?? [])
      .filter(({ symbol }) => symbol !== undefined && declarationKeys(symbol).some((key) => keys.includes(key)))
      .flatMap(({ references }) => references.filter((handle) => world.fileOf(handle) !== null)),
  );
  const nodes = yield* allOf(handles.flat().map((handle) => handle.resolve.gen()));
  let at = 0;
  return handles.map((list) => {
    const found = nodes.slice(at, at + list.length).flatMap((node) => (node === undefined ? [] : [{ node, file: world.fileOfSource(node.getSourceFile()) }]));
    at += list.length;
    return found;
  });
}

// The key a slot write names. The graph records an object literal key's write at the full start of the key itself, so
// the property whose key starts there is the write. It records a JSX attribute's write at the full start of the
// attribute list that holds it (../../engine/slots.ts), so every attribute of that list is a candidate, and the one the resolver
// places on the prop is the write.
function writtenKeys(world: NativeWorld, { file, at }: RoleSite): { readonly key: Reference | null; readonly attributes: readonly Reference[] } {
  let key: Node | undefined;
  let attributes: readonly Node[] | undefined;
  const visit = (node: Node): boolean => {
    if (key !== undefined || attributes !== undefined || node.pos > at || node.end <= at) {
      return false;
    }
    if (isObjectLiteralExpression(node)) {
      key = node.properties.flatMap((property) => (isSpreadAssignment(property) ? [] : [property.name])).find((name) => name.pos === at);
    } else if (isJsxAttributes(node) && node.pos === at) {
      attributes = node.properties.flatMap((property) => (isJsxSpreadAttribute(property) ? [] : [property.name]));
    }
    return true;
  };
  walkNodes(childrenOf(world.source(file)), visit);
  return { key: key === undefined ? null : { node: key, file }, attributes: (attributes ?? []).map((node) => ({ node, file })) };
}

// The members the resolver places each node on, by position; a node it places on no member gets none.
function* placedDecls(resolver: Resolver, nodes: readonly Node[]): APIRequestGenerator<readonly (readonly DeclKey[])[]> {
  return (yield* resolver.keysOf(nodes.map((node) => ({ node })))).map((resolution) => (resolution?.outcome === "members" ? resolution.decls : []));
}

// Whether a product construction supplies each prop: an occurrence in its find-references group, or any product write
// the graph kept for it (GraphFacts.roleSites), which also reaches a literal whose slot is a generic parameter
// find-references does not search. Every write is judged, so the order the walk meets them in decides nothing.
// A construction whose value reads the same prop (`inner({ ...options, tone: options.tone ?? "flat" })`) only relays
// the value it was given, so it supplies nothing.
function* constructed(world: NativeWorld, graph: Graph, resolver: Resolver, props: readonly Prop[]): APIRequestGenerator<ReadonlySet<string>> {
  const unique = [...new Map(props.map((prop) => [prop.keys.join(","), prop])).values()];
  const references = yield* referencesOf(world, unique);
  // a write site names its key by where the graph recorded it, and a JSX attribute by the resolver, never by name text
  const keyed = yield* allOf(unique.map((prop) => resolver.handleKeysOf(prop.declarations)));
  const sites = unique.map((_, x) =>
    (keyed[x] ?? [])
      .flatMap((key) => graph.facts.roleSites.get(key) ?? [])
      .filter((site) => site.role === "write" && isProduction(site.file))
      .map((site) => writtenKeys(world, site)),
  );
  const attributes = sites.map((list) => list.flatMap(({ attributes: found }) => found));
  const placed = yield* placedDecls(
    resolver,
    attributes.flat().map(({ node }) => node),
  );
  let next = 0;
  const writtenOf = unique.map((prop, x) => [
    ...(sites[x] ?? []).flatMap(({ key }) => key ?? []),
    ...(attributes[x] ?? []).filter(() => (placed[next++] ?? []).some((decl) => prop.decls.includes(decl))),
  ]);
  const supplied = new Set<string>();
  for (const [x, prop] of unique.entries()) {
    const own = references[x] ?? [];
    const starts = Map.groupBy(
      own.map(({ node, file }) => ({ node, file, start: node.getStart(node.getSourceFile()) })),
      ({ file }) => file,
    );
    // A shorthand's value span is its own key: only another occurrence is a read.
    const relays = (made: Construction, key: Node): boolean =>
      (starts.get(made.file) ?? []).some(({ node, start }) => !sameNode(node, key) && start >= made.start && start < made.end);
    const supplies = ({ node, file }: Reference): boolean => {
      const made = isProduction(file) ? constructionAt(node, file) : null;
      return made !== null && !relays(made, node);
    };
    if (own.some(supplies) || (writtenOf[x] ?? []).some(supplies)) {
      supplied.add(prop.keys.join(","));
    }
  }
  return supplied;
}

function* noGroups(): ReturnType<NativeWorld["referencedSymbolsOf"]> {
  yield* [];
  return [];
}

const unsetProps = (callable: Callable, calls: Calls): readonly Prop[] =>
  calls.escapes > 0 || calls.production.length === 0
    ? []
    : callable.parameters.flatMap((parameter, index) =>
        parameter.rest || (parameter.optional && !calls.production.some((call) => passes(call, index)))
          ? []
          : parameter.props.filter((prop) => !calls.production.some((call) => setsProp(call, index, prop))),
      );

// The object literal a `const` holds, through parentheses and assertions; null for a `let`, a `var` or any other value.
function constantLiteral(declaration: Node | undefined): ObjectLiteralExpression | null {
  if (!(declaration !== undefined && isVariableDeclaration(declaration) && declaration.initializer !== undefined)) {
    return null;
  }
  const list = declaration.parent;
  if (!(isVariableDeclarationList(list) && hasFlag(list.flags, NodeFlags.Const))) {
    return null;
  }
  const value = unwrap(declaration.initializer);
  return isObjectLiteralExpression(value) ? value : null;
}

// The member names a property's value reads through a property access (`o.tone` in `tone: o.tone ?? "flat"`).
function readNames(property: ObjectLiteralElementLike): readonly Node[] {
  if (!isPropertyAssignment(property)) {
    return [];
  }
  const names: Node[] = [];
  const visit = (node: Node): boolean => {
    if (isPropertyAccessExpression(node)) {
      names.push(node.name);
    }
    return true;
  };
  walkNodes([property.initializer], visit);
  return names;
}

// The props a `const` object literal sets where a product call hands the constant by name to a callable, for every
// callable whose parameter carries the prop's declaration: `fuzzySearch(items, terms, SEARCH_OPTIONS)` sets `boost` on
// the options type `useFuzzySearch` shares. find-references does not reach an unannotated literal's keys, so the
// constant is read at the call, and the resolver places each of its keys on the members the constant's uses hand it to.
function* handedConstants(
  world: NativeWorld,
  resolver: Resolver,
  found: readonly Callable[],
  calls: readonly Calls[],
): APIRequestGenerator<ReadonlySet<string>> {
  const handed = found.flatMap((callable, at) =>
    (calls[at]?.production ?? []).flatMap((call) =>
      (call.arguments ?? []).flatMap((argument, index) => {
        const props = callable.parameters[index]?.props ?? [];
        return argument.named === null || props.length === 0 ? [] : [{ name: argument.named, props }];
      }),
    ),
  );
  const symbols = yield* symbolsAtOf(
    world,
    handed.map(({ name }) => name),
  );
  const declarations = yield* allOf(symbols.map((symbol) => (symbol?.declarations[0] === undefined ? noNode() : symbol.declarations[0].resolve.gen())));
  const sets = handed.map((_, at) =>
    (constantLiteral(declarations[at])?.properties ?? []).flatMap((property) => {
      const key = isSpreadAssignment(property) ? undefined : keyNode(property.name);
      return key === undefined ? [] : [{ key, reads: readNames(property) }];
    }),
  );
  const placed = yield* placedDecls(
    resolver,
    sets.flat().flatMap(({ key, reads }) => [key, ...reads]),
  );
  const supplied = new Set<string>();
  let next = 0;
  for (const [at, { props }] of handed.entries()) {
    const set = new Set<DeclKey>();
    for (const { reads } of sets[at] ?? []) {
      const keyed = placed[next] ?? [];
      const read = placed.slice(next + 1, next + 1 + reads.length).flat();
      next += 1 + reads.length;
      // a value that reads the member its own key sets relays what it was given (`{ ...o, tone: o.tone ?? "flat" }`)
      if (!keyed.some((decl) => read.includes(decl))) {
        for (const key of keyed) {
          set.add(key);
        }
      }
    }
    for (const prop of props.filter(({ decls }) => decls.some((key) => set.has(key)))) {
      supplied.add(prop.keys.join(","));
    }
  }
  return supplied;
}

function judge(callable: Callable, calls: Calls, supplied: ReadonlySet<string>): readonly UnwiredParam[] {
  if (calls.escapes > 0 || calls.production.length === 0) {
    return [];
  }
  const { key, file, line, home } = callable;
  const finding = (member: string, kind: ParamKind, literal: string | null, supplying: number): UnwiredParam => ({
    key: `${key}:${member}:${kind}`,
    file,
    line,
    home,
    member,
    kind,
    literal,
    calls: calls.production.length,
    tests: supplying,
  });
  return callable.parameters.flatMap((parameter, index): UnwiredParam[] => {
    if (parameter.rest) {
      return [];
    }
    if (parameter.optional && !calls.production.some((call) => passes(call, index))) {
      return [finding(parameter.name, "unsupplied", null, calls.tests.filter((call) => passes(call, index)).length)];
    }
    const literal = parameter.unit ? null : sameLiteral(calls.production, index);
    const same = literal === null ? [] : [finding(parameter.name, "same-literal", literal, 0)];
    const props = parameter.props
      .filter((prop) => !(calls.production.some((call) => setsProp(call, index, prop)) || supplied.has(prop.keys.join(","))))
      .map((prop) => finding(`${parameter.name}.${prop.name}`, "unsupplied-prop", null, calls.tests.filter((call) => setsProp(call, index, prop)).length));
    return [...same, ...props];
  });
}

/** Judge every product callable the graph declares against its calls in the session's merged program; `resolver` is
 *  the world's, made before the batch this runs in. */
export function* paramsPass(graph: Graph, world: NativeWorld, rows: ParamsLists, resolver: Resolver): APIRequestGenerator<ParamsReport> {
  const found = yield* callables(world, resolver, writtenCallables(graph, world));
  const calls = yield* callsOf(world, graph, resolver, found);
  const supplied = new Set([
    ...(yield* constructed(
      world,
      graph,
      resolver,
      found.flatMap((callable, at) => {
        const own = calls[at];
        return own === undefined ? [] : unsetProps(callable, own);
      }),
    )),
    ...(yield* handedConstants(world, resolver, found, calls)),
  ]);
  const findings = found.flatMap((callable, at) => {
    const own = calls[at];
    return own === undefined ? [] : judge(callable, own, supplied);
  });
  return { scanned: found.length, ...splitScan(findings, "params", rows), limits: PARAM_LIMITS };
}
