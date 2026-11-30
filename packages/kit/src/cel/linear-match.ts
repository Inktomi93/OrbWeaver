// The matcher behind CEL's `string.matches`. A native RegExp backtracks, and one sync thread cannot interrupt it: 29
// characters of `^(a+)+$` hold the thread for seconds, in the browser and on the server alike. This matcher compiles
// the pattern to a Thompson NFA and runs every live state in lockstep over the subject. All of its work is charged to
// the caller's meter, which throws when the evaluation's budget is spent: one unit per pattern code unit parsed, one
// per instruction compiled, and at each subject position one per live state tested plus one per instruction the
// epsilon closure pops. Testing a unit is constant work, because a bracket class is sorted ranges searched by halving
// plus at most the six named sets. So the matcher's time is linear in what it charges, whatever the pattern's shape.
//
// SYNTAX AND SEMANTICS are JavaScript's RegExp without flags, which is what `matches` ran before: UTF-16 code units,
// `.` excluding line terminators, `^` and `$` at the subject's ends only, an unanchored search, and the lenient
// literal readings of a stray `{`, `}` or `]` and of an unknown escape; inside a class, `\c` before a digit or `_` names a
// control character (Annex B). The answer is a boolean, so a lazy quantifier reads as greedy and a group captures
// nothing. Refused as a syntax error: backreferences (`\1` to `\9`, `\k`), octal escapes and lookaround, which no NFA
// runs in linear time, inline modifier groups such as `(?i:)`, and a group name that two groups reachable in one match
// share (JavaScript refuses it; the same name in different alternatives is allowed). A counted repetition above
// `MAX_REPEAT` is refused, as RE2, the syntax CEL names, refuses it, and so is a group nested deeper than `MAX_NESTING`:
// the parser and the compiler recurse once per level, and the pattern is any string a program built.
//
// The named sets (`\d`, `\w`, `\s`, `.`) test one code unit with the native class of the same name. A one-unit test
// cannot backtrack, and it keeps each set exactly JavaScript's.

/** A pattern this matcher refuses: a JavaScript syntax error, or a construct it does not run. */
export class PatternRefusal extends Error {}

// Spends `units` of the evaluation's budget; throws when the budget is spent.
type ChargeMeter = (units: number) => void;

// RE2's own ceiling on a counted repetition.
const MAX_REPEAT = 1000;

// How deep groups may nest. Real patterns nest a handful; a deep one would end in a stack overflow, not a refusal.
const MAX_NESTING = 256;

// Whether one code unit belongs to a set.
type UnitTest = (code: number) => boolean;

function nativeSet(pattern: RegExp): UnitTest {
  return (code): boolean => pattern.test(String.fromCharCode(code));
}

const DIGIT: UnitTest = nativeSet(/\d/);
const WORD: UnitTest = nativeSet(/\w/);
const SPACE: UnitTest = nativeSet(/\s/);
const NOT_LINE_TERMINATOR: UnitTest = nativeSet(/./);

function negate(test: UnitTest): UnitTest {
  return (code): boolean => !test(code);
}

// The escapes that name a set, outside a class and inside one. A Map: the keys are case-significant escape letters.
const SET_ESCAPES: ReadonlyMap<string, UnitTest> = new Map([
  ["d", DIGIT],
  ["D", negate(DIGIT)],
  ["w", WORD],
  ["W", negate(WORD)],
  ["s", SPACE],
  ["S", negate(SPACE)],
]);

const CONTROL_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
  ["f", "\f"],
  ["0", "\0"],
]);

// `\b` inside a class is the backspace character.
const BACKSPACE = "\b";
const HEX_RADIX = 16;
const CONTROL_MODULUS = 32;
const HEX_BYTE_DIGITS = 2;
const HEX_UNIT_DIGITS = 4;
const HEX_ESCAPE_DIGITS: ReadonlyMap<string, number> = new Map([
  ["x", HEX_BYTE_DIGITS],
  ["u", HEX_UNIT_DIGITS],
]);

const ASSERT_KINDS = ["start", "end", "word-boundary", "not-word-boundary"] as const;
type AssertKind = (typeof ASSERT_KINDS)[number];

type PatternNode =
  | { readonly kind: "empty" }
  | { readonly kind: "unit"; readonly accepts: UnitTest }
  | { readonly kind: "assert"; readonly assert: AssertKind }
  | { readonly kind: "concat"; readonly items: readonly PatternNode[] }
  | { readonly kind: "alt"; readonly items: readonly PatternNode[] }
  | { readonly kind: "repeat"; readonly node: PatternNode; readonly min: number; readonly max: number | null };

type Instruction =
  | { readonly op: "unit"; readonly accepts: UnitTest }
  | { readonly op: "split"; readonly to: number; readonly alt: number }
  | { readonly op: "jump"; readonly to: number }
  | { readonly op: "assert"; readonly assert: AssertKind }
  | { readonly op: "match" };

interface Bounds {
  readonly min: number;
  readonly max: number | null;
}

const EMPTY: PatternNode = { kind: "empty" };

function unitOf(char: string): number {
  return char.charCodeAt(0);
}

function exactly(code: number): UnitTest {
  return (candidate): boolean => candidate === code;
}

function literal(code: number): PatternNode {
  return { kind: "unit", accepts: exactly(code) };
}

// The bounds a `{n}`, `{n,}` or `{n,m}` count spells.
function countedBounds(min: number, comma: string | undefined, max: string | undefined): Bounds {
  if (comma === undefined) {
    return { min, max: min };
  }
  return { min, max: max === undefined || max === "" ? null : Number(max) };
}

const COUNTED_QUANTIFIER = /^\{(\d+)(,(\d*))?\}/;

// A recursive-descent reader of the pattern, one code unit at a time.
class PatternParser {
  #pos = 0;
  #depth = 0;
  // The capture names the match path being read has seen; an alternation gives each branch its own copy.
  #names = new Set<string>();
  readonly #source: string;

  // The parse is charged for its source: a class sorts its ranges, and the source is any string a program built.
  constructor(source: string, charge: ChargeMeter) {
    charge(source.length);
    this.#source = source;
  }

  parse(): PatternNode {
    const node = this.#alternation();
    if (this.#pos < this.#source.length) {
      // Only an unmatched `)` stops the top-level alternation before the end.
      throw new PatternRefusal("Unmatched ')'");
    }
    return node;
  }

  #peek(offset = 0): string | undefined {
    return this.#source[this.#pos + offset];
  }

  // Two groups with one name are an error only when one match can reach both, so each branch starts from the names seen
  // before the alternation and the names after it are the union of the branches'.
  #alternation(): PatternNode {
    const before = this.#names;
    const after = new Set(before);
    const items: PatternNode[] = [];
    do {
      if (items.length > 0) {
        this.#pos += 1;
      }
      this.#names = new Set(before);
      items.push(this.#sequence());
      for (const name of this.#names) {
        after.add(name);
      }
    } while (this.#peek() === "|");
    this.#names = after;
    return items.length === 1 ? (items[0] ?? EMPTY) : { kind: "alt", items };
  }

  #sequence(): PatternNode {
    const items: PatternNode[] = [];
    for (let next = this.#peek(); next !== undefined && next !== "|" && next !== ")"; next = this.#peek()) {
      items.push(this.#quantified());
    }
    return { kind: "concat", items };
  }

  #quantified(): PatternNode {
    const atom = this.#atom();
    const bounds = this.#quantifier();
    if (bounds === null) {
      return atom;
    }
    if (atom.kind === "assert") {
      throw new PatternRefusal("Nothing to repeat");
    }
    // A trailing `?` makes the quantifier lazy, which a boolean answer cannot tell from greedy.
    if (this.#peek() === "?") {
      this.#pos += 1;
    }
    return { kind: "repeat", node: atom, ...bounds };
  }

  // The quantifier at the cursor, consumed, or null when there is none.
  #quantifier(): Bounds | null {
    const next = this.#peek();
    if (next === "*" || next === "+" || next === "?") {
      this.#pos += 1;
      return { min: next === "+" ? 1 : 0, max: next === "?" ? 1 : null };
    }
    return next === "{" ? this.#countedQuantifier() : null;
  }

  // A `{` that does not open a valid count is a literal, as JavaScript reads it, so this answers null for it.
  #countedQuantifier(): Bounds | null {
    const counted = COUNTED_QUANTIFIER.exec(this.#source.slice(this.#pos));
    if (counted === null) {
      return null;
    }
    this.#pos += counted[0].length;
    const bounds = countedBounds(Number(counted[1]), counted[2], counted[3]);
    if (bounds.max !== null && bounds.max < bounds.min) {
      throw new PatternRefusal("numbers out of order in {} quantifier");
    }
    if (Math.max(bounds.min, bounds.max ?? 0) > MAX_REPEAT) {
      throw new PatternRefusal(`a repetition count above ${MAX_REPEAT}`);
    }
    return bounds;
  }

  #atom(): PatternNode {
    const char = this.#peek();
    switch (char) {
      case "(":
        return this.#group();
      case "[":
        return this.#bracketClass();
      case "\\":
        return this.#escape();
      case ".":
        this.#pos += 1;
        return { kind: "unit", accepts: NOT_LINE_TERMINATOR };
      case "^":
      case "$":
        this.#pos += 1;
        return { kind: "assert", assert: char === "^" ? "start" : "end" };
      case "*":
      case "+":
      case "?":
        throw new PatternRefusal("Nothing to repeat");
      case "{":
        if (this.#countedQuantifier() !== null) {
          throw new PatternRefusal("Nothing to repeat");
        }
        this.#pos += 1;
        return literal(unitOf(char));
      case undefined:
        return EMPTY;
      default:
        this.#pos += 1;
        return literal(unitOf(char));
    }
  }

  #group(): PatternNode {
    this.#pos += 1;
    this.#depth += 1;
    if (this.#depth > MAX_NESTING) {
      throw new PatternRefusal(`groups nested deeper than ${MAX_NESTING}`);
    }
    if (this.#peek() === "?") {
      this.#groupPrefix();
    }
    const inner = this.#alternation();
    if (this.#peek() !== ")") {
      throw new PatternRefusal("Unterminated group");
    }
    this.#pos += 1;
    this.#depth -= 1;
    return inner;
  }

  // Consumes a `(?` group's prefix: a non-capturing `?:` or a named `?<name>`. Every other prefix is refused.
  #groupPrefix(): void {
    const kind = this.#peek(1);
    const lookbehind = kind === "<" && (this.#peek(2) === "=" || this.#peek(2) === "!");
    if (kind === "=" || kind === "!" || lookbehind) {
      throw new PatternRefusal("lookaround is not supported");
    }
    if (kind === ":") {
      this.#pos += 2;
      return;
    }
    if (kind !== "<") {
      throw new PatternRefusal("Invalid group");
    }
    const close = this.#source.indexOf(">", this.#pos);
    const name = close === -1 ? "" : this.#source.slice(this.#pos + 2, close);
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
      throw new PatternRefusal("Invalid capture group name");
    }
    if (this.#names.has(name)) {
      throw new PatternRefusal("Duplicate capture group name");
    }
    this.#names.add(name);
    this.#pos = close + 1;
  }

  // An escape outside a bracket class.
  #escape(): PatternNode {
    this.#pos += 1;
    const char = this.#peek();
    if (char === undefined) {
      throw new PatternRefusal("\\ at end of pattern");
    }
    if (char === "b" || char === "B") {
      this.#pos += 1;
      return { kind: "assert", assert: char === "b" ? "word-boundary" : "not-word-boundary" };
    }
    if (char === "k") {
      throw new PatternRefusal("backreferences are not supported");
    }
    const named = SET_ESCAPES.get(char);
    if (named !== undefined) {
      this.#pos += 1;
      return { kind: "unit", accepts: named };
    }
    return literal(this.#escapedUnit());
  }

  // The code unit an escape names, its backslash already consumed. An unknown escape is its own character.
  #escapedUnit(): number {
    const char = this.#peek() ?? "";
    this.#pos += 1;
    if (/\d/.test(char) && (char !== "0" || /\d/.test(this.#peek() ?? ""))) {
      throw new PatternRefusal("backreferences and octal escapes are not supported");
    }
    const control = CONTROL_ESCAPES.get(char);
    if (control !== undefined) {
      return unitOf(control);
    }
    if (char === "c") {
      return this.#controlLetter();
    }
    return this.#hexEscape(char) ?? unitOf(char);
  }

  // `\cX` names X's control character. JavaScript reads a `\c` without a letter as a backslash, then `c`.
  #controlLetter(): number {
    const letter = this.#peek() ?? "";
    if (!/[A-Za-z]/.test(letter)) {
      this.#pos -= 1;
      return unitOf("\\");
    }
    this.#pos += 1;
    return unitOf(letter) % CONTROL_MODULUS;
  }

  // `\xHH` and `\uHHHH`; null when the digits do not follow, so the escape is its own letter.
  #hexEscape(char: string): number | null {
    const digits = HEX_ESCAPE_DIGITS.get(char);
    if (digits === undefined) {
      return null;
    }
    const hex = this.#source.slice(this.#pos, this.#pos + digits);
    if (hex.length !== digits || !/^[0-9A-Fa-f]+$/.test(hex)) {
      return null;
    }
    this.#pos += digits;
    return Number.parseInt(hex, HEX_RADIX);
  }

  #bracketClass(): PatternNode {
    this.#pos += 1;
    const negated = this.#peek() === "^";
    if (negated) {
      this.#pos += 1;
    }
    const parts: ClassParts = { ranges: [], sets: new Set() };
    while (this.#peek() !== "]") {
      if (this.#peek() === undefined) {
        throw new PatternRefusal("Unterminated character class");
      }
      this.#classMember(parts);
    }
    this.#pos += 1;
    const inClass = classTest(parts);
    return { kind: "unit", accepts: negated ? negate(inClass) : inClass };
  }

  // One class item: a unit, a range, or a set. A range with a set at either end reads its `-` as a literal.
  #classMember(parts: ClassParts): void {
    const from = this.#classAtom();
    if (this.#peek() !== "-" || this.#peek(1) === "]" || this.#peek(1) === undefined) {
      addClassAtom(parts, from);
      return;
    }
    this.#pos += 1;
    const to = this.#classAtom();
    if (typeof from !== "number" || typeof to !== "number") {
      addClassAtom(parts, from);
      addClassAtom(parts, unitOf("-"));
      addClassAtom(parts, to);
      return;
    }
    if (to < from) {
      throw new PatternRefusal("Range out of order in character class");
    }
    parts.ranges.push([from, to]);
  }

  // One class atom: a code unit, or the set a class escape names.
  #classAtom(): number | UnitTest {
    const char = this.#peek() ?? "";
    this.#pos += 1;
    if (char !== "\\") {
      return unitOf(char);
    }
    const escaped = this.#peek();
    if (escaped === undefined) {
      throw new PatternRefusal("\\ at end of pattern");
    }
    const named = SET_ESCAPES.get(escaped);
    if (named !== undefined) {
      this.#pos += 1;
      return named;
    }
    if (escaped === "b" || escaped === "-") {
      this.#pos += 1;
      return unitOf(escaped === "b" ? BACKSPACE : escaped);
    }
    // Annex B: inside a class `\c` also takes a digit or `_`, which outside a class it does not.
    const controlled = escaped === "c" ? this.#peek(1) : undefined;
    if (controlled !== undefined && /[\d_]/.test(controlled)) {
      this.#pos += 2;
      return unitOf(controlled) % CONTROL_MODULUS;
    }
    return this.#escapedUnit();
  }
}

// A bracket class as it is read: inclusive code-unit ranges, and the named sets, each held once.
interface ClassParts {
  readonly ranges: (readonly [from: number, to: number])[];
  readonly sets: Set<UnitTest>;
}

function addClassAtom(parts: ClassParts, atom: number | UnitTest): void {
  if (typeof atom === "number") {
    parts.ranges.push([atom, atom]);
  } else {
    parts.sets.add(atom);
  }
}

// Whether a code unit lies in one of the sorted, disjoint ranges `starts[i]..ends[i]`, found by halving.
function inRanges(starts: readonly number[], ends: readonly number[], code: number): boolean {
  let low = 0;
  let high = starts.length - 1;
  while (low <= high) {
    const mid = Math.trunc((low + high) / 2);
    if ((starts[mid] ?? code) > code) {
      high = mid - 1;
    } else if ((ends[mid] ?? code) < code) {
      low = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

// The class's test: its ranges sorted and merged once, so a test costs a halving search, not a scan of its members.
function classTest(parts: ClassParts): UnitTest {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const [from, to] of parts.ranges.toSorted((a, b) => a[0] - b[0])) {
    const last = ends.length - 1;
    const lastEnd = ends[last];
    if (lastEnd !== undefined && from <= lastEnd + 1) {
      ends[last] = Math.max(lastEnd, to);
    } else {
      starts.push(from);
      ends.push(to);
    }
  }
  const sets = [...parts.sets];
  return (code): boolean => inRanges(starts, ends, code) || sets.some((set) => set(code));
}

// Lowers the tree to a program. Every emitted instruction is charged, so a counted repetition that would expand past
// the budget is refused while it expands, before the program is whole.
class Compiler {
  readonly program: Instruction[] = [];
  readonly #charge: ChargeMeter;

  constructor(charge: ChargeMeter) {
    this.#charge = charge;
  }

  #emit(instruction: Instruction): number {
    this.#charge(1);
    this.program.push(instruction);
    return this.program.length - 1;
  }

  // A forward split or jump is emitted as a placeholder and patched once the code it skips is emitted.
  #placeholder(): number {
    return this.#emit({ op: "match" });
  }

  compile(node: PatternNode): void {
    switch (node.kind) {
      case "empty":
        return;
      case "unit":
        this.#emit({ op: "unit", accepts: node.accepts });
        return;
      case "assert":
        this.#emit({ op: "assert", assert: node.assert });
        return;
      case "concat":
        for (const item of node.items) {
          this.compile(item);
        }
        return;
      case "alt":
        this.#alternation(node.items);
        return;
      case "repeat":
        this.#repeat(node.node, node.min, node.max);
        return;
      default:
        assertNeverNode(node);
    }
  }

  #alternation(items: readonly PatternNode[]): void {
    const exits: number[] = [];
    const last = items.length - 1;
    for (const [index, item] of items.entries()) {
      if (index === last) {
        this.compile(item);
        break;
      }
      const split = this.#placeholder();
      this.compile(item);
      exits.push(this.#placeholder());
      this.program[split] = { op: "split", to: split + 1, alt: this.program.length };
    }
    for (const exit of exits) {
      this.program[exit] = { op: "jump", to: this.program.length };
    }
  }

  #repeat(body: PatternNode, min: number, max: number | null): void {
    for (let i = 0; i < min; i += 1) {
      this.compile(body);
    }
    if (max === null) {
      const loop = this.#placeholder();
      this.compile(body);
      this.#emit({ op: "jump", to: loop });
      this.program[loop] = { op: "split", to: loop + 1, alt: this.program.length };
      return;
    }
    const skips: number[] = [];
    for (let i = min; i < max; i += 1) {
      skips.push(this.#placeholder());
      this.compile(body);
    }
    for (const skip of skips) {
      this.program[skip] = { op: "split", to: skip + 1, alt: this.program.length };
    }
  }
}

function assertNeverNode(node: never): never {
  throw new Error(`unhandled pattern node ${JSON.stringify(node)}`);
}

function isWordAt(subject: string, pos: number): boolean {
  return pos >= 0 && pos < subject.length && WORD(subject.charCodeAt(pos));
}

function assertHolds(kind: AssertKind, subject: string, pos: number): boolean {
  switch (kind) {
    case "start":
      return pos === 0;
    case "end":
      return pos === subject.length;
    case "word-boundary":
      return isWordAt(subject, pos - 1) !== isWordAt(subject, pos);
    case "not-word-boundary":
      return isWordAt(subject, pos - 1) === isWordAt(subject, pos);
    default:
      return assertNeverAssert(kind);
  }
}

function assertNeverAssert(kind: never): never {
  throw new Error(`unhandled assertion ${String(kind)}`);
}

// One position's live states: the program counters a thread waits at, each once.
interface StateList {
  readonly pcs: number[];
  matched: boolean;
}

// Where a closure is taken: the subject position, the generation stamp its counters are marked with, and the meter
// its pops are charged to.
interface ClosureSite {
  readonly subject: string;
  readonly pos: number;
  readonly marks: Int32Array;
  readonly generation: number;
  readonly charge: ChargeMeter;
}

// Adds the thread at `start` and every state it reaches without consuming a unit. `marks` holds the generation each
// counter was last added in, so a counter joins a list once and an empty loop such as `(a*)*` terminates. Every pop is
// charged, a marked one too: a program of nested empty repeats is all splits, which no live state would count.
function addThread(program: readonly Instruction[], into: StateList, start: number, site: ClosureSite): void {
  const pending = [start];
  let popped = 0;
  for (let pc = pending.pop(); pc !== undefined; pc = pending.pop()) {
    popped += 1;
    const instruction = program[pc];
    if (instruction === undefined || site.marks[pc] === site.generation) {
      continue;
    }
    site.marks[pc] = site.generation;
    switch (instruction.op) {
      case "jump":
        pending.push(instruction.to);
        break;
      case "split":
        pending.push(instruction.alt, instruction.to);
        break;
      case "assert":
        if (assertHolds(instruction.assert, site.subject, site.pos)) {
          pending.push(pc + 1);
        }
        break;
      case "match":
        into.matched = true;
        break;
      case "unit":
        into.pcs.push(pc);
        break;
      default:
        assertNeverInstruction(instruction);
    }
  }
  // One closure pops at most twice the program, which the compile already charged, so one charge per closure suffices.
  site.charge(popped);
}

function assertNeverInstruction(instruction: never): never {
  throw new Error(`unhandled instruction ${JSON.stringify(instruction)}`);
}

function compilePattern(pattern: string, charge: ChargeMeter): readonly Instruction[] {
  const compiler = new Compiler(charge);
  compiler.compile(new PatternParser(pattern, charge).parse());
  compiler.program.push({ op: "match" });
  return compiler.program;
}

/** Whether `pattern` matches anywhere in `subject`, under JavaScript's flagless RegExp reading. Throws
 *  {@link PatternRefusal} for a pattern it does not run, and lets the meter's own throw through. */
export function linearMatches(subject: string, pattern: string, charge: ChargeMeter): boolean {
  const program = compilePattern(pattern, charge);
  const marks = new Int32Array(program.length);
  let generation = 1;
  let current: StateList = { pcs: [], matched: false };
  addThread(program, current, 0, { subject, pos: 0, marks, generation, charge });
  for (let pos = 0; !current.matched; pos += 1) {
    if (pos === subject.length) {
      return false;
    }
    charge(current.pcs.length + 1);
    const code = subject.charCodeAt(pos);
    generation += 1;
    const next: StateList = { pcs: [], matched: false };
    const site: ClosureSite = { subject, pos: pos + 1, marks, generation, charge };
    for (const pc of current.pcs) {
      const instruction = program[pc];
      if (instruction?.op === "unit" && instruction.accepts(code)) {
        addThread(program, next, pc + 1, site);
      }
    }
    // The search is unanchored: a match may start at every position.
    addThread(program, next, 0, site);
    current = next;
  }
  return true;
}
