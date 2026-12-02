// @subject packages/workbench/src/paths.ts
// The one workspace path check every seed path and every path the bash child hands back passes through.
import { expect, test } from "@orb/testkit/node";
import { WORK_BYTES_MAX, WORK_FILES_MAX, WORK_PATH_CHARS_MAX } from "#workbench/limits.ts";
import { workspaceFilesRefusal, workspacePath, workspacePathRefusal } from "#workbench/paths.ts";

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

// Code points that make a path render as another name in the diff the user approves. The test strings are built from
// code points, so no editor or agent write can turn an escape into the character itself or drop it.
const BIDI_CONTROLS = [0x20_0e, 0x20_0f, 0x06_1c, 0x20_2a, 0x20_2b, 0x20_2c, 0x20_2d, 0x20_2e, 0x20_66, 0x20_67, 0x20_68, 0x20_69];
const ZERO_WIDTH = [0x20_0b, 0x20_0c, 0x20_0d, 0x20_60, 0xfe_ff];

const spoofed = (codePoint: number): string => `src/main${String.fromCodePoint(codePoint)}.ts`;
const hex = (codePoint: number): string => `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;

test.for(BIDI_CONTROLS.map((codePoint) => [hex(codePoint), codePoint] as const))("a path holding the bidi control %s is refused as one", ([, codePoint]) => {
  expect(workspacePath(spoofed(codePoint))).toBeUndefined();
  expect(workspacePathRefusal(spoofed(codePoint))).toBe("bidi-control");
});

test.for(ZERO_WIDTH.map((codePoint) => [hex(codePoint), codePoint] as const))(
  "a path holding the zero-width character %s is refused as one",
  ([, codePoint]) => {
    expect(workspacePath(spoofed(codePoint))).toBeUndefined();
    expect(workspacePathRefusal(spoofed(codePoint))).toBe("zero-width");
  },
);

// The controls: the code points beside each class, and a letter outside ASCII, are names a path may hold.
test.for([0x20_0a, 0x20_10, 0x20_65, 0x20_6a, 0xe9, 0x4e_2d].map((codePoint) => [hex(codePoint), codePoint] as const))(
  "a path holding %s is kept as written",
  ([, codePoint]) => {
    expect(workspacePath(spoofed(codePoint))).toBe(spoofed(codePoint));
    expect(workspacePathRefusal(spoofed(codePoint))).toBeUndefined();
  },
);

test("a tree refusal names a spoofing class and never echoes the path that carries it", () => {
  const refusal = workspaceFilesRefusal(new Map([[spoofed(0x20_2e), new Uint8Array(1)]]));
  expect(refusal).toBeDefined();
  expect(refusal).not.toContain(String.fromCodePoint(0x20_2e));
  expect(refusal).not.toBe(workspaceFilesRefusal(new Map([[spoofed(0x20_0b), new Uint8Array(1)]])));
  expect(workspaceFilesRefusal(new Map([[spoofed(0xe9), new Uint8Array(1)]]))).toBeUndefined();
});

test("the workspace path at the length cap is kept, and one past it is refused", () => {
  const atCap = "x".repeat(WORK_PATH_CHARS_MAX);
  expect(workspacePath(atCap)).toBe(atCap);
  expect(workspacePath(`${atCap}x`)).toBeUndefined();
});

test("a tree at the file cap is kept, and one past it is refused by its count", () => {
  const files = (count: number): Map<string, Uint8Array> => new Map(Array.from({ length: count }, (_, index) => [`file-${String(index)}`, new Uint8Array(0)]));
  expect(workspaceFilesRefusal(files(WORK_FILES_MAX))).toBeUndefined();
  expect(workspaceFilesRefusal(files(WORK_FILES_MAX + 1))).toBe(`${String(WORK_FILES_MAX + 1)} files, over the ${String(WORK_FILES_MAX)} file limit`);
});

test("a tree at the byte cap is kept, and past it is refused by its sum", () => {
  const bytesOf = (sizes: readonly number[]): Map<string, Uint8Array> => new Map(sizes.map((size, index) => [`file-${String(index)}`, new Uint8Array(size)]));
  expect(workspaceFilesRefusal(bytesOf([WORK_BYTES_MAX]))).toBeUndefined();
  expect(workspaceFilesRefusal(bytesOf([WORK_BYTES_MAX + 1]))).toBe(`${String(WORK_BYTES_MAX + 1)} bytes, over the ${String(WORK_BYTES_MAX)}-byte limit`);
  // The cap is on the tree's total: two entries each well under it, together over it, are refused and report the sum.
  const half = Math.floor(WORK_BYTES_MAX / 2);
  expect(workspaceFilesRefusal(bytesOf([half, WORK_BYTES_MAX - half + 1]))).toBe(
    `${String(WORK_BYTES_MAX + 1)} bytes, over the ${String(WORK_BYTES_MAX)}-byte limit`,
  );
});

test("a tree refusal names the path outside the workspace, quoted", () => {
  expect(workspaceFilesRefusal(new Map([["../escape", new Uint8Array(1)]]))).toBe('a path outside the workspace: "../escape"');
});
