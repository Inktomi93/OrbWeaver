// The checker half of the brand-flow scan: one world, its home files, every question batched. A record is `measured`
// when a type settled it and `heuristic` when a name or a text shape did.
import type { Expression, IndexedAccessTypeNode, Node, SourceFile, TypeReferenceNode } from "@typescript/native/ast";
import {
  isArrayTypeNode,
  isBinaryExpression,
  isCallExpression,
  isIdentifier,
  isIndexedAccessTypeNode,
  isLiteralTypeNode,
  isParenthesizedTypeNode,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isStringLiteral,
  isTemplateExpression,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Type } from "@typescript/native/sync";
import { all } from "@typescript/native/sync";
import { sharesBrand } from "../../../brand-names/index.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { eachDescendant, propertiesNamed } from "../../engine/native.ts";
import { allOf, contextualTypesOf, symbolsAtOf, typesAtOf } from "../../engine/resolve.ts";
import type { LensVisitor } from "../../engine/walk.ts";
import { LensWalk } from "../../engine/walk.ts";
import type { DeclInfo } from "./decl.ts";
import { declInfo, shortText, siteKey, symbolInfo, variableOf, whereOf } from "./decl.ts";
import type { TypeFacts } from "./facts.ts";
import { brandConstraint, brandDeclarations, KIT_IDS, TypeReader, takesAnyString } from "./facts.ts";
import type { StateIndex } from "./slots.ts";
import { layerOf, slotOf, stateIndex } from "./slots.ts";
import type { Gathered } from "./syntax.ts";
import { calleeName, emptyGathered, enclosingFunction, gatherVisit, insideCallTo, ownerOf, PARSE_MINTS, peel, rootNames } from "./syntax.ts";
import type { MintClass, MintSite, MintVia, Provenance, RawShape, Slot, VocabObservation, Where, WidenSite } from "./types.ts";
import type { VocabDeclaration, VocabSyntax } from "./vocab.ts";
import { collectVocab, vocabVisit } from "./vocab.ts";

/** A comparison with a brand on one side, kept until the widen edges of every world are known. */
export interface CompareCandidate extends Where {
  readonly brand: string;
  readonly plainName: string | null;
  readonly source: string;
  readonly roots: readonly string[];
  /** Both sides are brands, and not the same one. */
  readonly crossed: boolean;
}

/** An id-named declaration whose type is a plain string, kept until the name table is known. */
export interface DeclarationCandidate extends Where {
  readonly name: string;
  readonly site: string;
  readonly sandboxBrands: readonly string[];
  readonly declKind: string;
  readonly owner: string | null;
  readonly shape: "string" | "collection";
}

/** An id-named declaration whose type is only brands: a site where the type answers what the name table guesses elsewhere. */
export interface BrandedDeclaration extends Where {
  readonly name: string;
  readonly brands: readonly string[];
}

/** An unbranded value handed to a declaration: read from a library's own declaration, or the program's own value. */
export interface PlainFeed {
  readonly declSite: string;
  readonly declFile: string | null;
  /** The file the value is handed in. */
  readonly file: string;
  readonly library: boolean;
}

export interface WorldRecords {
  readonly config: string;
  readonly files: number;
  readonly brandless: boolean;
  readonly mints: readonly MintSite[];
  readonly widens: readonly WidenSite[];
  readonly compares: readonly CompareCandidate[];
  readonly declarations: readonly DeclarationCandidate[];
  readonly branded: readonly BrandedDeclaration[];
  readonly plainFeeds: readonly PlainFeed[];
  readonly seen: readonly string[];
  readonly vocabDeclarations: readonly VocabDeclaration[];
  readonly vocabObservations: readonly VocabObservation[];
}

// A hook of a zod schema parses the value it is handed; a cast inside one sits behind the parse.
const ZOD_HOOKS: ReadonlySet<string> = new Set(["transform", "pipe", "refine", "superRefine", "preprocess", "custom", "overwrite"]);
const PARSE_TEXT = /\.(?:safeParse|parseAsync|parse)\(|typeIdSchema|brandedId|fromString\(/u;
const HTTP_TEXT = /\.(?:param|query|queries|header)\(/u;
const COLLECTIONS: ReadonlySet<string> = new Set(["Array", "ReadonlyArray", "Set", "ReadonlySet", "Map", "ReadonlyMap", "Iterable"]);

const rootSites = (infos: readonly DeclInfo[]): string[] => infos.flatMap((info) => (info.site === null ? [] : [info.site]));

const initializerParses = (node: Node | undefined): boolean => {
  const variable = variableOf(node) as (Node & { readonly initializer?: Node }) | undefined;
  return variable?.initializer !== undefined && PARSE_TEXT.test(variable.initializer.getText());
};

function rawShape(read: Node, roots: readonly DeclInfo[]): RawShape {
  const [root] = roots;
  if (HTTP_TEXT.test(read.getText())) {
    return "http-param";
  }
  if (isTemplateExpression(read)) {
    return "template";
  }
  if (root?.kind === SyntaxKind.Parameter) {
    return "parameter";
  }
  if (root?.kind === SyntaxKind.VariableDeclaration || root?.kind === SyntaxKind.BindingElement) {
    return "variable";
  }
  if (isCallExpression(read)) {
    return "call";
  }
  if (root?.file?.startsWith("packages/db/") === true) {
    return "db-row";
  }
  if (root?.file?.startsWith("packages/contracts/") === true) {
    return "contract-property";
  }
  return isPropertyAccessExpression(read) ? "property" : "other";
}

interface Judged {
  readonly mintClass: MintClass;
  readonly shape: RawShape | null;
  readonly provenance: Provenance;
}

// What a value was before it became a brand. A literal and a brand are the checker's word; a parse is a text shape.
function judge(operand: Node, facts: TypeFacts, roots: readonly DeclInfo[]): Judged {
  const typed = facts.brands.length > 0;
  if (typed && !facts.plain && !facts.literal && !facts.other) {
    return { mintClass: "rebrand", shape: null, provenance: "measured" };
  }
  if (facts.literal && !facts.plain && !facts.other && !typed) {
    return { mintClass: "literal", shape: null, provenance: "measured" };
  }
  const parsed = insideCallTo(operand, ZOD_HOOKS) || PARSE_TEXT.test(operand.getText()) || roots.some((root) => initializerParses(root.node));
  return parsed
    ? { mintClass: "parsed", shape: null, provenance: "heuristic" }
    : { mintClass: "raw", shape: rawShape(peel(operand), roots), provenance: "measured" };
}

interface MintInput {
  readonly node: Node;
  readonly operand: Node;
  readonly via: MintVia;
  readonly target: TypeFacts;
}

function* mintInputs(world: NativeWorld, reader: TypeReader, found: Gathered): APIRequestGenerator<MintInput[]> {
  const casts = yield* reader.readOf(yield* typesAtOf(world, found.casts));
  const asTargets = yield* reader.readOf(yield* typesAtOf(world, found.asExpressions));
  const inputs: MintInput[] = [];
  for (const [at, node] of found.casts.entries()) {
    const operand = isCallExpression(node) ? node.arguments[0] : undefined;
    if (operand !== undefined) {
      inputs.push({ node, operand, via: "castId", target: casts[at] as TypeFacts });
    }
  }
  for (const [at, node] of found.asExpressions.entries()) {
    inputs.push({ node, operand: (node as Node & { readonly expression: Node }).expression, via: "as", target: asTargets[at] as TypeFacts });
  }
  return inputs;
}

/** Every place a value becomes a brand: `castId`, `as Brand`, a parse schema, an id source. */
function* collectMints(world: NativeWorld, reader: TypeReader, found: Gathered): APIRequestGenerator<MintSite[]> {
  const inputs = yield* mintInputs(world, reader, found);
  const operandFacts = yield* reader.readOf(
    yield* typesAtOf(
      world,
      inputs.map(({ operand }) => operand),
    ),
  );
  // A `castId` whose target names no brand is kept as `?`; an `as` to a non-brand is no mint.
  const judged = inputs.flatMap((input, at) =>
    input.via === "as" && input.target.brands.length === 0 ? [] : [{ input, facts: operandFacts[at] as TypeFacts }],
  );
  const rootInfos = yield* allOf(judged.map(({ input }) => all(...rootNames(input.operand).map((name) => symbolInfo(world, name)))));
  const casts = judged.map(({ input, facts }, at): MintSite => {
    const roots = rootInfos[at] ?? [];
    return {
      ...whereOf(world, input.node),
      via: input.via,
      brand: input.target.brands.join(" | ") || "?",
      ...judge(input.operand, facts, roots),
      source: shortText(input.operand),
      from: facts.brands,
      roots: rootSites(roots),
      operandName: rootNames(input.operand)[0]?.getText() ?? null,
    };
  });
  return [...casts, ...(yield* collectSourceMints(world, reader, found.mintCalls))];
}

const sourceVia = (name: string): MintVia => {
  if (name === "typeIdSchema") {
    return "typeIdSchema";
  }
  return PARSE_MINTS.has(name) ? "brandedId" : "id-source";
};

// A call into the ids module returns a brand, or a schema whose output is one.
function* collectSourceMints(world: NativeWorld, reader: TypeReader, calls: readonly Node[]): APIRequestGenerator<MintSite[]> {
  const returned = yield* typesAtOf(world, calls);
  const direct = yield* reader.readOf(returned);
  const wrapped = yield* allOf(
    returned.map(function* (type): APIRequestGenerator<Type> {
      return type.isTypeReference() ? ((yield* world.checker.getTypeArguments.gen(type))[0] ?? type) : type;
    }),
  );
  const inner = yield* reader.readOf(wrapped);
  return calls.flatMap((call, at): MintSite[] => {
    const own = (direct[at] as TypeFacts).brands;
    const brands = own.length > 0 ? own : (inner[at] as TypeFacts).brands;
    if (brands.length === 0) {
      return [];
    }
    const via = sourceVia(calleeName(call) ?? "");
    return [
      {
        ...whereOf(world, call),
        via,
        brand: brands.join(" | "),
        mintClass: via === "id-source" ? "literal" : "parsed",
        shape: null,
        source: shortText(call),
        from: [],
        provenance: "measured",
        roots: [],
        operandName: null,
      },
    ];
  });
}

// A collection's first type argument: the element a `ChatId[]` or `Set<string>` holds.
function* elementsOf(world: NativeWorld, type: Type): APIRequestGenerator<readonly Type[]> {
  const members = type.isUnionType() ? yield* type.getTypes.gen() : [type];
  const elements: Type[] = [];
  for (const member of members) {
    if (!member.isTypeReference()) {
      continue;
    }
    const symbol = yield* (yield* member.getTarget.gen()).getSymbol.gen();
    const [first] = symbol !== undefined && COLLECTIONS.has(symbol.name) ? yield* world.checker.getTypeArguments.gen(member) : [];
    if (first !== undefined) {
      elements.push(first);
    }
  }
  return elements;
}

/** The facts of the elements of each wanted collection type; an unwanted or non-collection type has none. */
function* elementFacts(world: NativeWorld, reader: TypeReader, types: readonly Type[], wanted: (at: number) => boolean): APIRequestGenerator<TypeFacts[][]> {
  const asked = types.flatMap((type, at) => (wanted(at) && type.isTypeReference() ? [at] : []));
  const held = yield* allOf(asked.map((at) => elementsOf(world, types[at] as Type)));
  const flat = yield* reader.readOf(held.flat());
  const facts: TypeFacts[][] = types.map(() => []);
  let cursor = 0;
  for (const [position, at] of asked.entries()) {
    const size = held[position]?.length ?? 0;
    facts[at] = flat.slice(cursor, cursor + size);
    cursor += size;
  }
  return facts;
}

interface WidenProbe {
  readonly handed: Gathered["handed"][number];
  readonly brands: readonly string[];
  /** The value is a collection of brands, not a brand. */
  readonly element: boolean;
}

// The handed values that hold a brand: the value itself, or the elements of a collection.
function* brandedProbes(world: NativeWorld, reader: TypeReader, handed: Gathered["handed"], types: readonly Type[]): APIRequestGenerator<WidenProbe[]> {
  const own = yield* reader.readOf(types);
  const held = yield* elementFacts(world, reader, types, (at) => (own[at] as TypeFacts).brands.length === 0);
  return handed.flatMap((one, at): WidenProbe[] => {
    const brands = (own[at] as TypeFacts).brands;
    const inner = (held[at] ?? []).flatMap((facts) => facts.brands);
    if (brands.length > 0) {
      return [{ handed: one, brands, element: false }];
    }
    return inner.length > 0 ? [{ handed: one, brands: inner, element: true }] : [];
  });
}

// `brand as string` strips the brand where it stands; the string it yields is the widened value.
function* collectCastWidens(world: NativeWorld, reader: TypeReader, found: Gathered): APIRequestGenerator<WidenSite[]> {
  const targets = yield* reader.readOf(yield* typesAtOf(world, found.asExpressions));
  const operands = yield* reader.readOf(
    yield* typesAtOf(
      world,
      found.asExpressions.map((node) => (node as Node & { readonly expression: Node }).expression),
    ),
  );
  const slot: Slot = { kind: "cast", name: "as string", owner: null, declSite: null, declFile: null, lib: false, declared: "plain" };
  return found.asExpressions.flatMap((node, at): WidenSite[] => {
    const brands = (operands[at] as TypeFacts).brands;
    return brands.length > 0 && takesAnyString(targets[at] as TypeFacts)
      ? [{ ...whereOf(world, node), brands, slot, layer: "local", provenance: "measured" }]
      : [];
  });
}

// What the widen and plain-feed passes both read: each handed value's type and the state setters.
interface HandedFacts {
  readonly types: readonly Type[];
  readonly states: StateIndex;
}

function* collectWidens(world: NativeWorld, reader: TypeReader, found: Gathered, { types, states }: HandedFacts): APIRequestGenerator<WidenSite[]> {
  const probes = yield* brandedProbes(world, reader, found.handed, types);
  const contexts = yield* contextualTypesOf(
    world,
    probes.map(({ handed }) => handed.value as Expression),
  );
  const slotted = probes.flatMap((probe, at) => (contexts[at] === undefined ? [] : [{ probe, context: contexts[at] }]));
  const slotTypes = slotted.map(({ context }) => context);
  const direct = yield* reader.readOf(slotTypes);
  const held = yield* elementFacts(world, reader, slotTypes, (at) => slotted[at]?.probe.element === true);
  const widening = slotted.filter(({ probe }, at) => (probe.element ? (held[at] ?? []).some(takesAnyString) : takesAnyString(direct[at] as TypeFacts)));
  const slots = yield* allOf(widening.map(({ probe }) => slotOf(world, probe.handed, states)));
  const edges = widening.map(({ probe }, at): WidenSite => {
    const slot = slots[at] as Slot;
    const where = whereOf(world, probe.handed.value);
    return { ...where, brands: probe.brands, slot, layer: layerOf(slot, where.file), provenance: probe.element ? "heuristic" : "measured" };
  });
  return [...edges, ...(yield* collectCastWidens(world, reader, found))];
}

// The name a handed value is matched by before its slot is resolved: the callee, the property, the variable or the
// attribute. A return or an element fills no declaration a plain feed is asked about.
function slotWord(handed: Gathered["handed"][number]): string | undefined {
  const { container, kind } = handed;
  if (kind === "argument") {
    return calleeName(container);
  }
  if (kind === "assign") {
    return isBinaryExpression(container) ? rootNames(container.left)[0]?.getText() : undefined;
  }
  const { name } = container as Node & { readonly name?: Node };
  return kind === "return" || kind === "element" ? undefined : name?.getText();
}

// The library declaration a plain value is read straight from: an identifier or a property, never a call's result.
function libraryRead(value: Node): Node | undefined {
  const read = peel(value);
  if (isPropertyAccessExpression(read)) {
    return read.name;
  }
  return isIdentifier(read) ? read : undefined;
}

/** The unbranded values handed to declarations a library's own value also reaches: each library read, and each of the
 *  program's own values, literals included, handed under the same slot name, so a declaration fed both is no handle. */
function* collectPlainFeeds(world: NativeWorld, reader: TypeReader, found: Gathered, { types, states }: HandedFacts): APIRequestGenerator<PlainFeed[]> {
  const facts = yield* reader.readOf(types);
  const plain = [...found.handed.filter((_, at) => (facts[at] as TypeFacts).brands.length === 0), ...found.literals];
  const asked = plain.flatMap((handed) => {
    const read = libraryRead(handed.value);
    return read === undefined ? [] : [{ handed, read }];
  });
  const symbols = yield* symbolsAtOf(
    world,
    asked.map(({ read }) => read),
  );
  const declarations = asked.map((_, at) => symbols[at]?.declarations ?? []);
  // The 7.1 program's answer under isLibrarySource: a declaration whose file was loaded from a package not the workspace's.
  const packages = yield* allOf(declarations.flat().map((handle) => world.packageOf(handle)));
  let next = 0;
  const library = new Set(
    asked.flatMap(({ handed }, at) => {
      const from = (declarations[at] ?? []).map(() => packages[next++]);
      return from.length > 0 && from.every((name) => name !== null && name !== undefined) ? [handed] : [];
    }),
  );
  if (library.size === 0) {
    return [];
  }
  const words = new Set([...library].flatMap((handed) => slotWord(handed) ?? []));
  const own = plain.filter((handed) => !library.has(handed) && words.has(slotWord(handed) ?? ""));
  const fed = [...library, ...own];
  const slots = yield* allOf(fed.map((handed) => slotOf(world, handed, states)));
  return fed.flatMap((handed, at): PlainFeed[] => {
    const { declSite, declFile } = slots[at] as Slot;
    return declSite === null ? [] : [{ declSite, declFile, file: whereOf(world, handed.value).file, library: library.has(handed) }];
  });
}

function* collectComparisons(world: NativeWorld, reader: TypeReader, comparisons: readonly Node[]): APIRequestGenerator<CompareCandidate[]> {
  const binaries = comparisons.filter(isBinaryExpression);
  const left = yield* reader.readOf(
    yield* typesAtOf(
      world,
      binaries.map((node) => node.left),
    ),
  );
  const right = yield* reader.readOf(
    yield* typesAtOf(
      world,
      binaries.map((node) => node.right),
    ),
  );
  const picked = binaries.flatMap((node, at) => {
    const [a, b] = [left[at] as TypeFacts, right[at] as TypeFacts];
    const crossed = a.brands.length > 0 && b.brands.length > 0 && !sharesBrand(a.brands, b.brands);
    if (crossed || (a.brands.length > 0 && takesAnyString(b))) {
      return [{ node, brand: a.brands.join(" | "), plain: node.right, crossed }];
    }
    return b.brands.length > 0 && takesAnyString(a) ? [{ node, brand: b.brands.join(" | "), plain: node.left, crossed }] : [];
  });
  const roots = yield* allOf(picked.map(({ plain }) => all(...rootNames(plain).map((name) => symbolInfo(world, name)))));
  return picked.map(({ node, brand, plain, crossed }, at) => ({
    ...whereOf(world, node),
    brand,
    plainName: rootNames(plain)[0]?.getText() ?? null,
    source: shortText(node),
    roots: rootSites(roots[at] ?? []),
    crossed,
  }));
}

function sandboxReference(type: Node): TypeReferenceNode | IndexedAccessTypeNode | undefined {
  if (isUnionTypeNode(type)) {
    const members = type.types.filter(
      (part) => part.kind !== SyntaxKind.UndefinedKeyword && !(isLiteralTypeNode(part) && part.literal.kind === SyntaxKind.NullKeyword),
    );
    const [member] = members;
    return members.length === 1 && member !== undefined ? sandboxReference(member) : undefined;
  }
  if (isParenthesizedTypeNode(type) || (isTypeOperatorNode(type) && type.operator === SyntaxKind.ReadonlyKeyword)) {
    return sandboxReference(type.type);
  }
  if (isArrayTypeNode(type)) {
    return sandboxReference(type.elementType);
  }
  return isTypeReferenceNode(type) || isIndexedAccessTypeNode(type) ? type : undefined;
}

interface WireReference {
  readonly reference: Node;
  readonly argument: Node;
  readonly owner: "SandboxWireId" | "sandboxWireIdSchema";
}

function schemaReference(node: Node): WireReference | undefined {
  if (!isCallExpression(node)) {
    return undefined;
  }
  if (isPropertyAccessExpression(node.expression) && ["nullable", "optional", "nullish", "array"].includes(node.expression.name.getText())) {
    return schemaReference(node.expression.expression);
  }
  const [argument] = node.typeArguments ?? [];
  return argument === undefined ? undefined : { reference: node.expression, argument, owner: "sandboxWireIdSchema" };
}

// An indexed access over a schema's inferred output resolves to the property that declared the field.
function* wireReference(world: NativeWorld, node: Node): APIRequestGenerator<WireReference | undefined> {
  const annotation = (node as Node & { readonly type?: Node }).type;
  const type = annotation === undefined ? undefined : sandboxReference(annotation);
  if (type === undefined) {
    return undefined;
  }
  if (isTypeReferenceNode(type)) {
    const [argument] = type.typeArguments ?? [];
    return argument === undefined ? undefined : { reference: type.typeName, argument, owner: "SandboxWireId" };
  }
  const index = type.indexType;
  if (!(isLiteralTypeNode(index) && isStringLiteral(index.literal))) {
    return undefined;
  }
  const properties = yield* propertiesNamed(world.checker, yield* world.checker.getTypeAtLocation.gen(type.objectType), index.literal.text);
  const [property] = properties;
  if (property === undefined || !properties.every((candidate) => candidate?.id === property.id)) {
    return undefined;
  }
  const { node: field } = yield* declInfo(world, property);
  return field !== undefined && isPropertyAssignment(field) ? schemaReference(field.initializer) : undefined;
}

// SandboxWireId erases to string. Resolve the authored alias before asking the checker for its argument's brand.
function* sandboxBrandsOf(world: NativeWorld, reader: TypeReader, nodes: readonly Node[]): APIRequestGenerator<ReadonlyMap<Node, readonly string[]>> {
  const found = yield* allOf(nodes.map((node) => wireReference(world, node)));
  const references = nodes.flatMap((node, index) => {
    const result = found[index];
    return result === undefined ? [] : [{ node, ...result }];
  });
  const symbols = yield* symbolsAtOf(
    world,
    references.map(({ reference }) => reference),
  );
  const sandbox = references.filter(({ owner }, index) => {
    const symbol = symbols[index];
    const declaration = symbol?.declarations[0];
    return symbol?.name === owner && declaration !== undefined && world.fileOf(declaration) === KIT_IDS;
  });
  const argumentsFacts = yield* reader.readOf(
    yield* typesAtOf(
      world,
      sandbox.map(({ argument }) => argument),
    ),
  );
  return new Map(sandbox.map(({ node }, at) => [node, argumentsFacts[at]?.brands ?? []]));
}

function* collectDeclarations(
  world: NativeWorld,
  reader: TypeReader,
  declarations: readonly Node[],
): APIRequestGenerator<{ readonly plain: DeclarationCandidate[]; readonly branded: BrandedDeclaration[] }> {
  const named = declarations.filter((node): node is Node & { readonly name: Node } => (node as Node & { readonly name?: Node }).name !== undefined);
  const types = yield* typesAtOf(
    world,
    named.map((node) => node.name),
  );
  const facts = yield* reader.readOf(types);
  const held = yield* elementFacts(world, reader, types, (at) => (facts[at] as TypeFacts).other);
  const sandboxBrands = yield* sandboxBrandsOf(world, reader, named);
  // A declaration of only brands, a nullable one included, is the type's answer; one that also takes a string is plain.
  const branded = named.flatMap((node, at): BrandedDeclaration[] => {
    const own = facts[at] as TypeFacts;
    return own.brands.length > 0 && !own.plain && !own.other ? [{ ...whereOf(world, node), name: node.name.getText(), brands: own.brands }] : [];
  });
  const plain = named.flatMap((node, at): DeclarationCandidate[] => {
    const own = facts[at] as TypeFacts;
    const string = takesAnyString(own) && !own.other;
    if (!(string || (held[at] ?? []).some(takesAnyString))) {
      return [];
    }
    return [
      {
        ...whereOf(world, node),
        name: node.name.getText(),
        site: siteKey(world, node.name),
        sandboxBrands: sandboxBrands.get(node) ?? [],
        declKind: SyntaxKind[node.kind],
        owner: ownerOf(node) ?? enclosingFunction(node)?.name?.getText() ?? null,
        shape: string ? "string" : "collection",
      },
    ];
  });
  return { plain, branded };
}

/** Everything a brand scan reads from syntax alone, gathered on one walk. */
export interface BrandSyntax {
  readonly found: Gathered;
  readonly vocab: VocabSyntax;
}

const emptySyntax = (): BrandSyntax => ({ found: emptyGathered(), vocab: { declarations: [], seen: [] } });

// The visit that adds each node's brand syntax to `syntax`.
function brandVisit(syntax: BrandSyntax): (node: Node) => void {
  const gathered = gatherVisit(syntax.found);
  const vocab = vocabVisit(syntax.vocab);
  return (node) => {
    gathered(node);
    vocab(node);
  };
}

/** The brand syntax of every merged-program file, kept on the one walk the build or the lenses share. */
export const BRAND_WALK = new LensWalk((): LensVisitor<BrandSyntax> => {
  const syntax = emptySyntax();
  const visit = brandVisit(syntax);
  return { enter: () => visit, done: () => syntax };
});

/** One world's brand records over the files it is home to, then `declarations`. `walked` is the brand syntax a shared
 *  walk already kept for every file of the world; the declarations are walked here and added to it. */
export function* collectWorld(
  world: NativeWorld,
  home: ReadonlySet<string>,
  declarations: readonly SourceFile[] = [],
  walked: BrandSyntax | null = null,
): APIRequestGenerator<WorldRecords> {
  const files = [...world.files.filter((file) => home.has(world.fileOfSource(file))), ...declarations];
  const syntax = walked ?? emptySyntax();
  eachDescendant(walked === null ? files : declarations, brandVisit(syntax));
  const constraint = yield* brandConstraint(world);
  const base = { config: world.config, files: files.length };
  const reader = new TypeReader(world, constraint, constraint === null ? new Set() : yield* brandDeclarations(world));
  const vocab = yield* collectVocab(world, reader, syntax.vocab);
  const vocabulary = { vocabDeclarations: vocab.declarations, vocabObservations: vocab.observations };
  if (constraint === null) {
    return { ...base, ...vocabulary, brandless: true, mints: [], widens: [], compares: [], declarations: [], branded: [], plainFeeds: [], seen: [] };
  }
  const { found } = syntax;
  const declared = yield* collectDeclarations(world, reader, found.declarations);
  const handed: HandedFacts = {
    types: yield* typesAtOf(
      world,
      found.handed.map(({ value }) => value),
    ),
    states: stateIndex(world, found.states),
  };
  return {
    ...base,
    ...vocabulary,
    brandless: false,
    mints: yield* collectMints(world, reader, found),
    widens: yield* collectWidens(world, reader, found, handed),
    compares: yield* collectComparisons(world, reader, found.comparisons),
    declarations: declared.plain,
    branded: declared.branded,
    plainFeeds: yield* collectPlainFeeds(world, reader, found, handed),
    seen: [...reader.seen],
  };
}
