// The client router's first-segment vocabulary, read as TEXT from the client's own source (the rail
// sections and the router's static routes): tooling may not import the client package, the same reason
// `floor/instrument/argv.ts`'s `--goto` grammar reads `SECTION_IDS` this way.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap <route>");

const SECTION_IDS_PATH = "packages/client/src/state/section-ids.ts";
const RETIRED_HEAL_NAME = "RETIRED_SECTION_HEAL";
const ROUTER_PATH = "packages/client/src/routes/router.tsx";
const VITE_CONFIG_PATH = "packages/client/vite.config.ts";

function clientSource(path: string): string {
  return readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), "utf8");
}

function quotedIdsIn(body: string): readonly string[] {
  return [...body.matchAll(/"(?<id>[^"]+)"/gu)].map((m) => m.groups?.["id"] ?? "");
}

// The keys of `export const RETIRED_SECTION_HEAL = { ... }`, read from the declaration's syntax tree: the table keeps
// its annotation, `as const` or `satisfies` without the reader noticing. A missing table is a rotted reader, never an
// empty one.
function retiredHealKeys(source: string): readonly string[] {
  const file = ts.createSourceFile(SECTION_IDS_PATH, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const table = file.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === RETIRED_HEAL_NAME);
  const literal = table?.initializer === undefined ? undefined : withoutAssertions(table.initializer);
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
  const source = clientSource(SECTION_IDS_PATH);
  const tuple = /export const SECTION_IDS = \[(?<body>[^\]]*)\]/u.exec(source)?.groups?.["body"];
  if (tuple === undefined) {
    throw new Error(`${SECTION_IDS_PATH}: SECTION_IDS tuple not found — the reader rotted`);
  }
  return [...quotedIdsIn(tuple), ...retiredHealKeys(source)];
}

/** The router's STATIC top-level routes other than `/` (today `/login`). TanStack ranks a static path above
 *  the `/$section` alias, so these resolve on their own and never reach `resolveSectionPath`. The alias
 *  literal is the reader's anchor: a router without it is a shape this reader no longer understands. */
export function staticRouteSegments(): readonly string[] {
  const source = clientSource(ROUTER_PATH);
  if (!source.includes('path: "/$section"')) {
    throw new Error(`${ROUTER_PATH}: the "/$section" alias route not found — the reader rotted`);
  }
  return [...source.matchAll(/\bpath: "\/(?<segment>[^"$/]+)"/gu)].map((m) => m.groups?.["segment"] ?? "");
}

/** The first segments the dev front door proxies to the server (`server.proxy` in the client's vite config),
 *  such as `/join/:token`: the server answers them before the SPA router, so none is an unknown section. */
export function serverRouteSegments(): readonly string[] {
  const source = clientSource(VITE_CONFIG_PATH);
  const proxy = /^const SERVER_PROXY = \{(?<body>[\s\S]*?)^\};/mu.exec(source)?.groups?.["body"];
  if (proxy === undefined) {
    throw new Error(`${VITE_CONFIG_PATH}: SERVER_PROXY not found — the reader rotted`);
  }
  return [...proxy.matchAll(/^[ \t]*"\/(?<segment>[^"/]+)": \{/gmu)].map((m) => m.groups?.["segment"] ?? "");
}
