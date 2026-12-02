// @subject packages/workbench/src/check-verdict.ts
// The checker's verdict as the compile's outcome: a dist verdict passes with its output bytes, obsolete paths and
// runtimes; diagnostics refuse the compile as the compiler wrote them; and an output path outside the build directory,
// traversing out of the workspace or naming the build directory itself refuses the whole compile as malformed.
import { expect, test } from "@orb/testkit/node";
import type { CheckVerdict } from "#workbench/check-protocol.ts";
import { outcomeOf } from "#workbench/check-verdict.ts";
import { BUILD_OUTPUT_DIRECTORY } from "#workbench/commands.ts";
import { WORK_BYTES_MAX } from "#workbench/limits.ts";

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

const OVER_CAP_LINE = "check: the checker named more output than /work holds\n";

test("an artifact set past the /work byte cap refuses the compile as more output than the workspace holds", () => {
  const onePast = outcomeOf(verdict({ artifacts: [{ runtime: "main", path: MAIN_OUTPUT, bytes: new Uint8Array(WORK_BYTES_MAX + 1) }] }));
  expect([onePast.kind, onePast.kind === "failed" ? onePast.answer.stderr : undefined]).toStrictEqual(["failed", OVER_CAP_LINE]);

  // The cap is the set's total, as the child's own /work rule counts it: each artifact under the cap, the set over it.
  const half = new Uint8Array(Math.floor(WORK_BYTES_MAX / 2) + 1);
  const summed = outcomeOf(
    verdict({
      artifacts: [
        { runtime: "main", path: MAIN_OUTPUT, bytes: half },
        { runtime: "ui", path: UI_OUTPUT, bytes: half },
      ],
    }),
  );
  expect([summed.kind, summed.kind === "failed" ? summed.answer.stderr : undefined]).toStrictEqual(["failed", OVER_CAP_LINE]);
});

test("the positive control: an artifact set exactly at the /work byte cap compiles", () => {
  const atCap = outcomeOf(verdict({ artifacts: [{ runtime: "main", path: MAIN_OUTPUT, bytes: new Uint8Array(WORK_BYTES_MAX) }] }));
  expect(atCap.kind).toBe("compiled");
  expect(atCap.kind === "compiled" ? [[...atCap.outputs.keys()], atCap.outputs.get(MAIN_OUTPUT)?.byteLength] : []).toStrictEqual([
    [MAIN_OUTPUT],
    WORK_BYTES_MAX,
  ]);
});
