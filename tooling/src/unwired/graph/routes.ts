// Route path parameters: a Hono route's `:name` segments pair with the `c.req.param("name")` reads in its handlers, and a
// segment no handler reads is reported. Hono reads a parameter by its string, so no reference ties the two.
//
// Invariants:
// - A route and a parameter read are recognised by their resolved declaration in the hono package, never by the text at
//   the site: a local `get` or `param` is neither.
// - A path's segments are read from its literal, or from a template's literal parts and each substitution's literal
//   type (`${PREFIX}/:${ID_PARAM}`); a substitution of a wide type names no segment.
// - A handler is a function literal or one of our functions it names; a read's key is its literal or each literal its
//   type can be. A handler that reads params whole (`c.req.param()`), hands its context on, or that the walk cannot
//   see into reads every segment, so the report never names a segment a handler might read.
import type { ArrowFunction, CallExpression, FunctionDeclaration, FunctionExpression, Node } from "@typescript/native/ast";
import {
  isArrowFunction,
  isCallExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
} from "@typescript/native/ast";
import type { APIRequestGenerator } from "@typescript/native/sync";
import { editorLineOf } from "../../floor/typescript/editor-lines.ts";
import { ROUTE_METHODS } from "./library-names.ts";
import { allOf, answer, symbolsAtOf, typesAtOf } from "./resolve.ts";
import { keyLiterals } from "./sites.ts";
import type { GraphState } from "./state.ts";
import { literalValues } from "./state.ts";
import { HONO_APP, HONO_REQUEST, honoMember } from "./urls.ts";

const PARAM_METHOD = "param";
const SEGMENT = /:([A-Za-z_]\w*)/gu;
// Stands for a substitution of a wide type, so no segment is read across it.
const WIDE = "/";

type Handler = ArrowFunction | FunctionExpression | FunctionDeclaration;

// Every path a template can spell: its literal parts around each substitution's literal values.
function* pathTexts(state: GraphState, path: Node): APIRequestGenerator<readonly string[]> {
  if (isStringLiteral(path) || isNoSubstitutionTemplateLiteral(path)) {
    return [path.text];
  }
  if (!isTemplateExpression(path)) {
    return [];
  }
  const types = yield* typesAtOf(
    state.world,
    path.templateSpans.map(({ expression }) => expression),
  );
  const values = yield* allOf(types.map((type) => literalValues(type)));
  let texts = [path.head.text];
  for (const [at, span] of path.templateSpans.entries()) {
    const choices = values[at] ?? [WIDE];
    texts = texts.flatMap((text) => choices.map((choice) => `${text}${choice}${span.literal.text}`));
  }
  return texts;
}

const segmentsOf = (texts: readonly string[]): readonly string[] => [
  ...new Set(texts.flatMap((text) => [...text.matchAll(SEGMENT)].map((match) => match[1] ?? ""))),
];

/** A route parameter no handler of its route reads. */
type UnreadParam = GraphState["unreadRouteParams"][number];

export class RouteParams {
  readonly #state: GraphState;

  constructor(state: GraphState) {
    this.#state = state;
  }

  /** Pair each hono route a file registers with its handlers' parameter reads. */
  file(calls: readonly CallExpression[], file: string): void {
    this.#state.batch([this.fileOf(calls, file)]);
  }

  /** {@link RouteParams.file} as a request generator, so a caller settles many files' routes in one batch. */
  *fileOf(calls: readonly CallExpression[], file: string): APIRequestGenerator<void> {
    const routes = yield* this.#hono(calls, HONO_APP);
    const unread = yield* allOf(routes.map((route) => this.#route(route, file)));
    this.#state.unreadRouteParams.push(...unread.flat());
  }

  // The calls of a member hono's class `container` declares, with the member's name.
  *#hono(calls: readonly CallExpression[], container: string): APIRequestGenerator<readonly { readonly call: CallExpression; readonly name: string }[]> {
    const state = this.#state;
    const members = yield* allOf(calls.map((call) => honoMember(state.world, call)));
    return calls.flatMap((call, at) => {
      const member = members[at];
      return member !== null && member !== undefined && member.container === container ? [{ call, name: member.name }] : [];
    });
  }

  *#route({ call, name }: { readonly call: CallExpression; readonly name: string }, file: string): APIRequestGenerator<readonly UnreadParam[]> {
    const index = ROUTE_METHODS.get(name);
    const path = index === undefined ? undefined : call.arguments[index];
    if (index === undefined || path === undefined) {
      return [];
    }
    const segments = segmentsOf(yield* pathTexts(this.#state, path));
    if (segments.length === 0) {
      return [];
    }
    const read = yield* this.#reads(call.arguments.slice(index + 1));
    if (read === "whole") {
      return [];
    }
    const source = call.getSourceFile();
    const line = editorLineOf(source, call.getStart(source));
    const spelled = source.text.slice(path.getStart(source), path.end);
    return segments.filter((segment) => !read.has(segment)).map((param) => ({ file, line, path: spelled, param }));
  }

  // The parameter names a route's handlers read, or "whole" when one may read any.
  *#reads(handlers: readonly Node[]): APIRequestGenerator<ReadonlySet<string> | "whole"> {
    const fns = yield* allOf(handlers.map((handler) => this.#handlerFunction(handler)));
    const found = yield* allOf(fns.map((fn) => (fn === null ? answer<"whole">("whole") : this.#functionReads(fn))));
    const names = new Set<string>();
    for (const reads of found) {
      if (reads === "whole") {
        return "whole";
      }
      for (const name of reads) {
        names.add(name);
      }
    }
    return names;
  }

  // A function literal, or our own function an identifier names; null for anything the walk cannot see into.
  *#handlerFunction(handler: Node): APIRequestGenerator<Handler | null> {
    if (isArrowFunction(handler) || isFunctionExpression(handler)) {
      return handler;
    }
    if (!isIdentifier(handler)) {
      return null;
    }
    const state = this.#state;
    const symbol = yield* state.world.checker.getSymbolAtLocation.gen(handler);
    const handle = symbol?.declarations.find((declaration) => state.resolver.ours(declaration));
    const node = handle === undefined ? undefined : yield* handle.resolve.gen();
    const fn = node !== undefined && isVariableDeclaration(node) ? node.initializer : node;
    return fn !== undefined && (isFunctionDeclaration(fn) || isArrowFunction(fn) || isFunctionExpression(fn)) ? fn : null;
  }

  *#functionReads(fn: Handler): APIRequestGenerator<ReadonlySet<string> | "whole"> {
    const [context] = fn.parameters;
    if (fn.body === undefined || context === undefined || !isIdentifier(context.name)) {
      return "whole";
    }
    const calls: CallExpression[] = [];
    const visit = (node: Node): void => {
      if (isCallExpression(node)) {
        calls.push(node);
      }
      node.forEachChild(visit);
    };
    visit(fn.body);
    const state = this.#state;
    // the context goes to code this pass does not follow, which may read any parameter
    const handed = calls.flatMap((call) => call.arguments.filter(isIdentifier));
    const [own, ...handedSymbols] = yield* symbolsAtOf(state.world, [context.name, ...handed]);
    if (own !== undefined && handedSymbols.some((symbol) => symbol?.id === own.id)) {
      return "whole";
    }
    const params = (yield* this.#hono(calls, HONO_REQUEST)).flatMap(({ call, name }) => (name === PARAM_METHOD ? [call] : []));
    return yield* this.#paramKeys(params);
  }

  *#paramKeys(reads: readonly CallExpression[]): APIRequestGenerator<ReadonlySet<string> | "whole"> {
    const state = this.#state;
    const names = new Set<string>();
    const types = yield* typesAtOf(
      state.world,
      reads.map((read) => read.arguments[0] ?? read),
    );
    const typed = yield* allOf(types.map((type) => literalValues(type)));
    for (const [at, read] of reads.entries()) {
      const [key] = read.arguments;
      const found = key === undefined ? null : (keyLiterals(key) ?? typed[at] ?? null);
      if (found === null) {
        return "whole";
      }
      for (const name of found) {
        names.add(name);
      }
    }
    return names;
  }
}
