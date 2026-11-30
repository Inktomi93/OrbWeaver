// Deterministic compression of command output for a model's copy (D366). No model and no randomness: the same output
// always compresses to the same text, so two turns over one transcript send the same bytes.
//
// The scrub drops only what a reader loses nothing by: terminal escapes, carriage-return overwrites, pretty-printed
// JSON whitespace, blank-line runs, runs of one repeated line, and runs of passing-test or progress lines. A line that
// looks like a failure never joins a run, so a failure inside a run of passes stays where it was. Past a size bound,
// elision keeps the head, the tail and the failure-looking lines from the middle, each verbatim.
//
// Never compress text the model may edit against: the caller passes a file read or an edit result through unchanged.

/** Consecutive identical lines that collapse into one line with a count. */
export const REPEAT_COLLAPSE_MIN = 4;

/** Consecutive passing-test or progress lines that collapse into one summary line. */
export const PASS_RUN_COLLAPSE_MIN = 5;

/** Characters past which elision keeps only the head, the tail and the failure-looking middle lines. */
export const ELIDE_AFTER_CHARS = 16_384;

/** Lines elision keeps from each end. */
export const ELIDE_EDGE_LINES = 40;

/** Failure-looking lines elision keeps from the middle. */
export const ELIDE_MIDDLE_FAILURES_MAX = 30;

/** Characters of one line elision keeps; a longer line keeps its two ends. */
export const ELIDE_LINE_CHARS_MAX = 400;

/** What the model gets in place of output that repeats the previous run of the same command. */
export const REPEATED_OUTPUT_MARKER = "[same output as the previous run of this command]";

/** One command's output. */
export interface CommandOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

// CSI sequences (colors, cursor moves), OSC sequences (titles, links) ended by BEL or ST, and the two-byte escapes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the subject is terminal control sequences.
const ANSI = /\u001B\[[\d:;<=>?]*[ !"#$%&'()*+,\-./]*[@A-Za-z[\\\]^_`{|}~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B[@A-Z\\\]^_]/gu;
const FAILURE = /\b(?:errors?|fail(?:s|ed|ing|ure|ures)?|fatal|panic(?:ked)?|exception|traceback|not ok|TS\d{4})\b|[✗✘×]/iu;
const PASS = /^\s*(?:[✓✔√]|ok\b|pass(?:ed)?\b|\[pass\])/iu;
const PROGRESS = /(?:^|\s)\d{1,3}(?:\.\d+)?%(?:\s|$)|\[[#=>.\- ]{6,}\]/u;

function isFailure(line: string): boolean {
  return FAILURE.test(line);
}

function isPassOrProgress(line: string): boolean {
  return !isFailure(line) && (PASS.test(line) || PROGRESS.test(line));
}

// A terminal shows only what follows a line's last carriage return.
function overwritten(line: string): string {
  const at = line.lastIndexOf("\r");
  return at === -1 ? line : line.slice(at + 1);
}

// Whitespace outside JSON strings goes; string contents, numbers and key order stay byte for byte, which a parse and
// re-serialize would not promise for a large integer.
function minifiedJson(text: string): string | undefined {
  const body = text.trim();
  // Only a multi-line object or array has pretty-printing to drop.
  if (!/^[[{].*\n/su.test(body)) {
    return undefined;
  }
  try {
    JSON.parse(body);
  } catch (error) {
    // Text that is not JSON keeps its other scrubs; anything but a parse refusal is a fault.
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    return undefined;
  }
  const out = withoutJsonWhitespace(body);
  return text.endsWith("\n") ? `${out}\n` : out;
}

// A JSON string, escapes included, or a whitespace run outside one. `body` is valid JSON, so every string the
// pattern finds opens and closes where JSON says it does.
const JSON_STRING_OR_SPACE = /"(?:[^"\\]|\\.)*"|\s+/gsu;

function withoutJsonWhitespace(body: string): string {
  return body.replaceAll(JSON_STRING_OR_SPACE, (match) => (match.startsWith('"') ? match : ""));
}

function collapsedRuns(lines: readonly string[]): string[] {
  const out: string[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    let same = at + 1;
    while (same < lines.length && lines[same] === line) {
      same += 1;
    }
    if (same - at >= REPEAT_COLLAPSE_MIN) {
      out.push(`${line} [repeated ${String(same - at)} times]`);
      at = same;
      continue;
    }
    let run = at;
    while (run < lines.length && isPassOrProgress(lines[run] ?? "")) {
      run += 1;
    }
    if (run - at >= PASS_RUN_COLLAPSE_MIN) {
      out.push(`[${String(run - at)} passing or progress lines; last: ${(lines[run - 1] ?? "").trim()}]`);
      at = run;
      continue;
    }
    out.push(line);
    at += 1;
  }
  return out;
}

function withoutBlankRuns(lines: readonly string[]): string[] {
  return lines.filter((line, at) => line.trim() !== "" || at === 0 || (lines[at - 1] ?? "").trim() !== "");
}

/** The lossless scrub: escapes, overwrites, JSON whitespace, blank runs, repeated lines and pass or progress runs. */
export function scrubOutput(text: string): string {
  const plain = text.replaceAll("\r\n", "\n").split("\n").map(overwritten).join("\n").replaceAll(ANSI, "");
  const json = minifiedJson(plain);
  if (json !== undefined) {
    return json;
  }
  return collapsedRuns(withoutBlankRuns(plain.split("\n"))).join("\n");
}

function cutLine(line: string): string {
  if (line.length <= ELIDE_LINE_CHARS_MAX) {
    return line;
  }
  const edge = Math.floor(ELIDE_LINE_CHARS_MAX / 2);
  return `${line.slice(0, edge)}[${String(line.length - 2 * edge)} chars elided]${line.slice(-edge)}`;
}

// Past the bound, keep the head, the tail and the capped failure-looking middle lines, with a marker for each gap; a
// kept line past the line bound keeps its two ends.
function elideOutput(text: string): string {
  if (text.length <= ELIDE_AFTER_CHARS) {
    return text;
  }
  const lines = text.split("\n");
  if (lines.length <= 2 * ELIDE_EDGE_LINES) {
    return lines.map(cutLine).join("\n");
  }
  const middleEnd = lines.length - ELIDE_EDGE_LINES;
  const kept: number[] = [];
  for (let at = ELIDE_EDGE_LINES; at < middleEnd && kept.length < ELIDE_MIDDLE_FAILURES_MAX; at += 1) {
    if (isFailure(lines[at] ?? "")) {
      kept.push(at);
    }
  }
  const out = lines.slice(0, ELIDE_EDGE_LINES);
  let next = ELIDE_EDGE_LINES;
  for (const at of [...kept, middleEnd]) {
    if (at > next) {
      out.push(`[${String(at - next)} lines elided]`);
    }
    if (at < middleEnd) {
      out.push(lines[at] ?? "");
    }
    next = at + 1;
  }
  out.push(...lines.slice(middleEnd));
  return out.map(cutLine).join("\n");
}

/** The scrub, then elision. */
export function compressOutput(text: string): string {
  return elideOutput(scrubOutput(text));
}

/** The model's copy of a command's output: {@link REPEATED_OUTPUT_MARKER} when it repeats `previous` exactly, else each
 *  stream compressed. */
export function compressCommandOutput(current: CommandOutput, previous: CommandOutput | undefined): Pick<CommandOutput, "stdout" | "stderr"> {
  if (previous !== undefined && previous.stdout === current.stdout && previous.stderr === current.stderr && previous.exitCode === current.exitCode) {
    return { stdout: `${REPEATED_OUTPUT_MARKER}\n`, stderr: "" };
  }
  return { stdout: compressOutput(current.stdout), stderr: compressOutput(current.stderr) };
}
