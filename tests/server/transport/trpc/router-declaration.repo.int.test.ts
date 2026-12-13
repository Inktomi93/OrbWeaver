import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";

const ROUTER_CONFIG = "packages/server/tsconfig.router.json";
const ROUTER_DECLARATION = "packages/server/src/transport/trpc/router.d.ts";
const TRPC_SOURCE = "packages/server/src/transport/trpc";
// TS7056 caps the whole AppRouter declaration near 1,000,000 characters. An output whose inferred type inlines past
// this many characters must be named (`z.ZodType<Name>`), so one growing view cannot spend the router's headroom.
const INLINE_OUTPUT_LIMIT = 5000;
const PROCEDURE_LINE = /^( *)(\w+): TRPCCore\.(?:Query|Mutation|Subscription)Procedure<\{$/u;
const CONTAINER_LINE = /^( *)(\w+): .*\{$/u;
const FIELD_INDENT = 4;
// The client program lists about six thousand absolute paths; a deep worktree path pushes that past the 1 MiB default.
const FILE_LIST_BUFFER_BYTES = 16 * 1024 * 1024;

interface InlinedOutput {
  readonly path: string;
  readonly chars: number;
}

const indentOf = (line: string): number => line.length - line.trimStart().length;
// The compiler counts printed text, not the emitter's indentation, so a line weighs its trimmed length.
const printedChars = (lines: readonly string[]): number => lines.reduce((sum, line) => sum + line.trim().length + 1, 0);

function inlinedOutputs(declaration: string): InlinedOutput[] {
  const lines = declaration.split("\n");
  const containers: { readonly indent: number; readonly key: string }[] = [];
  const outputs: InlinedOutput[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    const container = CONTAINER_LINE.exec(line);
    if (container === null) {
      continue;
    }
    const indent = container[1]?.length ?? 0;
    while ((containers.at(-1)?.indent ?? -1) >= indent) {
      containers.pop();
    }
    const procedure = PROCEDURE_LINE.exec(line);
    if (procedure === null) {
      containers.push({ indent, key: container[2] ?? "" });
      continue;
    }
    const fieldAt = (from: number, field: string): number =>
      lines.findIndex((candidate, index) => index > from && indentOf(candidate) === indent + FIELD_INDENT && candidate.trimStart().startsWith(`${field}:`));
    const outputAt = fieldAt(at, "output");
    const metaAt = fieldAt(outputAt, "meta");
    outputs.push({ path: [...containers.map(({ key }) => key), procedure[2]].join("."), chars: printedChars(lines.slice(outputAt, metaAt)) });
    at = metaAt;
  }
  return outputs;
}

// The `.output(...)` argument a procedure installs, read from its router source so a failure names the schema to annotate.
function outputSchemaOf(repoRoot: string, path: string): string {
  const [namespace = "", ...rest] = path.split(".");
  const rootSource = readFileSync(join(repoRoot, TRPC_SOURCE, "router.ts"), "utf8");
  const routerName = rest.length === 0 ? undefined : new RegExp(`^\\s+${namespace}: (\\w+),`, "mu").exec(rootSource)?.[1];
  const routerFile =
    routerName === undefined ? "router.ts" : new RegExp(`import \\{ ${routerName} \\} from "\\./(routers/[\\w-]+\\.ts)"`, "u").exec(rootSource)?.[1];
  if (routerFile === undefined) {
    return `${path} (router source not found)`;
  }
  const source = readFileSync(join(repoRoot, TRPC_SOURCE, routerFile), "utf8");
  const procedureAt = new RegExp(`^\\s+${rest.at(-1) ?? namespace}: \\w+`, "mu").exec(source)?.index;
  const outputAt = procedureAt === undefined ? -1 : source.indexOf(".output(", procedureAt);
  let depth = 0;
  for (let at = outputAt + ".output".length; outputAt >= 0 && at < source.length; at += 1) {
    if (source[at] === "(") {
      depth += 1;
    } else if (source[at] === ")") {
      depth -= 1;
    }
    if (depth === 0) {
      return `${routerFile}: ${source.slice(outputAt + ".output(".length, at)}`;
    }
  }
  return `${routerFile}: ${path} (no .output found)`;
}

test("the native client program resolves the router declaration without server implementation", ({ repoRoot }) => {
  const files = execFileSync(
    process.execPath,
    [join(repoRoot, "node_modules/@typescript/native/bin/tsc"), "-p", "packages/client/tsconfig.json", "--listFilesOnly"],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: FILE_LIST_BUFFER_BYTES },
  ).split(/\r?\n/u);
  expect(files).toContain(join(repoRoot, "packages/server/dist/router-types/packages/server/src/index.d.ts"));
  expect(nonEmpty(files).filter((file) => file.startsWith(join(repoRoot, "packages/server/src/")))).toEqual([]);
});

test("every procedure output that would inline past the limit is emitted as a named type", { tags: ["slow"] }, async ({ repoRoot, scratch }) => {
  await promisify(execFile)(
    process.execPath,
    [join(repoRoot, "node_modules/@typescript/native/bin/tsc"), "--noEmit", "false", "--incremental", "false", "--project", ROUTER_CONFIG, "--outDir", scratch],
    { cwd: repoRoot },
  );
  const outputs = inlinedOutputs(readFileSync(join(scratch, ROUTER_DECLARATION), "utf8"));
  // Positive control: the walk found the router's procedures and their outputs.
  expect(outputs.map(({ path }) => path)).toEqual(expect.arrayContaining(["health", "chat.getChat", "stats.overview"]));
  expect(
    outputs.filter(({ chars }) => chars > INLINE_OUTPUT_LIMIT).map(({ path, chars }) => `${path} (${outputSchemaOf(repoRoot, path)}) inlines ${chars} chars`),
  ).toEqual([]);
});
