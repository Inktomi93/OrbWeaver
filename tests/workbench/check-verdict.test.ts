// @subject packages/workbench/src/check-verdict.ts
// The checker's verdict as the compile's outcome: a dist verdict passes with its output bytes, obsolete paths and
// runtimes; diagnostics refuse the compile as the compiler wrote them; and an output path outside the build directory,
// traversing out of the workspace or naming the build directory itself refuses the whole compile as malformed.
import { expect, test } from "@orb/testkit/node";
import type { CheckVerdict } from "#workbench/check-protocol.ts";
import { outcomeOf } from "#workbench/check-verdict.ts";
import { BUILD_OUTPUT_DIRECTORY } from "#workbench/commands.ts";

const MAIN_OUTPUT = `${BUILD_OUTPUT_DIRECTORY}/main.js`;
const UI_OUTPUT = `${BUILD_OUTPUT_DIRECTORY}/ui.js`;
const STALE_OUTPUT = `${BUILD_OUTPUT_DIRECTORY}/stale.js`;
const mainBytes = new Uint8Array([1, 2, 3]);
const uiBytes = new Uint8Array([4, 5]);

interface Verdict {
  readonly diagnostics?: readonly string[];
  readonly artifacts?: readonly { readonly runtime: "main" | "ui"; readonly path: string; readonly bytes: Uint8Array }[];
  readonly obsolete?: readonly string[];
}

const verdict = ({ diagnostics = [], artifacts = [{ runtime: "main", path: MAIN_OUTPUT, bytes: mainBytes }], obsolete = [] }: Verdict = {}): CheckVerdict => ({
  diagnostics: [...diagnostics],
  artifacts: [...artifacts],
  obsolete: [...obsolete],
});

const outsideRefusal = {
  kind: "failed",
  answer: { stdout: "", stderr: "check: the checker named an output outside the build directory\n", exitCode: 124 },
} as const;

test("a dist verdict compiles to its output bytes, obsolete paths and runtimes", () => {
  expect(
    outcomeOf(
      verdict({
        artifacts: [
          { runtime: "main", path: MAIN_OUTPUT, bytes: mainBytes },
          { runtime: "ui", path: UI_OUTPUT, bytes: uiBytes },
        ],
        obsolete: [STALE_OUTPUT],
      }),
    ),
  ).toStrictEqual({
    kind: "compiled",
    outputs: new Map([
      [MAIN_OUTPUT, mainBytes],
      [UI_OUTPUT, uiBytes],
    ]),
    obsolete: [STALE_OUTPUT],
    runtimes: ["main", "ui"],
  });
});

test("diagnostics refuse the compile with the compiler's lines and exit 1", () => {
  expect(
    outcomeOf(verdict({ diagnostics: ["/work/main.ts:2:7 Type 'string' is not assignable to type 'number'.", "/work/ui.ts:1:1 A second line."] })),
  ).toStrictEqual({
    kind: "failed",
    answer: {
      stdout: "",
      stderr: "/work/main.ts:2:7 Type 'string' is not assignable to type 'number'.\n/work/ui.ts:1:1 A second line.\n",
      exitCode: 1,
    },
  });
});

test.for(["main.js", "../main.js", "/dist/main.js", BUILD_OUTPUT_DIRECTORY, `${BUILD_OUTPUT_DIRECTORY}/../main.js`, `${BUILD_OUTPUT_DIRECTORY}//main.js`])(
  "the artifact path %s outside the build directory refuses the whole compile",
  (path) => {
    expect(outcomeOf(verdict({ artifacts: [{ runtime: "main", path, bytes: mainBytes }] }))).toStrictEqual(outsideRefusal);
  },
);

test("an obsolete path outside the build directory refuses the whole compile", () => {
  expect(outcomeOf(verdict({ obsolete: ["stale.js"] }))).toStrictEqual(outsideRefusal);
});
