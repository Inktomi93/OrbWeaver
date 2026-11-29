// The buddy's output compression engine (D366): the scrub, elision and the repeat marker, each against stated text.
import {
  compressCommandOutput,
  compressOutput,
  ELIDE_AFTER_CHARS,
  ELIDE_EDGE_LINES,
  ELIDE_LINE_CHARS_MAX,
  ELIDE_MIDDLE_FAILURES_MAX,
  PASS_RUN_COLLAPSE_MIN,
  REPEAT_COLLAPSE_MIN,
  REPEATED_OUTPUT_MARKER,
  scrubOutput,
} from "@orb/kit/output-compression";
import { expect, test } from "@orb/testkit/node";

const ESC = String.fromCodePoint(0x1b);
const BEL = String.fromCodePoint(0x07);

test("the scrub: strips colour, cursor and title sequences, and keeps only what follows a carriage return", () => {
  const text = `${ESC}[1;31merror${ESC}[0m: bad\n${ESC}]0;title${BEL}done\nloading 10%\rloading 100%\n`;
  expect(scrubOutput(text)).toBe("error: bad\ndone\nloading 100%\n");
});

test("the scrub: minifies pretty JSON with a large integer and string whitespace byte for byte", () => {
  const text = '{\n  "id": 12345678901234567890,\n  "note": "a  {\\n  \\"x\\": 1 }  b",\n  "list": [\n    1,\n    2\n  ]\n}\n';
  expect(scrubOutput(text)).toBe('{"id":12345678901234567890,"note":"a  {\\n  \\"x\\": 1 }  b","list":[1,2]}\n');
});

test("the scrub: a JSON string that ends in a backslash closes where JSON says it does", () => {
  const text = '[\n  "C:\\\\",\n  " spaced  out ",\n  "q\\"  x"\n]';
  expect(scrubOutput(text)).toBe('["C:\\\\"," spaced  out ","q\\"  x"]');
});

test("the scrub: Windows line ends read as one line end each", () => {
  expect(scrubOutput("a\r\nb\r\n")).toBe("a\nb\n");
});

test("the scrub: leaves text that only looks like JSON as it was", () => {
  const text = "{\n  not json\n}";
  expect(scrubOutput(text)).toBe(text);
});

test("the scrub: collapses a blank-line run to one blank line", () => {
  expect(scrubOutput("a\n\n\n  \n\nb\n")).toBe("a\n\nb\n");
});

test("the scrub: collapses a run of identical lines from the threshold up, and keeps a shorter run", () => {
  const run = (count: number): string => Array.from({ length: count }, () => "same").join("\n");
  expect(scrubOutput(`top\n${run(REPEAT_COLLAPSE_MIN)}\nend`)).toBe(`top\nsame [repeated ${String(REPEAT_COLLAPSE_MIN)} times]\nend`);
  expect(scrubOutput(`top\n${run(REPEAT_COLLAPSE_MIN - 1)}\nend`)).toBe(`top\n${run(REPEAT_COLLAPSE_MIN - 1)}\nend`);
});

test("the scrub: collapses a passing-test run, and a failure line inside it ends the run and stays", () => {
  const passes = (from: number): string[] => Array.from({ length: PASS_RUN_COLLAPSE_MIN }, (_, at) => `✓ case ${String(from + at)}`);
  const text = [...passes(0), "✗ case 99 failed: expected 2", ...passes(10)].join("\n");
  expect(scrubOutput(text)).toBe(
    [
      `[${String(PASS_RUN_COLLAPSE_MIN)} passing or progress lines; last: ✓ case ${String(PASS_RUN_COLLAPSE_MIN - 1)}]`,
      "✗ case 99 failed: expected 2",
      `[${String(PASS_RUN_COLLAPSE_MIN)} passing or progress lines; last: ✓ case ${String(10 + PASS_RUN_COLLAPSE_MIN - 1)}]`,
    ].join("\n"),
  );
});

test("the scrub: collapses a run of progress lines to its last line", () => {
  const percents = Array.from({ length: PASS_RUN_COLLAPSE_MIN }, (_, at) => `fetching 1${String(at)}%`);
  const bars = Array.from({ length: PASS_RUN_COLLAPSE_MIN }, (_, at) => `[${"#".repeat(at + 1)}${".".repeat(8 - at)}]`);
  expect(scrubOutput(["start", ...percents, "middle", ...bars].join("\n"))).toBe(
    [
      "start",
      `[${String(PASS_RUN_COLLAPSE_MIN)} passing or progress lines; last: fetching 1${String(PASS_RUN_COLLAPSE_MIN - 1)}%]`,
      "middle",
      `[${String(PASS_RUN_COLLAPSE_MIN)} passing or progress lines; last: ${bars.at(-1) ?? ""}]`,
    ].join("\n"),
  );
});

// Each spelling a checker, a test runner or a runtime prints for a failure; a pass line that carries one is a failure.
const FAILURE_LINES = ["✓ ok but error: x", "ok 2 errors", "pass FAILED", "ok thread panicked at", "ok main.ts TS2322", "ok then not ok 3"];

test.for(FAILURE_LINES)("the scrub: %s ends a passing run and stays", (failure) => {
  const passes = Array.from({ length: PASS_RUN_COLLAPSE_MIN }, (_, at) => `ok ${String(at)}`);
  expect(scrubOutput([...passes, failure].join("\n")).split("\n")).toStrictEqual([
    `[${String(PASS_RUN_COLLAPSE_MIN)} passing or progress lines; last: ok ${String(PASS_RUN_COLLAPSE_MIN - 1)}]`,
    failure,
  ]);
});

test("elision: a kept line past the line bound keeps its two ends and counts the cut", () => {
  const edge = ELIDE_LINE_CHARS_MAX / 2;
  const long = `${"a".repeat(edge)}${"m".repeat(ELIDE_AFTER_CHARS)}${"z".repeat(edge)}`;
  expect(compressOutput(`head\n${long}\ntail`)).toBe(`head\n${"a".repeat(edge)}[${String(ELIDE_AFTER_CHARS)} chars elided]${"z".repeat(edge)}\ntail`);
});

test("elision: keeps the head, the tail and the capped failure lines of the middle, verbatim", () => {
  const middle = 2000;
  const lines = Array.from({ length: 2 * ELIDE_EDGE_LINES + middle }, (_, at) => `line ${String(at)} ${"x".repeat(20)}`);
  const failures = ELIDE_MIDDLE_FAILURES_MAX + 5;
  for (let at = 0; at < failures; at += 1) {
    lines[ELIDE_EDGE_LINES + 10 * at + 5] = `src/main.ts(${String(at)},1): error TS2304: Cannot find name 'x${String(at)}'.`;
  }
  const text = lines.join("\n");
  expect(text.length).toBeGreaterThan(ELIDE_AFTER_CHARS);

  const out = compressOutput(text).split("\n");
  expect(out.slice(0, ELIDE_EDGE_LINES)).toStrictEqual(lines.slice(0, ELIDE_EDGE_LINES));
  expect(out.slice(-ELIDE_EDGE_LINES)).toStrictEqual(lines.slice(-ELIDE_EDGE_LINES));
  const kept = out.filter((line) => line.includes("error TS2304"));
  expect(kept).toStrictEqual(lines.filter((line) => line.includes("error TS2304")).slice(0, ELIDE_MIDDLE_FAILURES_MAX));
  expect(out[ELIDE_EDGE_LINES]).toBe("[5 lines elided]");
  expect(out.at(-ELIDE_EDGE_LINES - 1)).toBe(`[${String(middle - (10 * (ELIDE_MIDDLE_FAILURES_MAX - 1) + 5) - 1)} lines elided]`);
});

test("elision: output of exactly the bound is left alone", () => {
  const lines = Array.from({ length: 4 * ELIDE_EDGE_LINES }, (_, at) => `row ${String(at).padStart(5, "0")}`);
  const text = `${lines.join("\n")}${"z".repeat(ELIDE_AFTER_CHARS - lines.join("\n").length)}`;
  expect(text).toHaveLength(ELIDE_AFTER_CHARS);
  expect(compressOutput(text)).toBe(text);
});

test("elision: leaves output under the bound alone", () => {
  const text = Array.from({ length: 3 * ELIDE_EDGE_LINES }, (_, at) => `l${String(at)}`).join("\n");
  expect(compressOutput(text)).toBe(text);
});

const output = { stdout: "same\n", stderr: "warn\n", exitCode: 1 };

test("the repeat marker: a run that repeats the previous output exactly gets the marker", () => {
  expect(compressCommandOutput(output, { ...output })).toStrictEqual({ stdout: `${REPEATED_OUTPUT_MARKER}\n`, stderr: "" });
});

test("the repeat marker: a different exit code, or no previous run, shows the output", () => {
  expect(compressCommandOutput(output, { ...output, exitCode: 0 })).toStrictEqual({ stdout: "same\n", stderr: "warn\n" });
  expect(compressCommandOutput(output, { ...output, stdout: "other\n" })).toStrictEqual({ stdout: "same\n", stderr: "warn\n" });
  expect(compressCommandOutput(output, { ...output, stderr: "" })).toStrictEqual({ stdout: "same\n", stderr: "warn\n" });
  expect(compressCommandOutput(output, undefined)).toStrictEqual({ stdout: "same\n", stderr: "warn\n" });
});
