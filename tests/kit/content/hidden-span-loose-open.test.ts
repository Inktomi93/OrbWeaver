// A registered hidden name followed by a `name=` shape hides to the end of the body however it breaks. Prose does not.
// @subject packages/kit/src/content/index.ts

import {
  concealsBrokenHiddenTag,
  contentSpanRaw,
  createHiddenSpanStreamScrubber,
  HIDDEN_TAGS,
  projectBodyForPreview,
  projectBodyForSummary,
  scanHiddenSpans,
  stripHiddenSpans,
  tokenizeContent,
} from "@orb/kit/content";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const SECRET = "ledger";
const LEAD = "Before ";
const AGREEMENT_RUNS = 4000;
const MAX_FRAGMENTS = 9;
const LEHMER_MULTIPLIER = 48_271;
const LEHMER_MODULUS = 2_147_483_647;
// The longest attr name the walkers read whole.
const WINDOW_NAME = "k".repeat(64);
const OVER_HIDDEN_BOUND = "x".repeat(17_000);
const SHORT_TAG_LENGTH = 64;

const concealed: readonly (readonly [string, string])[] = [
  ["a first attr name past the identifier window", `Before <lie ${WINDOW_NAME}k="1" truth="${SECRET}"/> after`],
  ["a first attr name far past the identifier window", `Before <lie ${WINDOW_NAME}${WINDOW_NAME}="1" truth="${SECRET}"/> after`],
  ["an HTML-style close", `Before <lie truth="${SECRET}"> after`],
  ["an HTML-style close with its own end tag", `Before <lie truth="${SECRET}">a claim</lie> after`],
  ["prose after a well-formed attr", `Before <lie truth="${SECRET}" and then he left.`],
  ["an unquoted value", `Before <lie truth=${SECRET}> after`],
  ["a single-quoted value", `Before <lie truth='${SECRET}'> after`],
  ["a newline between attrs", `Before <lie character="W"\n truth="${SECRET}"/> after`],
  ["a newline before the first attr", `Before <lie\ntruth="${SECRET}"/> after`],
  ["no close before the end of the body", `Before <lie character="W"\n truth="${SECRET}`],
  ["an unquoted value that never closes", `Before <lie truth=${SECRET} and more words`],
  ["a trailing newline after an attr", `Before <lie truth="${SECRET}"\n`],
  ["the second registered name", `Before <ofilter reason="${SECRET}"> after`],
  ["a mixed-case name", `Before <Lie truth="${SECRET}"> after`],
  ["an upper-case name with no close", `Before <LIE truth=${SECRET} and more`],
  ["an upper-case name cut at the end", `Before <OFILTER reason="${SECRET}`],
  ["a non-ASCII attr name", `Before <lie véracité="${SECRET}"/> after`],
  ["a namespaced attr name", `Before <lie x:truth="${SECRET}"/> after`],
  ["a quoted attr name", `Before <lie "truth"="${SECRET}"/> after`],
  ["a non-ASCII attr name cut at the end", "Before <lie véraci"],
];

const closed: readonly (readonly [string, string])[] = [
  ["a mixed-case name", `<Lie truth="${SECRET}"/>`],
  ["an upper-case name", `<LIE truth="${SECRET}"/>`],
  ["an odd-case name", `<lIe character="W" truth="${SECRET}"/>`],
  ["the second registered name", `<oFilter reason="${SECRET}"/>`],
  ["an attr name that fills the identifier window", `<lie ${WINDOW_NAME}="${SECRET}"/>`],
];

const prose: readonly (readonly [string, string])[] = [
  ["a bare name in a sentence", "She will <lie down on the bed"],
  ["a name a later word shapes like an attr", "She will <lie down on the bed and rest a=b"],
  ["an HTML-style name alone", "She said <lie> and left"],
  ["a bare word closed like HTML", "She said <lie truth> and left"],
  ["an HTML-style element", `She said <lie>${SECRET}</lie> and left`],
  ["an upper-case HTML-style element", `She said <LIE>${SECRET}</LIE> and left`],
  ["an upper-case bare name", "She will <LIE down on the bed"],
  ["a word one short of the identifier window", `She will <lie ${WINDOW_NAME.slice(1)} on the bed`],
  ["a word ahead of an attr, by the first-word rule", `She will <lie secret truth="${SECRET}"/> and left`],
];

/** One stream of `body`, fed in the given pieces, as a member's bytes. */
function streamed(pieces: readonly string[]): string {
  const scrubber = createHiddenSpanStreamScrubber();
  return pieces.map((piece) => scrubber.push(piece)).join("") + scrubber.flush();
}

/** Every way a provider can cut the body in two, plus one byte at a time. */
function cutsOf(body: string): readonly (readonly string[])[] {
  return [...Array.from({ length: body.length + 1 }, (_, at) => [body.slice(0, at), body.slice(at)]), Array.from(body)];
}

test.each(concealed)("%s is hidden from members to the end of the body", (_name, body) => {
  expect(stripHiddenSpans(body)).toEqual({ content: LEAD, hadHidden: true });
  expect(projectBodyForSummary(body)).toBe(LEAD);
  expect(projectBodyForPreview(body)).toBe(LEAD.trim());
});

test.each(closed)("%s is one hidden tag on every plane that reads tags", (_name, tag) => {
  const body = `Before ${tag} after`;
  expect(stripHiddenSpans(body)).toEqual({ content: "Before  after", hadHidden: true });
  expect(projectBodyForSummary(body)).toBe("Before  after");
  expect(projectBodyForPreview(body)).toBe("Before after");
  expect(streamed(cutsOf(body)[Math.floor(body.length / 2)] ?? [])).toBe("Before  after");
  expect(streamed(Array.from(body))).toBe("Before  after");
  expect(tokenizeContent(body).map(contentSpanRaw).join("")).toBe(body);
});

test.each(closed)("%s reaches the reveal under its registered name", (_name, tag) => {
  const registered = new Set(HIDDEN_TAGS.map((def) => def.tag));
  expect(scanHiddenSpans(tag).map((span) => registered.has(span.tag))).toEqual([true]);
});

test.each(concealed)("%s stays literal on the render and wire grammar", (_name, body) => {
  const spans = tokenizeContent(body, { committed: true });
  expect(nonEmpty(spans).filter((span) => span.kind === "hidden")).toEqual([]);
  expect(spans.map(contentSpanRaw).join("")).toBe(body);
});

test.each(prose)("%s stays readable", (_name, body) => {
  expect(stripHiddenSpans(body)).toEqual({ content: body, hadHidden: false });
});

// No production stream flushes, so a tail the stream holds past the verdict never reaches a member.
test.each(prose)("%s reaches the stream without a flush", (_name, body) => {
  expect(createHiddenSpanStreamScrubber().push(body)).toBe(body);
});

test.each([...concealed.map(([, body]) => body), ...prose.map(([, body]) => body)])("the stream and the commit strip agree on every cut of %j", (body) => {
  const committed = stripHiddenSpans(body).content;
  for (const pieces of cutsOf(body)) {
    expect(streamed(pieces)).toBe(committed);
  }
});

// Only a tag that runs to the end of the body can be the cut itself. A complete tag past a bound has bytes after it.
test("a tag that broke or passed a bound counts always, and one left unfinished counts unless the output was cut off", () => {
  const broken = [
    `${LEAD}<lie truth="${SECRET}"> after`,
    `${LEAD}<LIE truth=${SECRET} and more`,
    `${LEAD}<lie\ntruth="${SECRET}"/>`,
    `${LEAD}<lie character="W"\n truth="${SECRET}`,
    `${LEAD}<lie truth="${OVER_HIDDEN_BOUND}"/> Three paragraphs members lose.`,
    `${LEAD}${"<l".repeat(12)}<lie a="1"/>${'ie a="1"/>'.repeat(12)} Three paragraphs members lose.`,
  ];
  const unfinished = [
    `${LEAD}<lie truth="${SECRET}`,
    `${LEAD}<LIE truth="${SECRET}\n\nThree paragraphs members lose.`,
    `${LEAD}<lie truth="C:\\"/>\n\nThree paragraphs members lose.`,
  ];
  const sound = [`${LEAD}<lie truth="${SECRET}"/>`, `${LEAD}<l<lie a="1"/>ie truth="${SECRET}"/> after`, ...prose.map(([, text]) => text), "plain"];
  for (const cutOff of [false, true]) {
    expect(nonEmpty(broken).filter((body) => !concealsBrokenHiddenTag(body, cutOff))).toEqual([]);
    expect(nonEmpty(sound).filter((body) => concealsBrokenHiddenTag(body, cutOff))).toEqual([]);
  }
  expect(nonEmpty(unfinished).filter((body) => !concealsBrokenHiddenTag(body, false))).toEqual([]);
  expect(nonEmpty(unfinished).filter((body) => concealsBrokenHiddenTag(body, true))).toEqual([]);
});

test("a prefix cut in front of a held open keeps the prose the commit strip keeps", () => {
  const body = `${LEAD}<lie<lie truth="${SECRET}`;
  expect(stripHiddenSpans(body).content).toBe(`${LEAD}<lie`);
  for (const pieces of cutsOf(body)) {
    expect(streamed(pieces)).toBe(`${LEAD}<lie`);
  }
});

test("the stream and the commit strip agree across seeded random tag fragments", () => {
  const fragments = [
    "<lie",
    "<ofilter",
    "<li",
    "<",
    "<Lie",
    "<LIE",
    "<lIe",
    "<oFilter",
    "<OFILTER",
    "<L",
    "<LI",
    "<OF",
    " ",
    "\n",
    'truth="x"',
    "truth=x",
    "truth=",
    'a="',
    ">",
    "/>",
    "/",
    '"',
    "'",
    "\\",
    "down",
    "=",
    "</lie>",
    "text",
  ];
  let state = LEHMER_MULTIPLIER;
  const next = (bound: number): number => {
    state = (state * LEHMER_MULTIPLIER) % LEHMER_MODULUS;
    return state % bound;
  };
  for (let run = 0; run < AGREEMENT_RUNS; run += 1) {
    const body = Array.from({ length: 1 + next(MAX_FRAGMENTS) }, () => fragments[next(fragments.length)]).join("");
    const at = next(body.length + 1);
    const committed = stripHiddenSpans(body).content;
    expect(streamed([body]), body).toBe(committed);
    expect(streamed([body.slice(0, at), body.slice(at)]), body).toBe(committed);
    expect(streamed(Array.from(body)), body).toBe(committed);
  }
});

test("a continue delimiter that lands between attrs decides the verdict on the stream as it does at commit", () => {
  const stored = `${LEAD}<lie character="W"`;
  const addition = ` truth="${SECRET}"/> after`;
  expect(streamed([`${stored}\n`, addition])).toBe(stripHiddenSpans(`${stored}\n${addition}`).content);
});

/** A whole `<lie truth="…"/>` exactly `length` bytes long. */
function tagOfLength(length: number): string {
  const head = '<lie truth="';
  const close = '"/>';
  return `${head}${"x".repeat(length - head.length - close.length)}${close}`;
}

const recognised = (length: number): boolean => stripHiddenSpans(`${LEAD}${tagOfLength(length)} after`).content.endsWith(" after");

// The bound is found from the strip itself: the shortest whole tag it no longer reads as a tag. A walk that reads its
// close past the bound recognises a tag the stream has already concealed for outgrowing that bound.
test("around the hidden scan bound, the stream and the commit strip agree on a tag whose close arrives last", () => {
  let shortest = SHORT_TAG_LENGTH;
  let longest = OVER_HIDDEN_BOUND.length;
  // Controls: a short tag is a tag, and one past the bound is not, so the search brackets the bound.
  expect(recognised(shortest)).toBe(true);
  expect(recognised(longest)).toBe(false);
  while (longest - shortest > 1) {
    const middle = Math.floor((shortest + longest) / 2);
    if (recognised(middle)) {
      shortest = middle;
    } else {
      longest = middle;
    }
  }
  for (let length = longest - 3; length <= longest + 3; length += 1) {
    const body = `${LEAD}${tagOfLength(length)} after`;
    const committed = stripHiddenSpans(body).content;
    const closeAt = LEAD.length + length;
    for (let held = 1; held <= '"/>'.length; held += 1) {
      expect(streamed([body.slice(0, closeAt - held), body.slice(closeAt - held)]), `${String(length)} bytes, ${String(held)} held`).toBe(committed);
    }
  }
});
