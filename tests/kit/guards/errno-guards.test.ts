// The errno guards answer from the faults Node's fs really raises: a missing file, a path through a regular file and a
// directory read as a file, and a parse fault that carries no code.
// @subject packages/kit/src/guards/index.ts

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { errnoCode, hasErrnoCode, isAbsentPath, isMissingFile } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import { ownedTempDir } from "@orb/testkit/node/helpers";

function readFault(path: string): Promise<unknown> {
  return readFile(path).then(
    () => {
      throw new Error(`read ${path} succeeded`);
    },
    (error: unknown) => error,
  );
}

test("each guard answers the fault fs raised", async () => {
  await using owner = new AsyncDisposableStack();
  const root = await ownedTempDir(owner, "orb-errno-guards-");
  await writeFile(join(root, "file.txt"), "x");
  await mkdir(join(root, "folder"));
  const parseFault = ((): unknown => {
    try {
      return JSON.parse("{");
    } catch (error) {
      return error;
    }
  })();

  const cases = [
    { fault: await readFault(join(root, "absent.txt")), code: "ENOENT", missing: true, absent: true },
    { fault: await readFault(join(root, "file.txt", "below")), code: "ENOTDIR", missing: false, absent: true },
    { fault: await readFault(join(root, "folder")), code: "EISDIR", missing: false, absent: false },
    { fault: parseFault, code: undefined, missing: false, absent: false },
  ];
  for (const { fault, code, missing, absent } of cases) {
    expect([errnoCode(fault), isMissingFile(fault), isAbsentPath(fault)]).toEqual([code, missing, absent]);
  }
  expect(hasErrnoCode(cases[2]?.fault, "EISDIR")).toBe(true);
  expect(hasErrnoCode(cases[2]?.fault, "ENOENT")).toBe(false);
});
