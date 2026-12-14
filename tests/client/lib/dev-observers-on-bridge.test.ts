// Every dev observer, flagger, ring and tracer in the client lib is read by the agent bridge, so snap and agent probes
// can see it (.claude/rules/ui-and-client.md, dev instrumentation). The bridge is `agent-bridge*.ts` and the dev handle
// door that installs it; an observer module that none of them imports is invisible to `window.__orb`.
// @subject packages/client/src/lib/agent-bridge.ts
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import ts from "typescript";

const ROOT = join(import.meta.dirname, "../../..");
const LIB = join(ROOT, "packages/client/src/lib");
const HANDLE_DOOR = join(ROOT, "packages/client/src/dev/agent-handles");
const OBSERVER = /-(?:ring|flaggers?|tracer|record|stats|observer)\.tsx?$/u;
const BRIDGE = /^agent-bridge.*\.tsx?$/u;

// The files each module imports by a relative specifier, resolved to absolute paths.
function relativeImports(file: string): readonly string[] {
  return ts
    .preProcessFile(readFileSync(file, "utf8"), true, true)
    .importedFiles.map(({ fileName }) => fileName)
    .filter((specifier) => specifier.startsWith("."))
    .map((specifier) => resolve(dirname(file), specifier));
}

test("every client lib observer is imported by the agent bridge", () => {
  const bridgeFiles = [
    ...readdirSync(LIB)
      .filter((name) => BRIDGE.test(name))
      .map((name) => join(LIB, name)),
    ...readdirSync(HANDLE_DOOR, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/u.test(name))
      .map((name) => join(HANDLE_DOOR, name)),
  ];
  const bridged = new Set(bridgeFiles.flatMap(relativeImports));
  const observers = readdirSync(LIB).filter((name) => OBSERVER.test(name));
  expect(nonEmpty(observers).filter((name) => !bridged.has(join(LIB, name)))).toEqual([]);
});
