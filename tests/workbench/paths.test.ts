// @subject packages/workbench/src/paths.ts
// The one workspace path check every seed path and every path the bash Worker hands back passes through.
import { expect, test } from "@orb/testkit/node";
import { workspacePath } from "#workbench/paths.ts";

test.for(["main.ts", "src/main.ts", "ui/assets/icon.png", "a.b/c..d", "..hidden"])("the workspace path %s is kept as written", (path) => {
  expect(workspacePath(path)).toBe(path);
});

test.for([
  "",
  "/etc/passwd",
  "../escape",
  "src/../../escape",
  "src/./main.ts",
  "src//main.ts",
  "src/",
  "C:/Windows/win.ini",
  "C:\\Windows\\win.ini",
  "\\\\server\\share\\file",
  "src\\..\\escape",
  "file.txt:stream",
  "bad\u0000name",
  "line\nbreak",
  "lone\uD800surrogate",
  "x".repeat(513),
])("the workspace path %j is refused", (path) => {
  expect(workspacePath(path)).toBeUndefined();
});
