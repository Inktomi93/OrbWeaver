// @subject packages/inference/src/index.ts
// The door's runtime exports and the reasons table in `docs/law/inference-door-exports-detail.md` name the same values:
// a runtime value added to the door without its reasons row, or a row left for a value the door no longer forwards,
// fails here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/node";

const REPO_ROOT = join(import.meta.dirname, "../..");
const REASONS_DOC = "docs/law/inference-door-exports-detail.md";
const REASONS_HEADING = "## Reasons";
// The one runtime surface the doc's lead names; every other runtime value needs its row.
const RUNTIME_SURFACE = "createInferenceRuntime";
const CODE_SPAN = /`([^`]+)`/gu;

// The values the reasons table's Export column names, one table row per line under its heading.
function tableExports(doc: string): readonly string[] {
  const table = doc.slice(doc.indexOf(REASONS_HEADING)).split("\n");
  return table.filter((line) => line.startsWith("| `")).flatMap((line) => [...(line.split("|")[1] ?? "").matchAll(CODE_SPAN)].map((match) => match[1] ?? ""));
}

test("every runtime value the door forwards has its reasons row, and every row names a value the door forwards", async () => {
  const forwarded = Object.keys(await import("@orb/inference"))
    .filter((name) => name !== RUNTIME_SURFACE)
    .toSorted();
  const listed = tableExports(readFileSync(join(REPO_ROOT, REASONS_DOC), "utf8")).toSorted();
  expect(listed).toEqual(forwarded);
  // The control: the door forwards runtime values beside its one surface.
  expect(forwarded).toContain("resolveChat");
});
