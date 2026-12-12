// The raw stream reader half of `orb/no-unbounded-reply-read` (`./inference-http.ts`): outside its declared homes, no code
// takes a stream's reader or releases one. A reader released on a failing exit leaves the body uncancelled, so the
// request it reads stays open where Stop cannot reach it; `for await`, and kit's shared reader
// (`packages/kit/src/stream-read/index.ts`), cancel it on every exit they leave unread.
//
// The check judges the method's declaration, not one way of calling it. Every reference that resolves to a raw reader
// method is refused: a call, a bound or reflected method (`s.getReader.bind(s)`, `Reflect.apply(s.getReader, ...)`), and
// a destructured one (`const { getReader } = s`). So is every value reference to a reader constructor
// (`new ReadableStreamDefaultReader(s)`), which takes a reader with no method at all. The methods are the lib
// declarations the checker resolves, or, in a program with no stream lib (kit, contracts), the declarations of the shapes
// `readerShapes` names in their one home. There a shape declared anywhere else would escape the reference check, so the
// rule also refuses, outside the homes, a declared `getReader` member and a declared `releaseLock` member of a type that
// also reads (`read`), whether the type is an interface, a type literal, an intersection, an alias, a class or an object.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { staticKeyName } from "./static-values.ts";
import type { OrbRuleContext } from "./syntax.ts";

const RAW_READER_MESSAGE =
  "Read a stream with for await, or through itemsOf, readingSource or readBounded in packages/kit/src/stream-read/index.ts: a raw reader released on a failing exit leaves the body uncancelled, so its request stays open where Stop cannot reach it.";
const READER_SHAPE_MESSAGE =
  "Take the stream shapes from packages/kit/src/stream-read/index.ts and read through it: a reader shape declared here escapes the raw reader check, so its reads and releases go unjudged.";

/** The lib methods a raw stream reader is made of, by the global type that declares each. */
const RAW_READER_METHODS = [
  { type: "ReadableStream", method: "getReader" },
  { type: "ReadableStreamDefaultReader", method: "releaseLock" },
  { type: "ReadableStreamBYOBReader", method: "releaseLock" },
] as const;

/** The lib constructors that take a reader of a stream without calling its method. */
const RAW_READER_CONSTRUCTORS: ReadonlySet<string> = new Set(["ReadableStreamDefaultReader", "ReadableStreamBYOBReader"]);

/** The members a declared reader shape is made of: a source has `getReader`, a reader `read` and `releaseLock`. */
const READER_SHAPE_MEMBERS = { source: "getReader", read: "read", release: "releaseLock" } as const;

/** The nodes one declared type is built from, out to the declaration that names it; a member's type is the outermost. */
const SHAPE_CONTAINERS: ReadonlySet<string> = new Set([
  AST_NODE_TYPES.TSTypeLiteral,
  AST_NODE_TYPES.TSInterfaceBody,
  AST_NODE_TYPES.TSInterfaceDeclaration,
  AST_NODE_TYPES.TSIntersectionType,
  AST_NODE_TYPES.TSUnionType,
  AST_NODE_TYPES.TSTypeAliasDeclaration,
  AST_NODE_TYPES.ClassBody,
  AST_NODE_TYPES.ClassDeclaration,
  AST_NODE_TYPES.ClassExpression,
  AST_NODE_TYPES.ObjectExpression,
]);

/** A file where raw readers are the design, and why. */
export interface ReaderHome {
  readonly path: string;
  readonly reason: string;
}

/** A method a raw reader is made of, by the type that declares it. */
interface ReaderMethod {
  readonly type: string;
  readonly method: string;
}

/** The one home of a program's stream shapes when it has no stream lib, and the exported types whose methods read raw. */
export interface ReaderShapes {
  readonly path: string;
  readonly methods: readonly ReaderMethod[];
}

export const READER_HOMES_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    properties: { path: { type: "string", minLength: 1 }, reason: { type: "string", minLength: 1 } },
    required: ["path", "reason"],
    additionalProperties: false,
  },
} as const;

export const READER_SHAPES_SCHEMA = {
  type: "object",
  properties: {
    path: { type: "string", minLength: 1 },
    methods: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: { type: { type: "string", minLength: 1 }, method: { type: "string", minLength: 1 } },
        required: ["type", "method"],
        additionalProperties: false,
      },
    },
  },
  required: ["path", "methods"],
  additionalProperties: false,
} as const;

const fieldOf = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined);

const isReaderHome = (value: unknown): value is ReaderHome => typeof fieldOf(value, "path") === "string" && typeof fieldOf(value, "reason") === "string";

const isReaderMethod = (value: unknown): value is ReaderMethod => typeof fieldOf(value, "type") === "string" && typeof fieldOf(value, "method") === "string";

/** The reader homes in a rule option; the schema has validated it, so the read only narrows what it already holds. */
export function readerHomesOf(option: unknown): readonly ReaderHome[] {
  const homes = fieldOf(option, "readerHomes");
  return Array.isArray(homes) ? homes.filter(isReaderHome) : [];
}

/** The reader shapes in a rule option, as {@link readerHomesOf} reads the homes. */
export function readerShapesOf(option: unknown): ReaderShapes | undefined {
  const shapes = fieldOf(option, "readerShapes");
  const path = fieldOf(shapes, "path");
  const methods = fieldOf(shapes, "methods");
  return typeof path === "string" && Array.isArray(methods) ? { path, methods: methods.filter(isReaderMethod) } : undefined;
}

const libGlobal = (checker: ts.TypeChecker, name: string, meaning: ts.SymbolFlags): ts.Symbol => {
  const symbol = checker.resolveName(name, undefined, meaning, false);
  if (symbol === undefined) {
    throw new Error(`the raw stream reader check needs the global ${name} declaration in the program`);
  }
  return symbol;
};

// The type each raw reader method is declared on: a lib global, or an export of the shape home. A shape home outside the
// program leaves nothing to match: no file in that program can reach one of its declarations.
function readerMethodTypes(
  program: ts.Program,
  cwd: string,
  shapes: ReaderShapes | undefined,
): readonly { readonly symbol: ts.Symbol; readonly method: string }[] {
  const checker = program.getTypeChecker();
  if (shapes === undefined) {
    return RAW_READER_METHODS.map(({ type, method }) => ({ symbol: libGlobal(checker, type, ts.SymbolFlags.Type), method }));
  }
  const home = program.getSourceFile(`${cwd}/${shapes.path}`.replaceAll("\\", "/"));
  const module = home === undefined ? undefined : checker.getSymbolAtLocation(home);
  if (module === undefined) {
    return [];
  }
  const exported = checker.getExportsOfModule(module);
  return shapes.methods.map(({ type, method }) => {
    const symbol = exported.find((candidate) => candidate.name === type);
    if (symbol === undefined) {
      throw new Error(`the stream shape home ${shapes.path} exports no ${type}`);
    }
    return { symbol, method };
  });
}

// The declarations a raw reader reference resolves to. An instantiated stream (`ReadableStream<Uint8Array>`) resolves its
// method to the same declaration the declared type holds, so a node comparison needs no type arguments. A reader
// constructor's value declaration joins them, so a reference to the constructor is judged like a method's.
function rawReaderDeclarations(program: ts.Program, cwd: string, shapes: ReaderShapes | undefined): ReadonlySet<ts.Declaration> {
  const checker = program.getTypeChecker();
  const found = new Set<ts.Declaration>();
  for (const { symbol, method } of readerMethodTypes(program, cwd, shapes)) {
    for (const declaration of checker.getDeclaredTypeOfSymbol(symbol).getProperty(method)?.declarations ?? []) {
      found.add(declaration);
    }
  }
  if (shapes === undefined) {
    for (const name of RAW_READER_CONSTRUCTORS) {
      const value = libGlobal(checker, name, ts.SymbolFlags.Value).valueDeclaration;
      if (value !== undefined) {
        found.add(value);
      }
    }
  }
  return found;
}

// The node a member's declared type is read at: the outermost container of one declared type, by its name when it has one.
function shapeTypeNode(member: TSESTree.Node): TSESTree.Node {
  let container: TSESTree.Node = member;
  for (let parent = member.parent; parent !== undefined && SHAPE_CONTAINERS.has(parent.type); parent = parent.parent) {
    container = parent;
  }
  const named =
    container.type === AST_NODE_TYPES.TSInterfaceDeclaration ||
    container.type === AST_NODE_TYPES.TSTypeAliasDeclaration ||
    container.type === AST_NODE_TYPES.ClassDeclaration
      ? container.id
      : null;
  return named ?? container;
}

/** The raw reader check's visitor, and the hook by which the reply-body check claims a node it already reported. */
export interface RawReaderCheck {
  readonly visitor: RuleVisitor;
  readonly claim: (node: TSESTree.Node) => void;
}

/** Build the raw reader check for one file: nothing in a declared home, every reference and shape everywhere else. */
export function rawReaderCheck(context: OrbRuleContext, homes: readonly ReaderHome[], shapes: ReaderShapes | undefined): RawReaderCheck {
  const claimed = new WeakSet<TSESTree.Node>();
  const claim = (node: TSESTree.Node): void => {
    claimed.add(node);
  };
  const filename = context.filename.replaceAll("\\", "/");
  if (homes.some(({ path }) => filename.endsWith(path))) {
    return { visitor: {}, claim };
  }
  const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
  const declarations = rawReaderDeclarations(program, context.cwd, shapes);
  const isRaw = (symbol: ts.Symbol | undefined): boolean => symbol?.declarations?.some((declaration) => declarations.has(declaration)) === true;
  const refuse = (node: TSESTree.Node): void => {
    if (!claimed.has(node)) {
      context.report({ node, message: RAW_READER_MESSAGE });
    }
  };
  const visitor: RuleVisitor = {
    // `:exit`, so a member the reply-body check reported on the way in is claimed before this judges it.
    "MemberExpression:exit"(member: TSESTree.MemberExpression): void {
      if (isRaw(checker.getSymbolAtLocation(toTs.get(member.property)))) {
        refuse(member);
      }
    },
    "ObjectPattern > Property"(property: TSESTree.Property): void {
      const name = staticKeyName(context, property);
      if (typeof name === "string" && isRaw(checker.getTypeAtLocation(toTs.get(property.parent)).getProperty(name))) {
        refuse(property);
      }
    },
    // A reader constructor in a value position; a type position names the instance type, which has no construct signature.
    "Identifier:not(MemberExpression[computed=false] > Identifier.property)"(identifier: TSESTree.Identifier): void {
      // The name only spares the checker every other identifier; the verdict is the resolved declaration.
      if (!RAW_READER_CONSTRUCTORS.has(identifier.name)) {
        return;
      }
      const node = toTs.get(identifier);
      if (isRaw(checker.getSymbolAtLocation(node)) && checker.getTypeAtLocation(node).getConstructSignatures().length > 0) {
        refuse(identifier);
      }
    },
  };
  if (shapes === undefined) {
    return { visitor, claim };
  }
  const judgeMember = (member: TSESTree.Node, key: TSESTree.Node): void => {
    const name = checker.getSymbolAtLocation(toTs.get(key))?.name;
    const reads = (): boolean => checker.getTypeAtLocation(toTs.get(shapeTypeNode(member))).getProperty(READER_SHAPE_MEMBERS.read) !== undefined;
    if (name === READER_SHAPE_MEMBERS.source || (name === READER_SHAPE_MEMBERS.release && reads())) {
      context.report({ node: member, message: READER_SHAPE_MESSAGE });
    }
  };
  const byKey = (
    member: TSESTree.TSPropertySignature | TSESTree.TSMethodSignature | TSESTree.MethodDefinition | TSESTree.PropertyDefinition | TSESTree.Property,
  ): void => {
    judgeMember(member, member.key);
  };
  return {
    visitor: {
      ...visitor,
      TSPropertySignature: byKey,
      TSMethodSignature: byKey,
      MethodDefinition: byKey,
      PropertyDefinition: byKey,
      "ObjectExpression > Property": byKey,
    },
    claim,
  };
}
