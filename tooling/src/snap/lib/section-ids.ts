// The client router's first-segment vocabulary, read from the syntax tree of the client's own source (the rail
// sections and the router's static routes): tooling may not import the client package, the same reason
// `floor/instrument/argv.ts`'s `--goto` grammar reads `SECTION_IDS` this way.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap <route>");

const SECTION_IDS_PATH = "packages/client/src/state/section-ids.ts";
const RETIRED_HEAL_NAME = "RETIRED_SECTION_HEAL";
const SECTION_IDS_NAME = "SECTION_IDS";
const SECTION_ALIAS_PATH = "/$section";
// A route key with exactly one segment: `/login`, not `/join/:token`.
const SINGLE_SEGMENT_PATH = /^\/([^/]+)$/u;
const ROUTER_PATH = "packages/client/src/routes/router.tsx";
const VITE_CONFIG_PATH = "packages/client/vite.config.ts";

function clientSource(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), "utf8");
}

function parsed(path: string, kind: ts.ScriptKind): ts.SourceFile {
  return ts.createSourceFile(path, clientSource(path), ts.ScriptTarget.Latest, false, kind);
}

function declaredInitializer(file: ts.SourceFile, name: string): ts.Expression | undefined {
  const declaration = file.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === name);
  return declaration?.initializer === undefined ? undefined : withoutAssertions(declaration.initializer);
}

function stringOf(node: ts.Node): string | undefined {
  return ts.isStringLiteralLike(node) ? node.text : undefined;
}

function everyNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => everyNode(child, visit));
}

// The keys of `export const RETIRED_SECTION_HEAL = { ... }`, read from the declaration's syntax tree: the table keeps
// its annotation, `as const` or `satisfies` without the reader noticing. A missing table is a rotted reader, never an
// empty one.
function retiredHealKeys(file: ts.SourceFile): readonly string[] {
  const literal = declaredInitializer(file, RETIRED_HEAL_NAME);
  if (literal === undefined || !ts.isObjectLiteralExpression(literal)) {
    throw new Error(`${SECTION_IDS_PATH}: the ${RETIRED_HEAL_NAME} table not found — the reader rotted`);
  }
  return literal.properties.flatMap((property) => (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) ? [property.name.text] : []));
}

function withoutAssertions(expression: ts.Expression): ts.Expression {
  return ts.isSatisfiesExpression(expression) || ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression)
    ? withoutAssertions(expression.expression)
    : expression;
}

/** Every URL segment `resolveSectionPath` accepts: the live `SECTION_IDS` plus the retired ids that heal
 *  onto a live one (`RETIRED_SECTION_HEAL`) — a retired id is a real deep link, not an unknown route. */
export function knownRouteSections(): readonly string[] {
  const file = parsed(SECTION_IDS_PATH, ts.ScriptKind.TS);
  const tuple = declaredInitializer(file, SECTION_IDS_NAME);
  if (tuple === undefined || !ts.isArrayLiteralExpression(tuple)) {
    throw new Error(`${SECTION_IDS_PATH}: ${SECTION_IDS_NAME} tuple not found — the reader rotted`);
  }
  return [...tuple.elements.flatMap((element) => stringOf(element) ?? []), ...retiredHealKeys(file)];
}

/** The router's STATIC top-level routes other than `/` (today `/login`). TanStack ranks a static path above
 *  the `/$section` alias, so these resolve on their own and never reach `resolveSectionPath`. The alias
 *  route is the reader's anchor: a router without it is a shape this reader no longer understands. */
export function staticRouteSegments(): readonly string[] {
  const paths: string[] = [];
  everyNode(parsed(ROUTER_PATH, ts.ScriptKind.TSX), (node) => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "path") {
      paths.push(stringOf(node.initializer) ?? "");
    }
  });
  if (!paths.includes(SECTION_ALIAS_PATH)) {
    throw new Error(`${ROUTER_PATH}: the "${SECTION_ALIAS_PATH}" alias route not found — the reader rotted`);
  }
  return paths.flatMap((path) => SINGLE_SEGMENT_PATH.exec(path)?.[1] ?? []).filter((segment) => !segment.startsWith("$"));
}

/** The first segments the dev front door proxies to the server (`server.proxy` in the client's vite config),
 *  such as `/join/:token`: the server answers them before the SPA router, so none is an unknown section. */
export function serverRouteSegments(): readonly string[] {
  const proxy = declaredInitializer(parsed(VITE_CONFIG_PATH, ts.ScriptKind.TS), "SERVER_PROXY");
  if (proxy === undefined || !ts.isObjectLiteralExpression(proxy)) {
    throw new Error(`${VITE_CONFIG_PATH}: SERVER_PROXY not found — the reader rotted`);
  }
  return proxy.properties.flatMap((property) =>
    ts.isPropertyAssignment(property) ? (SINGLE_SEGMENT_PATH.exec(stringOf(property.name) ?? "")?.[1] ?? []) : [],
  );
}
