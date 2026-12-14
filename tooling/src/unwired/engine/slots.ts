// Writes into slots: each property of a written object literal or JSX attribute list fills the slot member it names,
// resolved through the origin walk when the slot is mapped (`VariantProps`, `Partial`); a member that is a variant axis
// takes the written value (./variants.ts).
//
// - A mapped property names its source member's declaration; it carries that member's data only when the source type
//   fits it (`Partial`, `Readonly`, `Pick`). A mapping that changes the type (`{ [F in keyof V]: Schema<V[F]> }`) fills
//   a table keyed by the member: a key use of it, not a write. A mapping the checker gives no declarations (its keys an
//   alias of `keyof R`) whose template never names its key keys a table by the member the origin walk names, when that
//   member's type does not fit the template; one that fits may carry the member's value on, so it writes it.
// - A zod schema's inferred type maps each shape key's schema to the value it parses, so a mapped member whose source is a
//   shape key is that field itself: a literal typed by `z.infer` or `z.input` writes the key, as a read through it reads.
// - A literal handed to a generic parameter `T` has only itself as its slot; when a sibling argument is a function
//   taking that `T` (`variantProps(recipe, selection)`), the sibling's first parameter is the real slot.
// - A key fills the member of its literal's own slot, never the member a spread beside it copies from: `{ ...row, at: iso }`
//   handed to a wire shape writes the wire's `at`, not the row's. Only a key the slot declares no member for (a generic
//   call infers the slot from the literal itself, `run<R>({ req: { ...req, accounting } })`) fills the spread source's.
// - A literal no slot types writes its own keys, so a flow from the slot it is handed into carries the writes.
// - A computed key (`{ [KEY]: v }`) writes the member its key's type names, as a literal key of that text would: the
//   syntactic walk cannot name it, and find-references never links it, so the census cannot see a miss here.
// - A literal a zod schema validates (`schema.parse({ … })`) is typed by the schema's input: parse takes the values its
//   keys hold, so each key writes the schema key of its name, and a key the literal lacks stays unwritten. A literal
//   nested as a key's value or a list element fills that key's input the same way, and a value spread into one writes
//   each input key it holds a member of.
// - A key beside a spread writes its member, but the literal copies the spread value: it builds no home
//   (state.ts `copyOnlyWrites`).
// - A value forwarded from a bare parameter (`(lv: 2 | 1) => t({ level: lv })`) names no member to forward from, so its
//   type selects the axis values instead.

import type { Node, ObjectLiteralExpression, PropertyAssignment } from "@typescript/native/ast";
import {
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isCallExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMappedTypeNode,
  isMethodDeclaration,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol, Signature, Type } from "@typescript/native/sync";
import { CheckFlags, TypeFlags } from "@typescript/native/sync";
import { PLUGIN_CONTRACT } from "../../floor/shared-facts/plugin-surface.ts";
import type { DeclKey } from "./decl-key.ts";
import { declKeyParts } from "./decl-key.ts";
import { declaredNameOf } from "./declared.ts";
import { libraryNames, VARIANTS_PACKAGE, ZOD_PACKAGE } from "./library-names.ts";
import { constituents, eachDescendant, hasFlag, propertyNamed, sameNode, slotProperties } from "./native.ts";
import { allOf, answer, fromPackageOf, keyText, shorthandValuesOf, symbolsAtOf, typesAtOf, unwrap } from "./resolve.ts";
import type { ComputedKeyProperty, FileSites, LiteralProperty } from "./sites.ts";
import { declarationNameOf, isZodShapeKey, PAGE_CURSOR } from "./sites.ts";
import type { GraphState } from "./state.ts";
import { computedKeyNames, literalValues } from "./state.ts";
import type { AxisValue, Variants } from "./variants.ts";
import { writtenLiterals } from "./variants.ts";

/** One write into a slot: the slot type, the member name, the value written and where. */
interface SlotWrite {
  readonly type: Type;
  readonly name: string;
  readonly value: Node | undefined;
  readonly at: number;
  readonly jsx: boolean;
}

const spanKey = (node: Node): string => `${String(node.pos)}:${String(node.end)}`;

// A file's object literal keys, a computed key's resolved to the member it names.
interface LiteralKeys {
  readonly file: string;
  readonly properties: readonly LiteralProperty[];
}

// zod's validators, each taking the schema's input, and the member that declares that input's type.
const ZOD_VALIDATORS: ReadonlySet<string> = new Set(["parse", "safeParse", "parseAsync", "safeParseAsync"]);
const ZOD_INPUT = "_input";

const isLiteralWrite = (value: Node | undefined): boolean => writtenLiterals(value) !== null;

/** The slot writes of one file: its object literals' keys and its JSX attributes, each through its contextual type. */
export function fileSlotWrites(state: GraphState, variants: Variants, sites: FileSites): void {
  state.batch([fileSlotWritesOf(state, variants, sites)]);
}

/** {@link fileSlotWrites} as a request generator, so a caller settles many files' writes in one batch. */
export function* fileSlotWritesOf(state: GraphState, variants: Variants, sites: FileSites): APIRequestGenerator<void> {
  const properties = [...sites.literalProperties, ...(yield* computedKeyProperties(state, sites.computedKeys))];
  const literals = [...new Map(properties.map(({ literal }) => [spanKey(literal), literal])).values()];
  const contextual = yield* state.contextualTypesOf(literals);
  const slots = new Map(literals.map((literal, at) => [spanKey(literal), contextual[at]]));
  const validated = yield* validatedSlots(state, literals);
  for (const [key, type] of [
    ...(yield* coInferredSlots(state, literals)),
    ...[...validated.values()].map((entry) => [spanKey(entry.literal), entry.type] as const),
  ]) {
    slots.set(key, type);
  }
  // `--ablate=literal-keys` drops every object literal key's write: through its contextual type, through the spreads
  // beside it and into its own key.
  if (!state.session.options.ablate.has("literal-keys")) {
    state.copyKeys(
      sites.file,
      properties.filter(({ literal }) => literal.properties.some(isSpreadAssignment)).map(({ at }) => at),
    );
    const writes = properties.flatMap(({ literal, name, at, value, schema }): SlotWrite[] => {
      const type = schema ? undefined : slots.get(spanKey(literal));
      return type === undefined ? [] : [{ type, name, value, at, jsx: false }];
    });
    yield* slotWrites(state, variants, sites, [
      ...writes,
      ...(yield* spreadWrites(state, { file: sites.file, properties }, slots)),
      ...(yield* validatedSpreadWrites(state, validated)),
      ...(yield* pagedWrites(state, sites)),
    ]);
    ownKeyWrites(state, { file: sites.file, properties }, slots);
  }
  yield* bagSelections(state, variants, sites);
  yield* mergedSpreads(state, sites);
  const lists = [...new Map(sites.jsxAttributes.map(({ attributes }) => [spanKey(attributes), attributes])).values()];
  const listSlots = yield* state.contextualTypesOf(lists);
  const listType = new Map(lists.map((list, at) => [spanKey(list), listSlots[at]]));
  yield* slotWrites(
    state,
    variants,
    sites,
    sites.jsxAttributes.flatMap(({ attributes, name, value }): SlotWrite[] => {
      const type = listType.get(spanKey(attributes));
      return type === undefined ? [] : [{ type, name, value, at: attributes.pos, jsx: true }];
    }),
  );
}

// The writes a key makes through the spreads beside it: a key its literal's own object slot does not declare (a generic
// call's slot is its parameter's constraint, `{ readonly signal: string }`) fills the member each spread source's type
// declares, since the literal is that source's value with the key overridden. A key the slot declares is the slot's. A
// zod shape key is schema input, never a write, here as through the slot.
function* spreadWrites(
  state: GraphState,
  { file, properties }: LiteralKeys,
  slots: ReadonlyMap<string, Type | undefined>,
): APIRequestGenerator<readonly SlotWrite[]> {
  const candidates = properties.flatMap(({ literal, name, at, value, schema }) => {
    const type = schema ? undefined : slots.get(spanKey(literal));
    const spreads = literal.properties.filter(isSpreadAssignment);
    return type !== undefined && spreads.length > 0 && hasFlag(type.flags, TypeFlags.Object) ? [{ type, name, at, value, literal, spreads }] : [];
  });
  const own = yield* allOf(candidates.map(({ type, name }) => slotProperties(state.world.checker, type, name)));
  // A slot the checker inferred from the literal itself names the literal's own key, which declares no member.
  const declared = (yield* allOf(own.map((symbols) => state.declarationsOf(symbols)))).map((keys) => keys.flat());
  const sources = candidates.flatMap((candidate, at) =>
    (declared[at] ?? []).every((key) => insideLiteral(key, file, candidate.literal))
      ? candidate.spreads.map((spread) => ({ candidate, source: spread.expression }))
      : [],
  );
  const types = yield* state.slotTypesOf(
    yield* typesAtOf(
      state.world,
      sources.map(({ source }) => source),
    ),
  );
  return sources.flatMap(({ candidate: { name, at, value } }, x) => {
    const type = types[x];
    return type === undefined ? [] : [{ type, name, value, at, jsx: false }];
  });
}

// Whether a declaration key names a node inside the literal: one of its own keys.
function insideLiteral(key: DeclKey, file: string, literal: ObjectLiteralExpression): boolean {
  const parts = declKeyParts(key);
  return parts.file === file && parts.pos >= literal.pos && parts.end <= literal.end;
}

// A paged query writes its input slot's cursor, which TanStack Query fills from `getNextPageParam` (sites.ts `pagedQueries`).
function* pagedWrites(state: GraphState, sites: FileSites): APIRequestGenerator<readonly SlotWrite[]> {
  const inputs = yield* state.contextualTypesOf(sites.pagedQueries.map(({ input }) => input));
  return sites.pagedQueries.flatMap(({ at }, x) => {
    const type = inputs[x];
    return type === undefined ? [] : [{ type, name: PAGE_CURSOR, value: undefined, at, jsx: false }];
  });
}

// A literal no slot types, such as a local `as const` table handed on later, writes its own keys; the flow from the slot
// it lands in (./flows.ts) carries each write to the slot's member, at any depth. A method key is called, not written,
// and so is a getter or setter: an accessor is code, not stored data.
function ownKeyWrites(state: GraphState, { file, properties }: LiteralKeys, slots: ReadonlyMap<string, Type | undefined>): void {
  for (const { literal, property, at, schema } of properties) {
    const code = isMethodDeclaration(property) || isGetAccessorDeclaration(property) || isSetAccessorDeclaration(property);
    if (!(schema || code) && slots.get(spanKey(literal)) === undefined) {
      state.role(state.resolver.keyOf(property), "write", file, at);
    }
  }
}

// A literal that spreads two values, `{ ...base, ...overrides }`: each member a later spread's type declares under a name
// an earlier spread's type also has is merged over the earlier value, so a value that leaves it unset reads the earlier
// one (state.ts `mergedOver`).
function* mergedSpreads(state: GraphState, sites: FileSites): APIRequestGenerator<void> {
  const spreads = sites.flowSites.flatMap((site) => (site.slot === "holder" && isSpreadAssignment(site.value.parent) ? [site] : []));
  const byLiteral = [...Map.groupBy(spreads, ({ holder }) => spanKey(holder)).values()].filter((list) => list.length > 1);
  const values = byLiteral.flat().map(({ value }) => value);
  const types = yield* state.slotTypesOf(yield* typesAtOf(state.world, values));
  const members = yield* allOf(types.map((type) => (type === undefined ? answer<readonly NativeSymbol[]>([]) : state.membersOf(type))));
  const later: NativeSymbol[] = [];
  let at = 0;
  for (const list of byLiteral) {
    const seen = new Set<string>();
    for (const [index] of list.entries()) {
      const own = members[at + index] ?? [];
      later.push(...(index === 0 ? [] : own.filter(({ name }) => seen.has(name))));
      for (const { name } of own) {
        seen.add(name);
      }
    }
    at += list.length;
  }
  for (const key of (yield* state.declarationsOf(later)).flat()) {
    state.mergedOver.add(key);
  }
}

// A computed key names the member its key's type names: each literal the type can be (`[KEY]` over `"a" | "b"` fills
// both), or the member a unique symbol declares. A wide key names no one member, so it writes none.
function* computedKeyProperties(state: GraphState, computed: readonly ComputedKeyProperty[]): APIRequestGenerator<readonly LiteralProperty[]> {
  const keyTypes = yield* typesAtOf(
    state.world,
    computed.map(({ key }) => key),
  );
  const names = yield* allOf(keyTypes.map((type) => computedKeyNames(type)));
  return computed.flatMap(({ literal, property, at, value, schema }, x) => (names[x] ?? []).map((name) => ({ literal, property, at, value, schema, name })));
}

// Whether a resolved signature's declaration is tailwind-variants' own (variants.ts `variantsDeclarationsOf`).
function* variantsDeclaration(state: GraphState, signature: Signature | undefined): APIRequestGenerator<boolean> {
  return signature?.declaration === undefined ? false : yield* fromPackageOf(state.world, [signature.declaration], VARIANTS_PACKAGE);
}

// `recipe(bag)`: a recipe handed a whole value selects, on each axis the value's type names, every literal that member's
// type can be, as a typed value. The slot is the recipe's props, a key-built mapping the origin walk follows to the axes.
function* bagSelections(state: GraphState, variants: Variants, sites: FileSites): APIRequestGenerator<void> {
  const { checker } = state.world;
  const signatures = yield* allOf(sites.bagCalls.map(({ call }) => checker.getResolvedSignature.gen(call)));
  const confirmed = yield* allOf(signatures.map((signature) => variantsDeclaration(state, signature)));
  const recipes = sites.bagCalls.filter((_, at) => confirmed[at] === true);
  const slots = yield* state.contextualTypesOf(recipes.map(({ bag }) => bag));
  const bags = yield* typesAtOf(
    state.world,
    recipes.map(({ bag }) => bag),
  );
  const members = yield* allOf(bags.map((type) => checker.getPropertiesOfType.gen(type)));
  const asks = bags.flatMap((_, x) => {
    const slot = slots[x];
    return slot === undefined ? [] : (members[x] ?? []).map((member) => ({ type: slot, name: member.name, member }));
  });
  const walks = yield* state.originsOf(asks);
  const fills = asks.flatMap(({ member }, y) => (walks[y]?.decls ?? []).filter((decl) => variants.mayBeAxis(decl)).map((decl) => ({ decl, member })));
  const types = yield* allOf(fills.map(({ member }) => checker.getTypeOfSymbol.gen(member)));
  const literals = yield* allOf(types.map((type) => literalValues(type)));
  for (const [y, { decl }] of fills.entries()) {
    variants.defer(decl, { typed: literals[y] ?? null });
  }
}

function* slotWrites(state: GraphState, variants: Variants, sites: FileSites, writes: readonly SlotWrite[]): APIRequestGenerator<void> {
  if (writes.length === 0) {
    return;
  }
  const hits = yield* allOf(writes.map(({ type, name }) => slotProperties(state.world.checker, type, name)));
  const { resolved, keyed } = yield* slotHits(state, sites, writes, hits);
  // the origin walk recovers a member a mapping left with no declaration; only a product write can decide a bucket
  const bare = sites.product
    ? writes.flatMap((_, x) => (resolved[x]?.size === 0 && !keyed.has(x) && (hits[x] ?? []).some((symbol) => symbol.declarations.length === 0) ? [x] : []))
    : [];
  const walks = yield* state.originsOf(bare.flatMap((x) => (writes[x] === undefined ? [] : [{ type: writes[x].type, name: writes[x].name }])));
  const keyFree = yield* keyFreeSlots(bare.map((x) => writes[x]?.type));
  const asks = bare.flatMap((x, y) => {
    const member = keyFree[y] === true ? hits[x]?.find((symbol) => symbol.declarations.length === 0) : undefined;
    return member === undefined ? [] : (walks[y]?.decls ?? []).map((key) => ({ y, key, member }));
  });
  const unfit = yield* unfitSources(state, asks);
  const tables = new Set(asks.flatMap(({ y, key }, z) => (unfit[z] === true ? [`${y}:${key}`] : [])));
  for (const [y, x] of bare.entries()) {
    for (const key of walks[y]?.decls ?? []) {
      if (tables.has(`${y}:${key}`)) {
        state.role(key, "key", sites.file, writes[x]?.at ?? 0);
      } else {
        resolved[x]?.add(key);
      }
    }
  }
  yield* recordWrites(state, variants, sites, { writes, resolved });
}

// Whether each slot is a mapping whose template never names its key, as `{ readonly [N in BlockName]: Spec }` over
// `BlockName = keyof Blocks`: each member holds the template's value whatever its key. A template that names the key
// (`Row[K]`, `VariantProps`' `keyof V[K]`) carries the member's data, and the write fills it.
function* keyFreeSlots(slots: readonly (Type | undefined)[]): APIRequestGenerator<boolean[]> {
  const symbols = yield* allOf(slots.map((slot) => (slot?.isMappedType() === true ? slot.getSymbol.gen() : answer(undefined))));
  const nodes = yield* allOf(symbols.map((symbol) => (symbol?.declarations[0] === undefined ? answer(undefined) : symbol.declarations[0].resolve.gen())));
  return nodes.map(
    (node) => node !== undefined && isMappedTypeNode(node) && node.type !== undefined && !namesIdentifier(node.type, node.typeParameter.name.text),
  );
}

// For each origin member of a key-free slot, whether its type does not fit the slot member's: such a write keys a table
// by the member and holds none of its data. A source that fits (`{ [K in HeldName]: string }` over string members) may
// carry the member's value on, as the direct `keyof` path judges it (`transformingMapped`).
function* unfitSources(state: GraphState, asks: readonly { readonly key: DeclKey; readonly member: NativeSymbol }[]): APIRequestGenerator<boolean[]> {
  const { checker } = state.world;
  const targets = yield* allOf(asks.map(({ member }) => checker.getTypeOfSymbol.gen(member)));
  const located = asks.flatMap(({ key }, z) => {
    const node = declaredNameOf(state.world, key);
    return node === undefined ? [] : [{ z, node }];
  });
  const sources = yield* typesAtOf(
    state.world,
    located.map(({ node }) => node),
  );
  const fits = yield* allOf(
    located.map(({ z }, w) => {
      const target = targets[z];
      const source = sources[w];
      return target === undefined || source === undefined ? answer(true) : checker.isTypeAssignableTo.gen(source, target);
    }),
  );
  const out = asks.map(() => false);
  for (const [w, { z }] of located.entries()) {
    out[z] = fits[w] === false;
  }
  return out;
}

// Whether a type node spells the identifier `name` anywhere inside it.
function namesIdentifier(node: Node, name: string): boolean {
  let found = isIdentifier(node) && node.text === name;
  eachDescendant([node], (inner) => {
    found ||= isIdentifier(inner) && inner.text === name;
  });
  return found;
}

// Each write's slot members: a member a transforming mapped type keys is a key use, recorded here; any other is the
// write's target.
function* slotHits(
  state: GraphState,
  sites: FileSites,
  writes: readonly SlotWrite[],
  hits: readonly (readonly NativeSymbol[])[],
): APIRequestGenerator<{ readonly resolved: readonly Set<DeclKey>[]; readonly keyed: ReadonlySet<number> }> {
  const flat = hits.flatMap((symbols, x) => symbols.map((symbol) => ({ symbol, x })));
  const decls = yield* state.declarationsOf(flat.map(({ symbol }) => symbol));
  const keyOnly = yield* transformingMapped(
    state,
    flat.map(({ symbol }) => symbol),
  );
  const resolved = writes.map(() => new Set<DeclKey>());
  const keyed = new Set<number>();
  for (const [y, { x }] of flat.entries()) {
    if (keyOnly[y] === true) {
      state.roleAll(decls[y] ?? [], "key", sites.file, writes[x]?.at ?? 0);
      keyed.add(x);
      continue;
    }
    for (const key of decls[y] ?? []) {
      resolved[x]?.add(key);
    }
  }
  return { resolved, keyed };
}

function* recordWrites(
  state: GraphState,
  variants: Variants,
  sites: FileSites,
  found: { readonly writes: readonly SlotWrite[]; readonly resolved: readonly Set<DeclKey>[] },
): APIRequestGenerator<void> {
  const { writes, resolved } = found;
  const axisAt = new Set(writes.flatMap((write, x) => (write.jsx || [...(resolved[x] ?? [])].some((key) => variants.mayBeAxis(key)) ? [x] : [])));
  const forwards = yield* forwardedWrites(state, variants, { writes, resolved, axisAt });
  // a write inside a table's own options (its variants, defaults and compound conditions) is the table, not a consumer
  const inTable = (at: number): boolean => sites.tvSpans.some(([start, end]) => at >= start && at < end);
  const typed = [...axisAt].filter((x) => {
    const value = writes[x]?.value;
    return !(forwards.has(x) || inTable(writes[x]?.at ?? 0)) && value !== undefined && !isLiteralWrite(value);
  });
  const types = yield* typesAtOf(
    state.world,
    typed.flatMap((x) => (writes[x]?.value === undefined ? [] : [writes[x].value])),
  );
  const literals = yield* allOf(types.map((type) => literalValues(type)));
  const typedAt = new Map(typed.map((x, y) => [x, literals[y] ?? null]));
  for (const [x, write] of writes.entries()) {
    for (const key of resolved[x] ?? []) {
      state.role(key, "write", sites.file, write.at);
    }
    if (!(forwards.has(x) || inTable(write.at))) {
      takeValue(variants, { keys: resolved[x] ?? [], value: write.value, axis: axisAt.has(x), typed: typedAt.get(x) });
    }
  }
}

// What a write that is no forward hands its members: a literal, or a typed value into an axis, now; any other value
// waits as an opaque write until the member is known to feed an axis.
function takeValue(
  variants: Variants,
  {
    keys,
    value,
    axis,
    typed,
  }: { readonly keys: Iterable<DeclKey>; readonly value: Node | undefined; readonly axis: boolean; readonly typed: readonly string[] | null | undefined },
): void {
  for (const key of keys) {
    if (axis || isLiteralWrite(value)) {
      const taken: AxisValue = typed === undefined ? value : { typed };
      variants.defer(key, taken);
    } else if (value !== undefined) {
      variants.opaque(key, value);
    }
  }
}

// The writes whose value is the writer's own parameter or a binding inside a parameter's pattern: a prop handed on.
// A forward's values are those written into the prop it came from (`{ variant }` destructured from the props parameter
// carries ButtonProps.variant's values onward, through every wrapper that forwards it again), the binding's default
// (`{ face = "mono" }`), which a caller that leaves the prop out gets, and, for a prop the plugin contract declares, every
// literal the value's type can be: a guest writes it outside the tree.
function* forwardedWrites(
  state: GraphState,
  variants: Variants,
  found: { readonly writes: readonly Pick<SlotWrite, "value">[]; readonly resolved: readonly Set<DeclKey>[]; readonly axisAt: ReadonlySet<number> },
): APIRequestGenerator<ReadonlySet<number>> {
  const named = [...found.axisAt].flatMap((x): { readonly x: number; readonly value: Node; readonly head: Node }[] => {
    const value = unwrap(found.writes[x]?.value);
    if (value !== undefined && isIdentifier(value)) {
      return [{ x, value, head: value }];
    }
    return value !== undefined && isPropertyAccessExpression(value) && isIdentifier(value.expression) ? [{ x, value, head: value.expression }] : [];
  });
  const symbols = yield* valueSymbols(
    state,
    named.map(({ head }) => head),
  );
  const asks = named.flatMap(({ x, value, head }, y) =>
    (symbols[y]?.declarations ?? [])
      .filter((handle) => handle.kind === SyntaxKind.BindingElement || handle.kind === SyntaxKind.Parameter)
      .map((handle) => ({ x, handle, bare: value === head })),
  );
  const nodes = yield* allOf(asks.map(({ handle }) => handle.resolve.gen()));
  const bound = new Set(asks.flatMap(({ x }, z) => (boundByParameter(nodes[z]) ? [x] : [])));
  const defaults = asks.flatMap(({ x, bare }, z) => {
    const initializer = bare ? defaultOf(nodes[z]) : undefined;
    return initializer === undefined ? [] : [{ x, initializer }];
  });
  const forwarded = named.filter(({ x }) => bound.has(x));
  const sources = yield* forwardSources(
    state,
    forwarded.map(({ value }) => value),
  );
  const forwards = new Set<number>();
  for (const [y, { x }] of forwarded.entries()) {
    const from = sources[y] ?? [];
    if (from.length > 0) {
      forwards.add(x);
    }
    for (const target of found.resolved[x] ?? []) {
      for (const source of from) {
        variants.feed(target, source);
      }
    }
  }
  for (const { x, initializer } of defaults) {
    for (const target of found.resolved[x] ?? []) {
      variants.defer(target, initializer);
    }
  }
  yield* guestWrites(state, variants, { forwarded, sources, resolved: found.resolved });
  return forwards;
}

// A parameter's or a pattern binding's default value.
function defaultOf(node: Node | undefined): Node | undefined {
  return node !== undefined && (isBindingElement(node) || isParameterDeclaration(node)) ? node.initializer : undefined;
}

// A forward from a member of the plugin contract takes every literal the forwarded value's type can be: guests write
// the member outside the tree, so no write of ours names its values.
function* guestWrites(
  state: GraphState,
  variants: Variants,
  {
    forwarded,
    sources,
    resolved,
  }: {
    readonly forwarded: readonly { readonly x: number; readonly value: Node }[];
    readonly sources: readonly (readonly DeclKey[])[];
    readonly resolved: readonly Set<DeclKey>[];
  },
): APIRequestGenerator<void> {
  const guest = forwarded.filter((_, y) => (sources[y] ?? []).some((source) => declKeyParts(source).file.startsWith(PLUGIN_CONTRACT)));
  const types = yield* typesAtOf(
    state.world,
    guest.map(({ value }) => value),
  );
  const literals = yield* allOf(types.map((type) => literalValues(type)));
  for (const [y, { x }] of guest.entries()) {
    for (const target of resolved[x] ?? []) {
      variants.defer(target, { typed: literals[y] ?? null });
    }
  }
}

/** Settle the writes a file left opaque: a value that is no literal, written into a member that is no axis. Once every
 *  file is walked, each such write into a member that feeds an axis is a forward when it hands a parameter's prop on,
 *  and otherwise carries the literals its type can be (`draw({ danger })` with `danger` a computed boolean). A forward
 *  found here can make another member feed an axis, so the pass repeats until none is due. */
export function settleOpaqueWrites(state: GraphState, variants: Variants): void {
  for (let due = variants.opaqueFeeding(); due.length > 0; due = variants.opaqueFeeding()) {
    const writes = due.map(({ value }) => ({ value }));
    const resolved = due.map(({ key }) => new Set([key]));
    state.batch([
      (function* (): APIRequestGenerator<void> {
        const forwards = yield* forwardedWrites(state, variants, { writes, resolved, axisAt: new Set(due.keys()) });
        const typed = due.filter((_, x) => !forwards.has(x));
        const types = yield* typesAtOf(
          state.world,
          typed.map(({ value }) => value),
        );
        const literals = yield* allOf(types.map((type) => literalValues(type)));
        for (const [y, { key }] of typed.entries()) {
          variants.use(key, { typed: literals[y] ?? null });
        }
      })(),
    ]);
  }
}

// The value symbol each name reads: a shorthand's name is the property, so its value is the binding of the same name.
function* valueSymbols(state: GraphState, heads: readonly Node[]): APIRequestGenerator<(NativeSymbol | undefined)[]> {
  const symbols = yield* symbolsAtOf(state.world, heads);
  const shorthand = heads.flatMap((head, at) =>
    isShorthandPropertyAssignment(head.parent) && sameNode(head.parent.name, head) ? [{ at, node: head.parent }] : [],
  );
  const values = yield* shorthandValuesOf(
    state.world,
    shorthand.map(({ node }) => node),
  );
  for (const [y, { at }] of shorthand.entries()) {
    if (values[y] !== undefined) {
      symbols[at] = values[y];
    }
  }
  return symbols;
}

// A parameter, or a binding nested in a parameter's pattern; a binding destructured from a call or a local is computed.
function boundByParameter(node: Node | undefined): boolean {
  let at = node;
  while (at !== undefined && (isBindingElement(at) || isObjectBindingPattern(at) || isArrayBindingPattern(at))) {
    at = at.parent;
  }
  return at !== undefined && isParameterDeclaration(at);
}

// The member each forwarded value came from: a destructured props binding names its pattern's property; `props.x`
// names x of the parameter's type; `scale.square` (a carried bag's member) names member `square` of the bag's type,
// recovered by the origin walk when the bag is mapped (`Pick<VariantProps<…>, "square">`).
function* forwardSources(state: GraphState, values: readonly Node[]): APIRequestGenerator<DeclKey[][]> {
  const out = values.map((): DeclKey[] => []);
  const carried = values.flatMap((value, x) => (isPropertyAccessExpression(value) ? [{ x, value }] : []));
  const bags = yield* state.slotTypesOf(
    yield* typesAtOf(
      state.world,
      carried.map(({ value }) => value.expression),
    ),
  );
  const carriedAsks = carried.flatMap(({ x, value }, y) => (bags[y] === undefined ? [] : [{ x, type: bags[y], name: value.name.text }]));
  const members = yield* state.slotMembersOf(carriedAsks);
  const lost = carriedAsks.filter((_, y) => (members[y] ?? []).length === 0);
  const walks = yield* state.originsOf(lost);
  for (const [y, ask] of carriedAsks.entries()) {
    out[ask.x]?.push(...(members[y] ?? []));
  }
  for (const [y, ask] of lost.entries()) {
    out[ask.x]?.push(...(walks[y]?.decls ?? []));
  }
  const heads = values.map((value) => (isPropertyAccessExpression(value) ? value.expression : value));
  const symbols = yield* valueSymbols(state, heads);
  const asks = values.flatMap((value, x) =>
    (out[x]?.length ?? 0) > 0
      ? []
      : (symbols[x]?.declarations ?? []).map((handle) => ({ x, handle, name: isPropertyAccessExpression(value) ? value.name.text : "" })),
  );
  const nodes = yield* allOf(asks.map(({ handle }) => handle.resolve.gen()));
  const binds = asks.flatMap(({ x, name }, y) => {
    const node = nodes[y];
    if (node !== undefined && isBindingElement(node) && isObjectBindingPattern(node.parent)) {
      const prop = node.propertyName ?? node.name;
      return prop !== undefined && isIdentifier(prop) ? [{ x, pattern: node.parent, prop: prop.text }] : [];
    }
    return node !== undefined && isParameterDeclaration(node) && name !== "" ? [{ x, pattern: node.name, prop: name }] : [];
  });
  const types = yield* typesAtOf(
    state.world,
    binds.map(({ pattern }) => pattern),
  );
  const found = yield* state.slotMembersOf(types.flatMap((type, y) => (binds[y] === undefined ? [] : [{ type, name: binds[y].prop }])));
  for (const [y, { x }] of binds.entries()) {
    out[x]?.push(...(found[y] ?? []));
  }
  return out;
}

// For each symbol, whether it is a mapped member whose type its source member's type does not fit, a zod shape key aside.
function* transformingMapped(state: GraphState, symbols: readonly NativeSymbol[]): APIRequestGenerator<boolean[]> {
  const { checker } = state.world;
  const out = symbols.map(() => false);
  const mapped = symbols.flatMap((symbol, y) => {
    const [source] = symbol.declarations;
    return hasFlag(symbol.checkFlags, CheckFlags.Mapped) && source !== undefined ? [{ y, symbol, source }] : [];
  });
  const mappedTypes = yield* allOf(mapped.map(({ symbol }) => checker.getTypeOfSymbol.gen(symbol)));
  const sources = yield* allOf(mapped.map(({ source }) => source.resolve.gen()));
  const located = mapped.flatMap((entry, z) => {
    const node = sources[z];
    return node === undefined || isZodShapeKey(node, libraryNames(state.world)) ? [] : [{ ...entry, z, node: declarationNameOf(node) ?? node }];
  });
  const sourceTypes = yield* typesAtOf(
    state.world,
    located.map(({ node }) => node),
  );
  const fits = yield* allOf(
    located.map(({ z }, w) => {
      const target = mappedTypes[z];
      const source = sourceTypes[w];
      return target === undefined || source === undefined ? answer(true) : checker.isTypeAssignableTo.gen(source, target);
    }),
  );
  for (const [w, { y }] of located.entries()) {
    out[y] = fits[w] === false;
  }
  return out;
}

// A literal handed to a generic parameter, keyed by its span, with the first parameter type of a sibling function
// argument that takes the same parameter as its real slot.
function* coInferredSlots(state: GraphState, literals: readonly ObjectLiteralExpression[]): APIRequestGenerator<ReadonlyMap<string, Type>> {
  const { checker } = state.world;
  const out = new Map<string, Type>();
  const calls = literals.flatMap((literal) => {
    const call = literal.parent;
    return isCallExpression(call) && call.arguments.length > 1
      ? [{ literal, call, index: call.arguments.findIndex((argument) => sameNode(argument, literal)) }]
      : [];
  });
  const signatures = yield* allOf(calls.map(({ call }) => checker.getResolvedSignature.gen(call)));
  const targets = yield* allOf(signatures.map((signature) => signature.getTarget.gen()));
  const parameters = yield* allOf(targets.map((target) => (target === undefined ? answer<readonly NativeSymbol[]>([]) : target.getParameters.gen())));
  const declared = yield* allOf(
    calls.map(({ index }, x) => {
      const parameter = parameters[x]?.[index];
      return parameter === undefined ? answer<Type | undefined>(undefined) : checker.getTypeOfSymbol.gen(parameter);
    }),
  );
  const candidates = calls.flatMap(({ literal, call }, x) => {
    const parameter = declared[x];
    return parameter !== undefined && hasFlag(parameter.flags, TypeFlags.TypeParameter)
      ? call.arguments.flatMap((sibling, index) => {
          const own = parameters[x]?.[index];
          return sameNode(sibling, literal) || own === undefined ? [] : [{ key: spanKey(literal), sibling, own, parameter }];
        })
      : [];
  });
  // a sibling co-infers the literal's type only when its own parameter hands that same type parameter to a callback
  const ownTypes = yield* allOf(candidates.map(({ own }) => checker.getTypeOfSymbol.gen(own)));
  const ownFirsts = yield* allOf(ownTypes.map((type) => firstParameterType(state, type)));
  // an optional callback parameter types as `T | undefined`, so the type parameter is one of its arms
  const arms = yield* allOf(ownFirsts.map((type) => (type === undefined ? answer<readonly Type[]>([]) : constituents(type))));
  const siblings = candidates.filter(({ parameter }, y) => (arms[y] ?? []).some((arm) => arm.id === parameter.id));
  const siblingTypes = yield* typesAtOf(
    state.world,
    siblings.map(({ sibling }) => sibling),
  );
  const firsts = yield* allOf(siblingTypes.map((type) => firstParameterType(state, type)));
  const slots = yield* state.slotTypesOf(firsts);
  for (const [y, { key }] of siblings.entries()) {
    const slot = slots[y];
    if (slot !== undefined && !out.has(key)) {
      out.set(key, slot);
    }
  }
  return out;
}

// The literals a zod schema validates, keyed by their spans, each with the schema input it fills.
type Validated = ReadonlyMap<string, { readonly literal: ObjectLiteralExpression; readonly type: Type }>;

// A literal a zod schema validates (`schema.parse({ … })`), keyed by its span, with the schema's input as its slot:
// the literal is what parse takes, so its keys fill the input keys even where a transform reshapes the output. A
// literal nested in it as a key's value or a list element fills that key's input type, or its element type. The call
// must resolve to zod's own declaration; a `parse` of another receiver takes the literal as nothing of ours.
function* validatedSlots(state: GraphState, literals: readonly ObjectLiteralExpression[]): APIRequestGenerator<Validated> {
  const calls = literals.flatMap((literal) => {
    const call = literal.parent;
    return isCallExpression(call) &&
      sameNode(call.arguments[0], literal) &&
      isPropertyAccessExpression(call.expression) &&
      ZOD_VALIDATORS.has(call.expression.name.text)
      ? [{ literal, callee: call.expression }]
      : [];
  });
  const symbols = yield* symbolsAtOf(
    state.world,
    calls.map(({ callee }) => callee.name),
  );
  const zod = yield* allOf(symbols.map((symbol) => fromPackageOf(state.world, symbol?.declarations ?? [], ZOD_PACKAGE)));
  const validated = calls.filter((_, at) => zod[at] === true);
  const schemas = yield* typesAtOf(
    state.world,
    validated.map(({ callee }) => callee.expression),
  );
  const inputs = yield* allOf(schemas.map((schema) => schemaInput(state, schema)));
  const nested = yield* allOf(
    validated.map(({ literal }, at) => {
      const input = inputs[at];
      return input === undefined ? answer([]) : nestedInputs(state, literal, input);
    }),
  );
  return new Map(nested.flat().map((entry) => [spanKey(entry.literal), entry]));
}

// A validated literal with the input type it fills, then each literal nested in it as a key's value or a list element,
// with that key's input type or its element type.
function* nestedInputs(
  state: GraphState,
  literal: ObjectLiteralExpression,
  input: Type,
): APIRequestGenerator<readonly { readonly literal: ObjectLiteralExpression; readonly type: Type }[]> {
  const out = [{ literal, type: input }];
  for (const property of literal.properties.filter(isPropertyAssignment)) {
    const held = yield* keyInput(state, property, input);
    for (const child of held?.literals ?? []) {
      out.push(...(yield* nestedInputs(state, child, held?.type ?? input)));
    }
  }
  return out;
}

// The literals a validated key's value holds, with the input type each fills: the value itself under the key's input
// type, or each element of a list under its element type.
function* keyInput(
  state: GraphState,
  property: PropertyAssignment,
  input: Type,
): APIRequestGenerator<{ readonly literals: readonly ObjectLiteralExpression[]; readonly type: Type } | undefined> {
  const { checker } = state.world;
  const name = keyText(property.name);
  const value = unwrap(property.initializer);
  const member = name === undefined ? undefined : yield* propertyNamed(checker, yield* checker.getNonNullableType.gen(input), name);
  if (member === undefined) {
    return undefined;
  }
  const type = yield* checker.getNonNullableType.gen(yield* checker.getTypeOfSymbol.gen(member));
  if (isObjectLiteralExpression(value)) {
    return { literals: [value], type };
  }
  const element = isArrayLiteralExpression(value) ? yield* type.getNumberIndexType.gen() : undefined;
  if (element === undefined || !isArrayLiteralExpression(value)) {
    return undefined;
  }
  const literals = value.elements.map((item) => unwrap(item)).filter((item) => isObjectLiteralExpression(item));
  return { literals, type: yield* checker.getNonNullableType.gen(element) };
}

// A value spread into a validated literal (`schema.parse({ ...base, a })`) is part of what parse takes: each member
// it holds writes the input key of its name, at the spread.
function* validatedSpreadWrites(state: GraphState, validated: Validated): APIRequestGenerator<readonly SlotWrite[]> {
  const spreads = [...validated.values()].flatMap(({ literal, type }) => literal.properties.filter(isSpreadAssignment).map((spread) => ({ spread, type })));
  const values = yield* typesAtOf(
    state.world,
    spreads.map(({ spread }) => spread.expression),
  );
  const members = yield* allOf(values.map((value) => state.membersOf(value)));
  const named = yield* allOf(spreads.map(({ type }) => state.membersOf(type)));
  return spreads.flatMap(({ spread, type }, x) => {
    const names = new Set((named[x] ?? []).map(({ name }) => name));
    return (members[x] ?? []).filter(({ name }) => names.has(name)).map(({ name }) => ({ type, name, value: undefined, at: spread.pos, jsx: false }));
  });
}

/** The input type a zod schema declares, the type of its `_input`. */
export function* schemaInput(state: GraphState, schema: Type): APIRequestGenerator<Type | undefined> {
  // zod declares `_input`: a library member, so no resolver lookup; a validator of ours spelling `_input` is no schema
  const input = yield* state.world.checker.getPropertyOfType.gen(schema, ZOD_INPUT);
  return input === undefined || !(yield* fromPackageOf(state.world, input.declarations, ZOD_PACKAGE))
    ? undefined
    : yield* state.world.checker.getTypeOfSymbol.gen(input);
}

function* firstParameterType(state: GraphState, type: Type): APIRequestGenerator<Type | undefined> {
  const [signature] = yield* type.getCallSignatures.gen();
  const [parameter] = signature === undefined ? [] : yield* signature.getParameters.gen();
  return parameter === undefined ? undefined : yield* state.world.checker.getTypeOfSymbol.gen(parameter);
}
