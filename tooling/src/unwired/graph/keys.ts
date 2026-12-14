// Keyed reads: `x[k]`, `T[K]`, `Pick<T, K>`, an arm selector's pattern, a lookup keyed by the enclosing function's
// parameter, a platform call or a `for…in` loop that reads every key of a value, and a published global's members read
// by name in script text.
//
// - `x[k]` takes the roles its position gives (roles.ts accessRoles: a store, a bump, a delete or a read) on each literal
//   `k` can be: a literal, a conditional of literals, or a key the checker types as literals (a template over a tuple's
//   members, a loop variable over one). A key that is the enclosing function's parameter names the keys its callers pass
//   (getSignatureUsage), through callers that hand their own parameter on; a caller that passes a wide value, or a
//   reference that is not a call, names every literal the parameter's own type allows, or the table whole for a wide
//   parameter, as any other computed key does. The key may sit at a member path off the parameter (`args.key`, or
//   `const { key } = args`); the walk steps that path into each caller's object literal or `const` literal. The memo
//   keys function, parameter and path, so two hand-offs through one caller keep their own keys.
// - A `keyof T` list asserted to a mutable string list (`fields as string[]`) needs T's constraint to keep a key, so the
//   member of a one-member constraint is a key use. A plain keyof use, another target, or a constraint with more
//   members, names none.
// - `T[K]`, `Pick`, `Omit`, `Extract` and `Exclude` name a member as a key, never as a data read.
// - A MiniSearch field option (library-names.ts MINISEARCH_FIELDS) reads each document member it names: MiniSearch
//   indexes, stores or keys by it. A literal in the option names a member of the index's document type. A key list our
//   own generic hands on from a parameter (`fields: args.fields as string[]`) names, through the same caller walk, the
//   literals each caller spells at that path, on the type argument the path's `keyof T` binds. A list the source does
//   not spell, typed `keyof T` and so every key, or a caller the walk cannot narrow, reads nothing. A literal option
//   of a generic index (`idField: "id"` on `MiniSearch<T>`) names a member of each type the same index's handed key
//   lists resolved to.
// - A function in a TanStack Form validator option form-core declares (library-names.ts FORM_VALIDATORS) hands its
//   result to form-core, which reads its `form` and `fields`: those members of each awaited return are read, through
//   our own option wrappers too. An option of ours that shares a validator's name reads nothing.
// - Script text (`page.evaluate(\`window.__orb.nav.go()\`)`) reads each member on the chain in the string's world;
//   a computed key after the chain reads the last type whole. Each such read is a dev-bridge door read (analyse.ts).
import type { CallExpression, Node, TypeNode } from "@typescript/native/ast";
import {
  isArrayLiteralExpression,
  isArrayTypeNode,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isExpression,
  isIdentifier,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedTypeNode,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isTemplateExpression,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  NodeFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol, Type } from "@typescript/native/sync";
import { IndexKind, SymbolFlags, TypeFlags } from "@typescript/native/sync";
import { constituents, hasFlag, isFunctionLike, propertyNamed, returnsOf, sameNode, symbolMemberName } from "../native.ts";
import type { Flows } from "./flows.ts";
import { FORM_CORE, FORM_NAME, FORM_RESULT_KEYS, FORM_VALIDATORS, libraryNames, MINISEARCH_FIELDS, MINISEARCH_PACKAGE } from "./library-names.ts";
import { tracing } from "./options.ts";
import { allOf, answer, symbolsAtOf, typedAtOf, typesAtOf, unwrap } from "./resolve.ts";
import type { Role } from "./roles.ts";
import type { FileSites, KeyedAccess, ScriptGlobalRead } from "./sites.ts";
import { keyLiterals } from "./sites.ts";
import type { GraphState } from "./state.ts";
import { isPrimitive, literalValues } from "./state.ts";
import type { TraceRequest } from "./values.ts";

/** One end of a key's hand-off: the literals its value spells, or null where the walk cannot narrow it (a wide value, a
 *  reference that is not a call, a cycle of callers); the call argument that ends the hand-off, and the member path from
 *  that argument to the key. Each reader picks its posture for a null end. */
interface KeyEnd {
  readonly names: readonly string[] | null;
  readonly anchor: Node | null;
  readonly path: readonly string[];
}
type CallerKeys = readonly KeyEnd[];
/** The end of a hand-off the walk cannot narrow. */
const WIDE: KeyEnd = { names: null, anchor: null, path: [] };

// A parameter the caller-keys walk asks about: a function's parameter at a member path off it, keyed for the memo.
interface KeysNode {
  readonly fn: Node;
  readonly index: number;
  readonly path: readonly string[];
  readonly memo: string;
}

// What one value hands the caller-keys walk: the ends it spells, and the parameters whose callers it hands on to.
interface KeysStep {
  readonly ends: CallerKeys;
  readonly next: readonly KeysNode[];
}

const WIDE_STEP: KeysStep = { ends: [WIDE], next: [] };

// The strongly connected sets of the graph `next` draws over `nodes` (Tarjan's walk), each set after every set it reaches.
function stronglyConnected(nodes: readonly string[], next: (node: string) => readonly string[]): readonly (readonly string[])[] {
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const sets: string[][] = [];
  // the set rooted at `node`: every node above it on the stack
  const close = (node: string): void => {
    const at = stack.lastIndexOf(node);
    const set = stack.splice(at);
    for (const member of set) {
      onStack.delete(member);
    }
    sets.push(set);
  };
  const visit = (node: string): void => {
    const at = order.size;
    order.set(node, at);
    low.set(node, at);
    stack.push(node);
    onStack.add(node);
    for (const target of next(node)) {
      if (!order.has(target)) {
        visit(target);
      }
      if (onStack.has(target)) {
        low.set(node, Math.min(low.get(node) ?? at, low.get(target) ?? at));
      }
    }
    if (low.get(node) === at) {
      close(node);
    }
  };
  for (const node of nodes) {
    if (!order.has(node)) {
      visit(node);
    }
  }
  return sets;
}

/** Where a key value comes from: the enclosing function's parameter, at a member path off it. */
interface ParameterPath {
  readonly fn: Node;
  readonly index: number;
  readonly path: readonly string[];
}

/** A table read through a key that is a function's parameter: resolved at the end of the build through the callers. */
interface ParameterKeyed {
  readonly table: Type;
  readonly fn: Node;
  readonly index: number;
  /** The member path off the parameter the key is: empty for the parameter itself. */
  readonly path: readonly string[];
  readonly file: string;
  /** The position of the keyed read. */
  readonly at: number;
  /** The literals the key's own type allows, or null for a wide key: a lookup the callers cannot narrow reads only these. */
  readonly allowed: readonly string[] | null;
  /** What the access does to each member its key names: its position's roles. */
  readonly roles: readonly Role[];
}

// Each ask once per role of the access it came from.
const byRole = <T extends { readonly roles: readonly Role[] }>(asks: readonly T[]): readonly (readonly [Role, readonly T[]])[] =>
  [
    ...Map.groupBy(
      asks.flatMap((ask) => ask.roles.map((role) => ({ role, ask }))),
      ({ role }) => role,
    ),
  ].map(([role, entries]) => [role, entries.map(({ ask }) => ask)]);

// A key typed as a symbol (`built[Symbol.asyncDispose]`) names the one member declared under that symbol, never every
// member of the table.
const symbolKey = (type: Type | undefined): boolean => type !== undefined && hasFlag(type.flags, TypeFlags.ESSymbolLike);

export class Keys {
  readonly #state: GraphState;
  readonly #parameterKeyed: ParameterKeyed[] = [];
  readonly #scriptReads: (ScriptGlobalRead & { readonly file: string })[] = [];
  readonly #memo = new Map<string, CallerKeys>();
  readonly #traced: { readonly request: TraceRequest; readonly roles: readonly Role[] }[] = [];

  constructor(state: GraphState) {
    this.#state = state;
  }

  /** A file's key uses, as a request generator so a caller settles every file's in one batch. */
  *fileOf(sites: FileSites, flows: Flows): APIRequestGenerator<void> {
    this.#scriptReads.push(...sites.scriptGlobalReads.map((read) => ({ ...read, file: sites.file })));
    for (const { key, at } of sites.armSelectorMembers) {
      this.#state.role(key, "key", sites.file, at);
    }
    yield* this.#elementKeysOf(sites);
    yield* this.#sinkReadsOf(sites, flows);
    yield* this.#formPathsOf(sites);
    yield* this.#keyTestsOf(sites);
    yield* this.#guardedReadsOf(sites);
    yield* this.#typeKeysOf(sites);
    yield* this.#reflectiveReadsOf(sites);
    yield* this.#logSpreadsOf(sites);
    yield* this.#keyofAssertionsOf(sites);
    yield* this.#fieldOptionsOf(sites);
    yield* this.#formValidatorsOf(sites);
  }

  // A key test's literal, or each literal its key's type can be, touches that member of the tested value as a key use. A
  // member typed the literal `true` is read too: the test sees the only value it holds (sites.ts `presenceFlag`).
  *#keyTestsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const receivers = yield* typedAtOf(state.world, sites.keyTests, ({ receiver }) => receiver);
    const computed = receivers.filter(({ item }) => item.keys === null);
    const typedKeys = yield* allOf(
      (yield* typesAtOf(
        state.world,
        computed.map(({ item }) => item.argument),
      )).map((type) => literalValues(type)),
    );
    const named = [
      ...receivers.flatMap(({ item: { keys, argument }, type }) => (keys ?? []).map((name) => ({ type, name, at: argument.pos }))),
      ...computed.flatMap(({ item: { argument }, type }, y) => (typedKeys[y] ?? []).map((name) => ({ type, name, at: argument.pos }))),
    ];
    const members = yield* state.slotMembersOf(named);
    for (const [y, { at }] of named.entries()) {
      const tested = members[y] ?? [];
      state.roleAll(tested, "key", sites.file, at);
      state.roleAll(
        tested.filter((key) => state.decls.get(key)?.presenceFlag === true),
        "read",
        sites.file,
        at,
      );
    }
  }

  // A type predicate's read of its guarded parameter takes its position's roles on the narrowed type's member (sites.ts
  // `#guardedRead`).
  *#guardedReadsOf(sites: FileSites): APIRequestGenerator<void> {
    const named = (yield* typedAtOf(this.#state.world, sites.guardedReads, ({ receiver }) => receiver)).flatMap(({ item: { keys, argument, roles }, type }) =>
      (keys ?? []).flatMap((name) => roles.map((role) => ({ type, name, at: argument.pos, role }))),
    );
    for (const [role, asks] of Map.groupBy(named, (ask) => ask.role)) {
      yield* this.#state.roleNamedOf(asks, role, sites.file);
    }
  }

  // `x[k]` takes its position's roles (roles.ts accessRoles) for each member its key names: a literal it can be, a literal
  // the checker types it as, the table whole for a wide key, or the one member a symbol key names.
  *#elementKeysOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const receivers = yield* typedAtOf(state.world, sites.elementKeys, ({ receiver }) => receiver);
    const named = receivers.flatMap(({ item: { keys, receiver, roles }, type }) =>
      keys === null ? [] : keys.map((name) => ({ type, name, at: receiver.pos, roles })),
    );
    const computed = receivers.flatMap(({ item: site, type }) => (site.keys === null ? [{ ...site, type }] : []));
    const parameters = yield* this.#parameterKeysOf(computed.map(({ argument }) => argument));
    const allKeyTypes = yield* typesAtOf(
      state.world,
      computed.map(({ argument }) => argument),
    );
    const allTypedKeys = yield* allOf(allKeyTypes.map((type) => literalValues(type)));
    const kept = computed.flatMap((site, y) => {
      const parameter = parameters[y];
      const keys = allTypedKeys[y] ?? null;
      if (parameter !== undefined) {
        this.#parameterKeyed.push({
          table: site.type,
          ...parameter,
          file: sites.file,
          at: site.receiver.pos,
          allowed: keys?.length === 0 ? null : keys,
          roles: site.roles,
        });
      }
      return parameter === undefined ? [{ site, keyType: allKeyTypes[y], keys }] : [];
    });
    const rest = kept.map(({ site }) => site);
    const keyTypes = kept.map(({ keyType }) => keyType);
    const typedKeys = kept.map(({ keys }) => keys);
    const typedNamed = rest.flatMap(({ type, receiver, roles }, z) => (typedKeys[z] ?? []).map((name) => ({ type, name, at: receiver.pos, roles })));
    for (const [role, asks] of byRole([...named, ...typedNamed])) {
      yield* state.roleNamedOf(asks, role, sites.file);
    }
    const whole = rest
      .filter(({ type }, z) => (typedKeys[z]?.length ?? 0) === 0 && !isPrimitive(type) && !symbolKey(keyTypes[z]))
      .map(({ type, receiver, roles }) => ({ type, at: receiver.pos, roles }));
    for (const [role, wholes] of byRole(whole)) {
      yield* state.roleWholeOf(wholes, role, sites.file);
    }
    const symbolic = rest.flatMap(({ type, receiver, roles }, z) => {
      const key = keyTypes[z];
      return key !== undefined && symbolKey(key) ? [{ type, key, at: receiver.pos, roles }] : [];
    });
    const keySymbols = yield* allOf(symbolic.map(({ key }) => key.getSymbol.gen()));
    const tableMembers = yield* allOf(symbolic.map(({ type }) => state.membersOf(type)));
    for (const [y, { at, roles }] of symbolic.entries()) {
      const symbol = keySymbols[y];
      const keyed = symbol === undefined ? [] : (tableMembers[y] ?? []).filter((member) => member.name === symbolMemberName(symbol));
      const decls = (yield* state.declarationsOf(keyed)).flat();
      for (const role of roles) {
        state.roleAll(decls, role, sites.file, at);
      }
    }
  }

  // `line["done"]` through a string-indexed type a typed value was handed into in this file: the access reaches that
  // value's members of the key's name, at any depth, with its position's roles (flows.ts holds the ruling).
  *#sinkReadsOf(sites: FileSites, flows: Flows): APIRequestGenerator<void> {
    const state = this.#state;
    const literal = [...sites.literalKeyReads, ...sites.elementKeys.filter(({ keys }) => keys !== null && keys.length > 0)];
    if (literal.length === 0) {
      return;
    }
    const receivers = yield* typedAtOf(state.world, literal, ({ receiver }) => receiver);
    const arms = yield* allOf(receivers.map(({ type }) => constituents(type)));
    const asks = receivers.flatMap(({ item: { keys, receiver, roles } }, y) => {
      const values = flows.sunkInto(
        sites.file,
        (arms[y] ?? []).map(({ id }) => id),
      );
      return values.flatMap((value) => (keys ?? []).map((name) => ({ value, name, at: receiver.pos, roles })));
    });
    const found = yield* allOf(asks.map(({ value, name }) => this.#namedAtAnyDepth(value, name)));
    const decls = yield* allOf(found.map((symbols) => state.declarationsOf(symbols)));
    for (const [y, { at, roles }] of asks.entries()) {
      for (const role of roles) {
        state.roleAll((decls[y] ?? []).flat(), role, sites.file, at);
      }
    }
    yield* this.#indexedTracesOf(receivers, sites.file);
  }

  // A literal key through a string-indexed type that declares no member of the key's name is kept for a value trace back
  // from the receiver (values.ts), asked once every call's arguments are known: the key reads the member only on the
  // origins of that value's own trace, so a same-named key on another value widened into the same type stays apart.
  *#indexedTracesOf(receivers: readonly { readonly item: KeyedAccess; readonly type: Type }[], file: string): APIRequestGenerator<void> {
    const state = this.#state;
    const { checker } = state.world;
    const asks = receivers.flatMap(({ item, type }) =>
      isExpression(item.receiver) ? (item.keys ?? []).map((name) => ({ item, type, name, node: item.receiver })) : [],
    );
    const open = yield* allOf(
      asks.map(function* ({ type, name }): APIRequestGenerator<boolean> {
        const bare = yield* checker.getNonNullableType.gen(type);
        return (yield* checker.getIndexTypeOfType.gen(bare, IndexKind.String)) !== undefined && (yield* propertyNamed(checker, bare, name)) === undefined;
      }),
    );
    for (const [y, { item, type, name, node }] of asks.entries()) {
      if (open[y] === true && isExpression(node)) {
        this.#traced.push({ request: { node, slot: type, missing: [name], file, site: item.receiver.pos, elements: 0 }, roles: item.roles });
      }
    }
  }

  // Each traced key read reads, with its position's roles, the member of its key's name on each origin its trace found.
  #settleTraces(flows: Flows): void {
    const state = this.#state;
    const traced = this.#traced.splice(0);
    const origins = flows.traceOrigins(traced.map(({ request }) => request));
    const asks = traced.flatMap(({ request, roles }, y) => (origins[y] ?? []).map((origin) => ({ origin, request, roles })));
    const { checker } = state.world;
    const members = state.batch(
      asks.map(function* ({ origin, request }): APIRequestGenerator<NativeSymbol | undefined> {
        return yield* propertyNamed(checker, yield* checker.getNonNullableType.gen(origin), request.missing[0] ?? "");
      }),
    );
    const keys = state.declarations(members);
    for (const [y, { request, roles }] of asks.entries()) {
      for (const role of roles) {
        state.roleAll(keys[y] ?? [], role, request.file, request.site);
      }
    }
  }

  // A TanStack Form field path, `form.setFieldValue("params.seed", v)`, `<form.Field name="title">` or a field bound by
  // a template over an index, `<form.AppField name={`items[${i}].title`}>`: each segment's member is written by a form
  // write method, read by any other path, and both read and written by a field component, which binds the member's
  // input (./resolve.ts {@link Resolver.formPath}).
  *#formPathsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const keys = [
      ...sites.keyArguments,
      ...sites.templatePaths,
      ...sites.jsxAttributes.flatMap(({ name, value }) => (name === FORM_NAME && value !== undefined ? [value] : [])),
    ].filter((key) => isStringLiteral(key) || isNoSubstitutionTemplateLiteral(key) || isTemplateExpression(key));
    const paths = yield* allOf(keys.map((key) => state.resolver.formPath(key)));
    for (const [y, key] of keys.entries()) {
      const path = paths[y];
      if (path !== null && path !== undefined) {
        const roles: readonly Role[] = path.binds ? ["read", "write"] : [path.role === "write" ? "write" : "read"];
        const decls = (yield* state.declarationsOf(path.members)).flat();
        for (const role of roles) {
          state.roleAll(decls, role, sites.file, key.pos);
        }
      }
    }
  }

  // The members named `name` a value holds, at any depth of the members the tree declares and of the lists' elements
  // among them: a parsed line's `message.calls[0].id` is as deep in the value as `message.content`.
  *#namedAtAnyDepth(start: Type, name: string): APIRequestGenerator<readonly NativeSymbol[]> {
    const state = this.#state;
    const { checker } = state.world;
    const found: NativeSymbol[] = [];
    const seen = new Set<number>();
    for (let level: readonly Type[] = [start]; level.length > 0; ) {
      const next: Type[] = [];
      for (const type of level.filter((candidate) => !(isPrimitive(candidate) || seen.has(candidate.id)))) {
        seen.add(type.id);
        const ours = (member: NativeSymbol): boolean => member.declarations.some((handle) => state.resolver.ours(handle));
        found.push(...(yield* state.resolver.named(type, name)).filter(ours));
        for (const member of (yield* state.membersOf(type)).filter(ours)) {
          next.push(yield* checker.getTypeOfSymbol.gen(member));
        }
        for (const arm of yield* constituents(type)) {
          if (arm.isTypeReference() && (yield* checker.isArrayLikeType.gen(arm))) {
            next.push(...(yield* checker.getTypeArguments.gen(arm)));
          }
        }
      }
      level = next;
    }
    return found;
  }

  // For each key expression that is the enclosing function's own parameter, or a member path off it (`args.key`, or a
  // binding destructured from it, `const { key } = args`), that function, the parameter's index and the path.
  *#parameterKeysOf(arguments_: readonly Node[]): APIRequestGenerator<readonly (ParameterPath | undefined)[]> {
    const state = this.#state;
    const roots = arguments_.map((argument) => accessRoot(unwrap(argument)));
    const identifiers = roots.map(({ root }) => (isIdentifier(root) ? root : undefined));
    const symbols = yield* symbolsAtOf(
      state.world,
      identifiers.flatMap((identifier) => (identifier === undefined ? [] : [identifier])),
    );
    let at = 0;
    const handles = identifiers.map((identifier) => (identifier === undefined ? undefined : symbols[at++]?.declarations[0]));
    const nodes = yield* allOf(handles.map((handle) => (handle === undefined ? answer(undefined) : handle.resolve.gen())));
    const out: (ParameterPath | undefined)[] = [];
    for (const [y, node] of nodes.entries()) {
      const steps = roots[y]?.steps ?? [];
      const destructured = node === undefined ? undefined : destructuredFrom(node);
      if (destructured !== undefined) {
        const [outer] = yield* this.#parameterKeysOf([destructured.source]);
        out.push(outer === undefined ? undefined : { ...outer, path: [...outer.path, destructured.key, ...steps] });
        continue;
      }
      out.push(
        node !== undefined && isParameterDeclaration(node) && isIdentifier(node.name) && isFunctionLike(node.parent)
          ? { fn: node.parent, index: parameterIndex(node.parent, node), path: steps }
          : undefined,
      );
    }
    return out;
  }

  // `Object.entries(x)`, `structuredClone(x)`: the platform reads every member of the value; `Object.keys(x)` and
  // `for (k in x)` use each member's name. A callee the tree declares is our own function.
  *#reflectiveReadsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const callees = yield* symbolsAtOf(
      state.world,
      sites.reflectiveReads.flatMap(({ callee }) => (callee === null ? [] : [callee])),
    );
    let at = 0;
    const platform = sites.reflectiveReads.filter(({ callee }) => {
      if (callee === null) {
        return true;
      }
      const symbol = callees[at++];
      return symbol !== undefined && !symbol.declarations.some((handle) => state.resolver.ours(handle));
    });
    const values = yield* typedAtOf(state.world, platform, ({ value }) => value);
    for (const role of ["read", "key"] as const) {
      const taken = values.filter(({ item }) => item.role === role);
      yield* state.roleWholeOf(
        taken.map(({ item: { value }, type }) => ({ type, at: value.pos })),
        role,
        sites.file,
      );
    }
  }

  // `log.warn({ err, ...scope }, msg)`: a log call that spreads a scope object built for that line reads each of its
  // fields (D360). A spread is built for the line when it calls one of our builders, or is a parameter every caller fills
  // with a fresh literal or a builder call. A fresh literal is one whose every spread is built for the line in turn, so
  // `({ ...row })` returned by a helper or handed to a parameter still dumps the row. Any other spread, such as a row
  // or a variable, rides the line whole.
  *#logSpreadsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    // every spread is judged together: in turn, a file's rounds would grow with its log lines
    const judged = yield* allOf(sites.logSpreads.map((spread) => this.#builtForLineOf(spread, new Set())));
    const built = sites.logSpreads.filter((_, at) => judged[at] === true);
    const types = yield* typesAtOf(state.world, built);
    yield* state.roleWholeOf(
      built.flatMap((spread, y) => (types[y] === undefined ? [] : [{ type: types[y], at: spread.pos }])),
      "read",
      sites.file,
    );
  }

  // `visiting` holds the builders and parameters on the current chain: a recursive builder or a parameter a caller
  // fills with its own spread proves nothing built, so a revisit answers false.
  *#builtForLineOf(spread: Node, visiting: Set<string>): APIRequestGenerator<boolean> {
    const at = unwrap(spread);
    if (isCallExpression(at)) {
      return yield* this.#builderOf(at, visiting);
    }
    if (isObjectLiteralExpression(at)) {
      return yield* this.#freshLiteralOf(at, visiting);
    }
    const [parameter] = yield* this.#parameterKeysOf([at]);
    if (parameter === undefined || parameter.path.length > 0) {
      return false;
    }
    const declared = `${this.#state.resolver.keyOf(parameter.fn)}:${String(parameter.index)}`;
    if (visiting.has(declared)) {
      return false;
    }
    visiting.add(declared);
    const handed = yield* this.#callerArgumentsOf(parameter.fn, parameter.index);
    // a caller that forwards its own parameter or variable hands a value built elsewhere
    let built = handed !== null;
    for (const argument of handed ?? []) {
      const value = unwrap(argument);
      if (!((isObjectLiteralExpression(value) || isCallExpression(value)) && (yield* this.#builtForLineOf(value, visiting)))) {
        built = false;
        break;
      }
    }
    visiting.delete(declared);
    return built;
  }

  // An object literal, or a conditional whose every branch is one, whose every spread is built for the line.
  *#freshLiteralOf(node: Node, visiting: Set<string>): APIRequestGenerator<boolean> {
    const at = unwrap(node);
    if (isConditionalExpression(at)) {
      return (yield* this.#freshLiteralOf(at.whenTrue, visiting)) && (yield* this.#freshLiteralOf(at.whenFalse, visiting));
    }
    if (!isObjectLiteralExpression(at)) {
      return false;
    }
    for (const property of at.properties) {
      if (isSpreadAssignment(property) && !(yield* this.#builtForLineOf(property.expression, visiting))) {
        return false;
      }
    }
    return true;
  }

  // A call of one of our functions whose every return is a fresh literal: a scope object built for the line.
  *#builderOf(call: CallExpression, visiting: Set<string>): APIRequestGenerator<boolean> {
    const state = this.#state;
    const callee = unwrap(call.expression);
    const [symbol] = yield* symbolsAtOf(state.world, [isPropertyAccessExpression(callee) ? callee.name : callee]);
    const [handle] = symbol?.declarations ?? [];
    if (handle === undefined || !state.resolver.ours(handle)) {
      return false;
    }
    const declaration = yield* handle.resolve.gen();
    const fn = declaration !== undefined && isVariableDeclaration(declaration) ? declaration.initializer : declaration;
    if (fn === undefined) {
      return false;
    }
    const key = state.resolver.keyOf(fn);
    if (visiting.has(key)) {
      return false;
    }
    visiting.add(key);
    const returned = returnsOf(unwrap(fn));
    let built = returned.length > 0;
    for (const value of returned) {
      if (!(yield* this.#freshLiteralOf(value, visiting))) {
        built = false;
        break;
      }
    }
    visiting.delete(key);
    return built;
  }

  // The argument each call of a function passes at `index`, or null when a reference is not a call or a call passes none.
  *#callerArgumentsOf(fn: Node, index: number): APIRequestGenerator<readonly Node[] | null> {
    const usages = yield* this.#state.world.callUsagesOf(fn);
    const handed: Node[] = [];
    for (const { call } of usages) {
      const argument = argumentAt(call, index);
      if (argument === undefined) {
        return null;
      }
      handed.push(argument);
    }
    return handed.length === 0 ? null : handed;
  }

  // `fields as string[]` over `readonly (keyof T & string)[]`: a readonly list asserts to a mutable one only when the two
  // compare, and an empty key set compares with no string list, so a constraint's lone member is a key use there. A
  // readonly or wider target compares with an empty key set too, and keys nothing.
  *#keyofAssertionsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const lists = sites.assertions.filter(({ type }) => isMutableStringList(type));
    const operands = yield* typesAtOf(
      state.world,
      lists.map(({ expression }) => expression),
    );
    const lone = yield* allOf(operands.map((type) => this.#loneKeyofMembers(type)));
    const decls = yield* allOf(lone.map((symbols) => state.declarationsOf(symbols)));
    for (const [y, assertion] of lists.entries()) {
      state.roleAll((decls[y] ?? []).flat(), "key", sites.file, assertion.pos);
    }
  }

  // `new MiniSearch<Doc>({ fields: ["body"], idField: "name" })` reads Doc's members the option names; a key list handed
  // on from a parameter reads what each caller that ends the hand-off names (the header's ruling).
  *#fieldOptionsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const library = libraryNames(state.world);
    const options = sites.literalProperties.filter(
      ({ name, property, value }) => value !== undefined && MINISEARCH_FIELDS.has(name) && library.declaredBy(property.name, MINISEARCH_PACKAGE),
    );
    for (const [optionsLiteral, group] of Map.groupBy(options, (option) => option.literal)) {
      const index = optionsLiteral.parent;
      const document = isNewExpression(index) ? yield* this.#typeArgument((yield* typesAtOf(state.world, [index]))[0], 0) : undefined;
      const spelled = group.flatMap(({ value, at }) => {
        const names = value === undefined ? null : spelledKeys(unwrap(value));
        return names === null ? [] : [{ names, at }];
      });
      const handed = (yield* allOf(
        group.map(({ value }) => (value === undefined || spelledKeys(unwrap(value)) !== null ? answer([]) : this.#handedFieldReadsOf(value))),
      )).flat();
      yield* state.roleNamedOf(handed, "read", sites.file);
      // a generic index's document is each type its handed key lists resolved to at their callers
      const documents = document === undefined || document.isTypeParameter() ? [...new Map(handed.map(({ type }) => [type.id, type])).values()] : [document];
      yield* state.roleNamedOf(
        spelled.flatMap(({ names, at }) => documents.flatMap((type) => names.map((name) => ({ type, name, at })))),
        "read",
        sites.file,
      );
    }
  }

  // A validator in a TanStack Form validator option form-core declares hands its result to form-core, which reads its
  // `form` and `fields` (library-names.ts FORM_RESULT_KEYS): those members of each awaited return are read. An option of
  // ours that shares the name hands its result to nothing that reads it.
  *#formValidatorsOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const named = sites.literalProperties.flatMap(({ literal, name, value, at }) =>
      value !== undefined && FORM_VALIDATORS.has(name) ? [{ literal, name, value, at }] : [],
    );
    if (named.length === 0) {
      return;
    }
    const declared = yield* allOf(named.map(({ literal, name }) => this.#formCoreOption(literal, name)));
    const validators = named.filter((_, at) => declared[at] === true);
    const returns = yield* allOf(
      (yield* typesAtOf(
        state.world,
        validators.map(({ value }) => value),
      )).map((type) => this.#awaitedObjectReturns(type)),
    );
    yield* state.roleNamedOf(
      validators.flatMap(({ at }, y) => (returns[y] ?? []).flatMap((type) => FORM_RESULT_KEYS.map((name) => ({ type, name, at })))),
      "read",
      sites.file,
    );
  }

  // Whether the literal's contextual type takes the option of this name from form-core's own declaration.
  *#formCoreOption(literal: Node, name: string): APIRequestGenerator<boolean> {
    const { world } = this.#state;
    const contextual = isExpression(literal) ? yield* world.checker.getContextualType.gen(literal) : undefined;
    const option = contextual === undefined ? undefined : yield* propertyNamed(world.checker, yield* world.checker.getNonNullableType.gen(contextual), name);
    const declarations = option?.declarations ?? [];
    for (const handle of declarations) {
      if ((yield* world.packageOf(handle)) !== FORM_CORE) {
        return false;
      }
    }
    return declarations.length > 0;
  }

  // The object arms of what each call of a function type returns, awaited.
  *#awaitedObjectReturns(type: Type): APIRequestGenerator<readonly Type[]> {
    const { checker } = this.#state.world;
    const out: Type[] = [];
    for (const signature of yield* type.getCallSignatures.gen()) {
      const returned = yield* signature.getReturnType.gen();
      const awaited = (yield* checker.getAwaitedType.gen(returned)) ?? returned;
      out.push(...(yield* constituents(awaited)).filter((arm) => !(hasFlag(arm.flags, TypeFlags.Undefined) || hasFlag(arm.flags, TypeFlags.Null))));
    }
    return out;
  }

  // The members a key list handed on from a parameter names: each caller end's literals, on the type argument its
  // anchor's contextual type binds to the `keyof T` the path's last member is declared with. A hand-off the walk cannot
  // narrow reads nothing.
  *#handedFieldReadsOf(value: Node): APIRequestGenerator<readonly { readonly type: Type; readonly name: string; readonly at: number }[]> {
    const step = yield* this.#argumentStepOf(value, [], { anchor: value, path: [] });
    const handed = yield* this.#keysWalkOf(step.next);
    const ends = [...step.ends, ...handed.flat()].filter((end) => end.names !== null && end.anchor !== null);
    const documents = yield* allOf(ends.map(({ anchor, path }) => (anchor === null ? answer(undefined) : this.#documentAt(anchor, path))));
    return ends.flatMap(({ names }, y) => {
      const document = documents[y];
      return document === undefined ? [] : (names ?? []).map((name) => ({ type: document, name, at: value.pos }));
    });
  }

  // The type argument a key list's slot binds: the anchor's contextual type, down the path to the last member's holder,
  // whose `keyof T` declaration picks the argument.
  *#documentAt(anchor: Node, path: readonly string[]): APIRequestGenerator<Type | undefined> {
    const last = path.at(-1);
    if (last === undefined || !isExpression(anchor)) {
      return undefined;
    }
    const parent = yield* this.#typeAtPath(yield* this.#state.world.checker.getContextualType.gen(anchor), path.slice(0, -1));
    const [member] = parent === undefined ? [] : yield* this.#state.resolver.named(parent, last);
    const [handle] = member?.declarations ?? [];
    const declaration = handle === undefined ? undefined : yield* handle.resolve.gen();
    const index = declaration === undefined ? undefined : keyofParameterIndex(declaration);
    return index === undefined ? undefined : yield* this.#typeArgument(parent, index);
  }

  // A type's member type at the end of a member path, or undefined where the path leaves its members.
  *#typeAtPath(start: Type | undefined, path: readonly string[]): APIRequestGenerator<Type | undefined> {
    let at = start;
    for (const step of path) {
      const [member] = at === undefined ? [] : yield* this.#state.resolver.named(at, step);
      at = member === undefined ? undefined : yield* this.#state.world.checker.getTypeOfSymbol.gen(member);
    }
    return at;
  }

  // A generic type reference's type argument at an index.
  *#typeArgument(type: Type | undefined, index: number): APIRequestGenerator<Type | undefined> {
    return type?.isTypeReference() === true ? (yield* this.#state.world.checker.getTypeArguments.gen(type))[index] : undefined;
  }

  // The lone constraint member of each type parameter T a `keyof T` in the type (or its list's element) spells.
  *#loneKeyofMembers(type: Type): APIRequestGenerator<readonly NativeSymbol[]> {
    const { checker } = this.#state.world;
    const element = (yield* checker.isArrayLikeType.gen(type)) ? ((yield* type.getNumberIndexType.gen()) ?? type) : type;
    const parts = element.isUnionType() || element.isIntersectionType() ? yield* element.getTypes.gen() : [element];
    const out: NativeSymbol[] = [];
    for (const part of parts.filter((candidate) => candidate.isIndexType())) {
      const target = yield* part.getTarget.gen();
      const constraint = target.isTypeParameter() ? yield* target.getConstraint.gen() : undefined;
      const members = constraint === undefined ? [] : yield* this.#state.membersOf(constraint);
      if (members.length === 1) {
        out.push(...members);
      }
    }
    return out;
  }

  *#typeKeysOf(sites: FileSites): APIRequestGenerator<void> {
    const state = this.#state;
    const objects = yield* typedAtOf(state.world, sites.indexedKeys, ({ object }) => object);
    const named = objects.flatMap(({ item: { keys, object }, type }) => keys.map((name) => ({ type, name, at: object.pos })));
    yield* state.roleNamedOf(named, "key", sites.file);
    // a generic or union key reads T as a dispatch table, every member keyed
    const whole = objects.flatMap(({ item: { keys, index, object }, type }) =>
      keys.length === 0 && index.kind !== SyntaxKind.NumberKeyword && index.kind !== SyntaxKind.LiteralType && !isPrimitive(type)
        ? [{ type, at: object.pos }]
        : [],
    );
    yield* state.roleWholeOf(whole, "key", sites.file);
    const picked = (yield* typedAtOf(state.world, sites.pickKeys, ({ target }) => target)).flatMap(({ item: { keys, target }, type }) =>
      keys.map((name) => ({ type, name, at: target.pos })),
    );
    yield* state.roleNamedOf(picked, "key", sites.file);
  }

  /** Settle the parameter-keyed lookups and the script reads, once every file is walked. */
  finish(flows: Flows): void {
    const state = this.#state;
    const keyed = this.#parameterKeyed;
    // every keyed parameter's callers are walked together, then every lookup's roles are written in one batch
    const [ends] = state.batch([this.#keysWalkOf(keyed.map(({ fn, index, path }) => this.#keysNode(fn, index, path)))]);
    state.batch(keyed.map((entry, at) => this.#keyedRolesOf(entry, ends?.[at] ?? [WIDE])));
    this.#scriptGlobals(flows);
    this.#settleTraces(flows);
  }

  // A parameter-keyed lookup's roles: the members its callers' keys name, else what the key's own literal type allows,
  // else the table whole.
  *#keyedRolesOf(keyed: ParameterKeyed, ends: CallerKeys): APIRequestGenerator<void> {
    const state = this.#state;
    const whole = ends.some((end) => end.names === null);
    const names = whole ? keyed.allowed : [...new Set(ends.flatMap((end) => end.names ?? []))];
    if (whole) {
      this.#traceUnnarrowed(keyed);
    }
    state.count(names === null ? "parameter-keyed lookups read whole" : "parameter-keyed lookups narrowed");
    for (const role of keyed.roles) {
      if (names === null) {
        yield* state.roleWholeOf([{ type: keyed.table, at: keyed.at }], role, keyed.file);
      } else {
        yield* state.roleNamedOf(
          names.map((name) => ({ type: keyed.table, name, at: keyed.at })),
          role,
          keyed.file,
        );
      }
    }
  }

  // `--trace=param-key`: a lookup its callers could not narrow, at the function that keys it, with what it reads instead.
  #traceUnnarrowed(keyed: ParameterKeyed): void {
    const state = this.#state;
    const trace = tracing(state.session.options, "param-key");
    const source = keyed.fn.getSourceFile();
    const file = state.world.fileOfSource(source);
    if (trace === undefined || !(trace.file === null || file.startsWith(trace.file))) {
      return;
    }
    // An arrow or function expression is named by the variable that holds it.
    const holder = isVariableDeclaration(keyed.fn.parent) ? keyed.fn.parent : keyed.fn;
    const name = state.decls.get(state.resolver.keyOf(holder))?.name ?? "(anonymous)";
    const line = source.getLineAndCharacterOfPosition(keyed.fn.getStart(source)).line + 1;
    const reads = keyed.allowed === null ? "its table whole" : `what its key type names: ${keyed.allowed.join(", ")}`;
    state.session.log(`trace param-key ${file}:${String(line)} ${name} keyed by parameter ${String(keyed.index)} reads ${reads}`);
  }

  #keysNode(fn: Node, index: number, path: readonly string[]): KeysNode {
    return { fn, index, path, memo: `${this.#state.resolver.keyOf(fn)}:${String(index)}:${path.join(".")}` };
  }

  // The caller keys of each root. The walk first gathers every parameter the roots' callers hand on to, a level of asks
  // at a time, then settles them all at once (`#settleKeys`): the memo holds only whole answers, one per parameter.
  *#keysWalkOf(roots: readonly KeysNode[]): APIRequestGenerator<CallerKeys[]> {
    const steps = new Map<string, KeysStep>();
    const fresh = (nodes: readonly KeysNode[]): readonly KeysNode[] => [
      ...new Map(nodes.filter(({ memo }) => !(this.#memo.has(memo) || steps.has(memo))).map((node) => [node.memo, node])).values(),
    ];
    for (let level = fresh(roots); level.length > 0; ) {
      const found = yield* allOf(level.map((node) => this.#callerStepOf(node)));
      for (const [at, node] of level.entries()) {
        steps.set(node.memo, found[at] ?? WIDE_STEP);
      }
      level = fresh(found.flatMap(({ next }) => next));
    }
    this.#settleKeys(steps);
    return roots.map(({ memo }) => this.#memo.get(memo) ?? [WIDE]);
  }

  // Each gathered parameter's keys: every end its callers spell, and every end of the parameters they hand on to. The
  // parameters that hand on to each other in a cycle share one answer, with a wide end, as a walk that comes back to a
  // parameter still being asked cannot narrow it: one answer per strongly connected set, so a dense cycle of wrappers
  // costs its calls, never its paths, and the answer is the same whichever parameter was asked first.
  #settleKeys(steps: ReadonlyMap<string, KeysStep>): void {
    const open = (memo: string): readonly string[] =>
      (steps.get(memo)?.next ?? []).map((next) => next.memo).filter((next) => steps.has(next) && !this.#memo.has(next));
    for (const members of stronglyConnected(
      [...steps.keys()].filter((memo) => !this.#memo.has(memo)),
      open,
    )) {
      const inSet = new Set(members);
      const cyclic = members.length > 1 || members.some((memo) => open(memo).includes(memo));
      const keys = new Set<KeyEnd>(cyclic ? [WIDE] : []);
      for (const member of members) {
        const step = steps.get(member) ?? WIDE_STEP;
        const handed = step.next.filter((next) => !inSet.has(next.memo)).flatMap((next) => this.#memo.get(next.memo) ?? [WIDE]);
        for (const end of [...step.ends, ...handed]) {
          keys.add(end);
        }
      }
      for (const member of members) {
        this.#memo.set(member, [...keys]);
      }
    }
  }

  *#callerStepOf({ fn, index, path }: KeysNode): APIRequestGenerator<KeysStep> {
    const usages = yield* this.#state.world.callUsagesOf(fn);
    const calls = usages.map(({ call }) => call);
    if (calls.length === 0 || calls.some((call) => call === undefined)) {
      return WIDE_STEP;
    }
    const steps = yield* allOf(
      calls.map((call) => {
        const argument = argumentAt(call, index);
        return argument === undefined ? answer(WIDE_STEP) : this.#argumentStepOf(argument, path, { anchor: argument, path });
      }),
    );
    return { ends: steps.flatMap(({ ends }) => ends), next: steps.flatMap(({ next }) => next) };
  }

  // The keys a value spells at a member path: a parameter's hands the walk to its callers, an object literal or a
  // `const`'s literal initializer steps down the path, and at the path's end the literals it spells, or for a single key
  // the literals its type allows. A key list the source does not spell is wide: its declared type names every key.
  *#argumentStepOf(
    argument: Node,
    path: readonly string[],
    anchor: { readonly anchor: Node; readonly path: readonly string[] },
  ): APIRequestGenerator<KeysStep> {
    const state = this.#state;
    const at = unwrap(argument);
    const [parameter] = yield* this.#parameterKeysOf([at]);
    if (parameter !== undefined) {
      return { ends: [], next: [this.#keysNode(parameter.fn, parameter.index, [...parameter.path, ...path])] };
    }
    const initializer = yield* this.#constInitializerOf(at);
    if (initializer !== undefined) {
      return yield* this.#argumentStepOf(initializer, path, anchor);
    }
    const [step, ...rest] = path;
    if (step !== undefined) {
      const held = propertyValue(at, step);
      return held === undefined ? WIDE_STEP : yield* this.#argumentStepOf(held, rest, anchor);
    }
    const literals = spelledKeys(at);
    if (literals !== null) {
      return { ends: [{ ...anchor, names: literals }], next: [] };
    }
    const typed = isArrayLiteralExpression(at) ? null : yield* literalValues((yield* typesAtOf(state.world, [at]))[0]);
    return typed === null ? WIDE_STEP : { ends: [{ ...anchor, names: typed }], next: [] };
  }

  // The literal initializer of a `const` an identifier names, or undefined for any other value.
  *#constInitializerOf(node: Node): APIRequestGenerator<Node | undefined> {
    if (!isIdentifier(node)) {
      return undefined;
    }
    const [symbol] = yield* symbolsAtOf(this.#state.world, [node]);
    const [handle] = symbol?.declarations ?? [];
    const declaration = handle === undefined ? undefined : yield* handle.resolve.gen();
    const list = declaration?.parent;
    const initializer = declaration !== undefined && isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    const literal = initializer === undefined ? undefined : unwrap(initializer);
    return list !== undefined && isVariableDeclarationList(list) && hasFlag(list.flags, NodeFlags.Const) && literal !== undefined && isLiteralKeyValue(literal)
      ? literal
      : undefined;
  }

  #scriptGlobals(flows: Flows): void {
    const state = this.#state;
    const { checker } = state.world;
    const [anchor] = state.world.files;
    if (anchor === undefined || this.#scriptReads.length === 0) {
      return;
    }
    const names = [...new Set(this.#scriptReads.map(({ global }) => global))];
    const symbols = state.batch(names.map((name) => checker.resolveName.gen(name, SymbolFlags.Value, anchor, false)));
    const ours = names.flatMap((name, at) => {
      const symbol = symbols[at];
      return symbol?.declarations.some((handle) => state.resolver.ours(handle)) === true ? [{ name, symbol }] : [];
    });
    const types = state.slotTypes(state.batch(ours.map(({ symbol }) => checker.getTypeOfSymbol.gen(symbol))));
    const typeOf = new Map(ours.map(({ name }, at) => [name, types[at]]));
    // every read steps down its chain together, a round per step for the whole tree, and every dynamic read's members
    // settle in one batch after
    const reads = this.#scriptReads;
    const ends = state.batch(reads.map((read) => this.#readChainOf(typeOf.get(read.global), read)));
    const dynamic = reads.flatMap((read, at) => {
      const end = ends[at];
      return end !== undefined && read.dynamic ? [{ read, end }] : [];
    });
    state.batch(
      dynamic.map(function* ({ read, end }): APIRequestGenerator<void> {
        // the key can name any member, and the reader calls what it finds, so every member below the end is read
        const below = yield* flows.deepMembersOf(end, true);
        state.roleAll(below, "read", read.file, read.at);
        state.doorRead(below, read.file);
        yield* state.roleWholeOf([{ type: end, at: read.at }], "read", read.file);
        state.doorRead((yield* state.memberDeclarationsOf([end])).flat(), read.file);
      }),
    );
  }

  // Read each named member on a chain; the type the chain ends at, or undefined where it leaves the types.
  *#readChainOf(start: Type | undefined, read: ScriptGlobalRead & { readonly file: string }): APIRequestGenerator<Type | undefined> {
    const state = this.#state;
    let at = start;
    for (const step of read.chain) {
      if (at === undefined) {
        return undefined;
      }
      const members = yield* state.resolver.named(at, step);
      const stepped = (yield* state.declarationsOf(members)).flat();
      state.roleAll(stepped, "read", read.file, read.at);
      state.doorRead(stepped, read.file);
      at = yield* this.#stepTypeOf(members[0]);
    }
    return at;
  }

  // A member's type, through a call to what the call returns (awaited), with undefined and null removed.
  *#stepTypeOf(member: NativeSymbol | undefined): APIRequestGenerator<Type | undefined> {
    const state = this.#state;
    const { checker } = state.world;
    if (member === undefined) {
      return undefined;
    }
    const type = yield* checker.getTypeOfSymbol.gen(member);
    const [signature] = yield* type.getCallSignatures.gen();
    const returned = signature === undefined ? undefined : yield* signature.getReturnType.gen();
    const resolved = returned === undefined ? type : ((yield* checker.getAwaitedType.gen(returned)) ?? returned);
    const [slot] = yield* state.slotTypesOf([resolved]);
    return slot;
  }
}

// A value through its parentheses and assertions (resolve.ts unwrap): `fields as string[]` hands on `fields`.

// A member access chain's root and the member names down it: `args.options.fields` gives `args` and its path.
function accessRoot(node: Node): { readonly root: Node; readonly steps: readonly string[] } {
  const steps: string[] = [];
  let at = node;
  while (isPropertyAccessExpression(at)) {
    steps.unshift(at.name.text);
    at = unwrap(at.expression);
  }
  return { root: at, steps };
}

// A value whose keys the source spells: a key literal, a list of them, or an object literal holding them.
const isLiteralKeyValue = (node: Node): boolean => isObjectLiteralExpression(node) || isArrayLiteralExpression(node) || keyLiterals(node) !== null;

// The names a literal value spells: one string, or a list of them.
function spelledKeys(value: Node): readonly string[] | null {
  if (!isArrayLiteralExpression(value)) {
    return keyLiterals(value);
  }
  const out: string[] = [];
  for (const element of value.elements) {
    const literals = keyLiterals(element);
    if (literals === null) {
      return null;
    }
    out.push(...literals);
  }
  return out;
}

// The value a binding destructures a named key from: `const { fields } = args` gives `args` and `fields`.
function destructuredFrom(declaration: Node): { readonly source: Node; readonly key: string } | undefined {
  if (!(isBindingElement(declaration) && isObjectBindingPattern(declaration.parent))) {
    return undefined;
  }
  const holder = declaration.parent.parent;
  const key = declaration.propertyName ?? declaration.name;
  return isVariableDeclaration(holder) && holder.initializer !== undefined && key !== undefined && isIdentifier(key)
    ? { source: unwrap(holder.initializer), key: key.text }
    : undefined;
}

// The value an object literal holds under a name.
function propertyValue(literal: Node, name: string): Node | undefined {
  if (!isObjectLiteralExpression(literal)) {
    return undefined;
  }
  for (const property of literal.properties) {
    if (isPropertyAssignment(property) && isIdentifier(property.name) && property.name.text === name) {
      return property.initializer;
    }
    if (isShorthandPropertyAssignment(property) && isIdentifier(property.name) && property.name.text === name) {
      return property.name;
    }
  }
  return undefined;
}

// The index, among its interface's type parameters, of the T a member declared as a list of `keyof T` keys.
function keyofParameterIndex(declaration: Node): number | undefined {
  if (!(isPropertySignatureDeclaration(declaration) && isInterfaceDeclaration(declaration.parent))) {
    return undefined;
  }
  const operand = declaration.type === undefined ? undefined : keyofOperand(declaration.type);
  const name = operand !== undefined && isTypeReferenceNode(operand) && isIdentifier(operand.typeName) ? operand.typeName.text : undefined;
  const index = (declaration.parent.typeParameters ?? []).findIndex((parameter) => parameter.name.text === name);
  return index < 0 ? undefined : index;
}

// The operand of the `keyof` a key type spells, through a list, `readonly`, parentheses and an intersection or union.
function keyofOperand(type: TypeNode): TypeNode | undefined {
  if (isTypeOperatorNode(type)) {
    return type.operator === SyntaxKind.KeyOfKeyword ? type.type : keyofOperand(type.type);
  }
  if (isArrayTypeNode(type)) {
    return keyofOperand(type.elementType);
  }
  if (isParenthesizedTypeNode(type)) {
    return keyofOperand(type.type);
  }
  if (isIntersectionTypeNode(type) || isUnionTypeNode(type)) {
    return type.types.map(keyofOperand).find((operand) => operand !== undefined);
  }
  return undefined;
}

// `string[]`: the mutable string list an assertion of a readonly key list must compare with.
const isMutableStringList = (type: TypeNode): boolean => isArrayTypeNode(type) && type.elementType.kind === SyntaxKind.StringKeyword;

const argumentAt = (call: Node | undefined, index: number): Node | undefined =>
  call !== undefined && (isCallExpression(call) || isNewExpression(call)) ? call.arguments?.[index] : undefined;

function parameterIndex(fn: Node, parameter: Node): number {
  let found = -1;
  let at = 0;
  fn.forEachChild((child) => {
    if (isParameterDeclaration(child)) {
      if (sameNode(child, parameter)) {
        found = at;
      }
      at++;
    }
  });
  return found;
}
