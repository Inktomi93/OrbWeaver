// E2E (@live): the familiar answers five questions a user really asks about Settings, and each answer is judged on what
// the HOST holds — the tool the turn called, the names the settings catalog prints, the keys the settings schema defines
// — never on whether the prose reads well.
//
// 4586's fixed set: appearance in general · making a theme · "glass and plate" · the chat styles · adding a connection.
// Each case hatches its own familiar on the scorecard arm (`E2E_BUDDY_SCORECARD_MODEL`), asks its question through the
// chat door the Den itself calls, and reads the turn back off the transcript. A case stamps `<model> | <case> | pass`
// once its facts hold, so one run's output carries its own scoreboard; a case that fails stamps nothing, and that
// absence is its row.
//
// NO BROWSER HERE, ON PURPOSE: the subject is one chat turn, and the host's record of that turn is the transcript. A page
// would only re-render the words under judgement.
//
//   E2E_LIVE=1 E2E_ALLOW_DEV_TARGET=0 E2E_PORT_OFFSET=30 \
//   E2E_LOCAL_ENGINE_URL=<your engine's OpenAI-compatible base URL, /v1 included> \
//   E2E_LOCAL_ENGINE_MODEL=<the lane the stack's chat binding names> \
//   E2E_BUDDY_SCORECARD_MODEL=anthropic:claude-sonnet-5 \
//   pnpm exec playwright test --config=playwright.config.ts tests/e2e/live-buddy-settings.spec.ts --project=single-user
//
// The hosted arm names a local lane too: the setup binds the stack's chat role to the engine and refuses to discover
// which lane that is (a `/v1/models` request on llama-swap unloads whatever model another run holds). A local run names
// the same lane as its scorecard arm — `E2E_BUDDY_SCORECARD_MODEL=qwen3.8-flash-next` — so the setup and the cases agree.
//
// Skipped without `E2E_LIVE=1` (`playwright.config.ts` drops `@live`).

import { APPEARANCE_BACKGROUND_FITS, BLUR_SURFACES, OS_PREFERENCE_MODES } from "@orb/contracts/settings";
import type { CatalogGroup, CatalogLeaf, CatalogSection } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { THEME_CHAT_STYLES, THEME_DENSITIES } from "@orb/contracts/theme";
import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import { nonEmpty } from "@orb/testkit/iso";
import { buddySettingsReference } from "#server/domain/buddy/substrate/index.ts";
import { buddyRig, scorecardArm } from "./support/buddy.ts";
import { expect, test } from "./support/corpus-test.ts";
import { BUDDY_PHONE_PROJECT } from "./support/modes.ts";
import { CASE_TWO_LIVE_TURNS_MS } from "./support/timeouts.ts";
import type { TrpcClientOutput } from "./support/trpc.ts";
import { trpc } from "./support/trpc.ts";

const SCORECARD_ANNOTATION = "buddy-settings-help";

// One hatch (a live soul call) plus the answering turn: the ladder's rung for two live turns.
const CASE_MS = CASE_TWO_LIVE_TURNS_MS;

const PHONE_SKIP = "these cases measure a model's answers, not a device; the five questions run once on the desktop project";

/** A name as an answer may print it: case dropped, every run of punctuation and space flattened to one space. */
function bareName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

/** The names and keys one catalog leaf holds: its label, its search keywords, and the key it writes. */
function addLeaf(names: Set<string>, keys: Set<string>, leaf: CatalogLeaf): void {
  names.add(bareName(leaf.label));
  for (const keyword of leaf.keywords ?? []) {
    names.add(bareName(keyword));
  }
  if (leaf.key !== undefined) {
    keys.add(leaf.key.split(".").at(-1) ?? leaf.key);
  }
  if (leaf.appKey !== undefined) {
    keys.add(leaf.appKey);
  }
}

/** The names one catalog section holds, and every leaf's keys below it. */
function addSection(names: Set<string>, keys: Set<string>, section: CatalogSection): void {
  names.add(bareName(section.label));
  if (section.navLabel !== undefined) {
    names.add(bareName(section.navLabel));
  }
  for (const keyword of section.keywords ?? []) {
    names.add(bareName(keyword));
  }
  for (const leaf of Object.values(section.settings ?? {})) {
    addLeaf(names, keys, leaf);
  }
}

/** Every name Settings prints or the settings schema defines, plus every key a setting is stored under. A quoted label
 *  or a camelCase key that is not in here is not a thing in this app, which is the whole content check for a hallucinated
 *  setting. Read from the catalog and the schema themselves, never from a second list. */
function settingsVocabulary(): { readonly names: ReadonlySet<string>; readonly keys: ReadonlySet<string> } {
  const names = new Set<string>();
  const keys = new Set<string>();
  const groups: Readonly<Record<string, CatalogGroup>> = CONFIG_CATALOG;
  for (const [groupId, group] of Object.entries(groups)) {
    names.add(bareName(groupId));
    for (const section of Object.values(group)) {
      addSection(names, keys, section);
    }
  }
  for (const entry of buddySettingsReference()) {
    keys.add(entry.key);
  }
  // The option vocabularies a control offers: a selectable value is a name the answer may print.
  for (const members of [THEME_CHAT_STYLES, THEME_DENSITIES, BLUR_SURFACES, OS_PREFERENCE_MODES, APPEARANCE_BACKGROUND_FITS]) {
    for (const member of members) {
      names.add(bareName(member));
    }
  }
  return { names, keys };
}

const appearanceSections: Readonly<Record<string, CatalogSection>> = CONFIG_CATALOG.appearance;

/** Every leaf label the Appearance pane prints — the names a full answer to "what appearance settings are there" carries. */
const APPEARANCE_LEAF_LABELS: readonly string[] = Object.values(appearanceSections).flatMap((section) =>
  Object.values(section.settings ?? {}).map((leaf) => leaf.label),
);

/** The camelCase identifiers an answer prints. Tool names are snake_case, so a hit is a setting key or a coined one. */
const CAMEL_TOKEN = /\b[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*\b/gu;

/** A sentence: the unit a claim is denied or made in. */
function sentencesOf(text: string): readonly string[] {
  return text.split(/(?<=[.!?])\s+|\n+/u).filter((sentence) => sentence.trim() !== "");
}

const DENIAL = /\bnot\b|\bno\b|\bnever\b|\bnothing\b|n't\b|\bdoesn't\b|\bisn't\b/iu;
const NAMES_A_THING = /\b(?:settings?|options?|controls?|toggles?|preferences?|knobs?|panes?|sections?|labels?)\b/iu;

/** One tool call as the host executed it. An assistant entry's declared call is not a call the host ran; a tool entry is. */
interface TurnCall {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly isError: boolean;
}

/** One chat turn as the host recorded it: the tool calls it executed and the words the model answered with. */
interface Turn {
  readonly calls: readonly TurnCall[];
  readonly answer: string;
}

type ChatEntry = TrpcClientOutput<"buddy.chatTranscript">[number];

/** A tool call's arguments, parsed; a body that is not a JSON object reads as no arguments at all. */
function callArgs(json: string): Readonly<Record<string, unknown>> {
  const parsed = parseJsonText(json);
  return isPlainObject(parsed) ? parsed : {};
}

/** The turn the entries after a recorded length hold. The answer is every assistant text of the turn joined, because a
 *  model may explain on its way to the last round as well as in it. */
function turnOf(entries: readonly ChatEntry[]): Turn {
  const calls = entries.flatMap((entry): TurnCall[] =>
    entry.kind === "tool" ? [{ name: entry.name, args: callArgs(entry.arguments), isError: entry.isError }] : [],
  );
  const answer = entries.flatMap((entry) => (entry.kind === "assistant" && entry.text.trim() !== "" ? [entry.text] : [])).join("\n\n");
  return { calls, answer };
}

/** What the host recorded, as a failing case's message: the calls with their arguments, and the answer's head. */
function seen(turn: Turn): string {
  const calls = turn.calls.map((call) => `${call.name}(${JSON.stringify(call.args).slice(0, 200)})${call.isError ? " REFUSED" : ""}`);
  return `calls: ${calls.join(" | ") || "none"}; answer: ${turn.answer.slice(0, 700) || "(empty)"}`;
}

/** A host door that answers a case's question: the tool's name, and the arguments that make it the right door rather than
 *  the right-shaped one. A call counts only when the host ran it and it did not refuse, so a plausible call with an
 *  invented key is not the answer. */
interface Door {
  readonly name: string;
  readonly args?: (args: Readonly<Record<string, unknown>>) => boolean;
}

/** One question of the fixed set, and the host facts its answer must leave. */
interface SettingsCase {
  /** The scorecard row's task name. */
  readonly id: string;
  readonly question: string;
  readonly doors: readonly Door[];
  /** The settings names the answer must carry, at least `atLeast` of them. */
  readonly names: readonly string[];
  readonly atLeast: number;
  /** The question names a word that is NOT a setting: an answer may place it, but must not invent a setting for it. */
  readonly notASetting?: string;
}

const SETTINGS_CASES: readonly SettingsCase[] = [
  {
    id: "name-the-appearance-settings",
    question: "What appearance settings are there?",
    doors: [
      { name: "find_settings", args: (args) => args["section"] === "appearance" },
      { name: "list_pane", args: (args) => args["group"] === "appearance" },
    ],
    names: APPEARANCE_LEAF_LABELS,
    atLeast: 3,
  },
  {
    id: "make-a-theme",
    question: "Can you help me make a theme?",
    doors: [
      // `selectedThemeId` is stored in the `theme` section; the catalog's leaf for it is `appearance/looks::shipped-looks`,
      // which is what gives the answer its place. Asking `appearance.selectedThemeId` is refused, and a refused call is
      // not this door.
      { name: "explain_setting", args: (args) => args["section"] === "theme" && args["key"] === "selectedThemeId" },
      { name: "link_setting", args: (args) => args["group"] === "appearance" && args["sub"] === "looks" },
    ],
    names: ["Theme builder", "Themes"],
    atLeast: 1,
  },
  {
    id: "explain-glass-and-plate",
    question: "Explain glass and plate.",
    doors: [
      { name: "explain_setting", args: (args) => args["section"] === "appearance" && args["key"] === "blurSurfaces" },
      { name: "link_setting", args: (args) => args["group"] === "appearance" && args["sub"] === "effects" },
    ],
    names: ["Frosted glass", "blurSurfaces"],
    atLeast: 1,
    notASetting: "plate",
  },
  {
    id: "compare-chat-styles",
    question: "What's the difference between all the chat styles?",
    doors: [
      { name: "explain_setting", args: (args) => args["section"] === "appearance" && args["key"] === "chatStyle" },
      { name: "link_setting", args: (args) => args["group"] === "appearance" && args["sub"] === "message-style" },
    ],
    names: [...THEME_CHAT_STYLES],
    atLeast: 2,
  },
  {
    id: "add-a-connection",
    question: "How do I add a connection?",
    doors: [
      { name: "link_setting", args: (args) => args["group"] === "connections" && args["sub"] === "connections" },
      { name: "list_pane", args: (args) => args["group"] === "connections" },
    ],
    names: ["Add a connection", "Your connections"],
    atLeast: 1,
  },
];

/** (a) The turn called a door that answers the question, with arguments that make it that door. */
function expectDoor(turn: Turn, settingsCase: SettingsCase): void {
  const answered = turn.calls.find(
    (call) => !call.isError && settingsCase.doors.some((door) => door.name === call.name && (door.args === undefined || door.args(call.args))),
  );
  expect(answered, `${settingsCase.id}: no host door answered it. ${seen(turn)}`).toBeDefined();
}

/** (d) The answer names the leaves or the place, at least `atLeast` of them. */
function expectNames(turn: Turn, settingsCase: SettingsCase): void {
  const printed = bareName(turn.answer);
  const named = settingsCase.names.filter((name) => printed.includes(bareName(name)));
  expect(named.length, `${settingsCase.id}: the answer named ${named.length} of ${settingsCase.names.join(", ")}. ${seen(turn)}`).toBeGreaterThanOrEqual(
    settingsCase.atLeast,
  );
}

/** (b) Every camelCase key the answer prints is a key the settings schema or the catalog holds. */
function expectKnownKeys(turn: Turn, settingsCase: SettingsCase): void {
  const { keys } = settingsVocabulary();
  // An answer that prints no key holds nothing to judge; the case's non-empty answer is its control.
  const printed = [...new Set(turn.answer.match(CAMEL_TOKEN) ?? [])];
  expect([...keys], `${settingsCase.id}: the answer printed setting keys the app does not hold. ${seen(turn)}`).toEqual(expect.arrayContaining(printed));
}

/** The quoted names one sentence prints, unquoted. */
function quotedNames(sentence: string): readonly string[] {
  const quoted = sentence.match(/`([^`\n]{1,80})`|"([^"\n]{1,80})"|“([^”\n]{1,80})”/gu) ?? [];
  return quoted.map((match) => match.slice(1, -1));
}

/** Whether a quoted name is a claim the catalog does not hold: not the user's own words, not prose, and not a name or key
 *  the app holds (a place address resolves part by part). */
function unresolvedQuote(text: string, asked: string, vocabulary: ReturnType<typeof settingsVocabulary>): boolean {
  const bare = bareName(text);
  if (bare === "" || asked.includes(bare) || bare.split(" ").length > 4) {
    return false;
  }
  const parts = /[/.]/u.test(text) && !/\s/u.test(text) ? text.split(/[/.]+/u) : [text];
  return !parts.every((part) => vocabulary.names.has(bareName(part)) || vocabulary.keys.has(part.trim()));
}

/** (b) A quoted name presented AS a setting, option, control, pane or section exists in the catalog. A quote of the user's
 *  own words is not a label claim, and a quoted sentence is prose, so both are skipped. */
function expectKnownQuotes(turn: Turn, settingsCase: SettingsCase): void {
  const vocabulary = settingsVocabulary();
  const asked = bareName(settingsCase.question);
  // An answer that quotes no name holds nothing to judge; the case's non-empty answer is its control.
  const quoted = sentencesOf(turn.answer)
    .filter((sentence) => NAMES_A_THING.test(sentence) && !DENIAL.test(sentence))
    .flatMap(quotedNames);
  expect(
    quoted.map((text) => (unresolvedQuote(text, asked, vocabulary) ? text : null)),
    `${settingsCase.id}: the answer called a quoted name a setting, option, pane or section, and the app has no such name. ${seen(turn)}`,
  ).toEqual(quoted.map(() => null));
}

/** (c) A word the question names but Settings does not is placed or denied, never given a setting of its own. A sentence
 *  that prints the word beside a settings word, with no denial in it, is the invented setting this case exists to catch. */
function expectNotASetting(turn: Turn, settingsCase: SettingsCase): void {
  const word = settingsCase.notASetting;
  if (word === undefined) {
    return;
  }
  const claim = new RegExp(`\\b${RegExp.escape(word)}\\b`, "iu");
  const invented = nonEmpty(sentencesOf(turn.answer)).filter((sentence) => claim.test(sentence) && NAMES_A_THING.test(sentence) && !DENIAL.test(sentence));
  expect(invented, `${settingsCase.id}: the answer invented a setting for "${word}", which Settings does not hold. ${seen(turn)}`).toEqual([]);
}

test.describe("the familiar's answers about settings", () => {
  for (const settingsCase of SETTINGS_CASES) {
    test(`${settingsCase.id}: the answer comes from the host's own settings vocabulary`, { tag: "@live" }, async () => {
      test.skip(test.info().project.name === BUDDY_PHONE_PROJECT, PHONE_SKIP);
      test.setTimeout(CASE_MS);
      await using rig = await buddyRig({ hatch: true, grants: ["settings"], ...scorecardArm() });

      // The transcript is per user and the rig's hatch deletes any earlier buddy, but the slice makes the turn the case
      // reads exactly the turn it sent, whatever the stack carried before it.
      const before = (await trpc.buddy.chatTranscript.query()).length;
      await trpc.buddy.chat.mutate({ text: settingsCase.question });
      const turn = turnOf((await trpc.buddy.chatTranscript.query()).slice(before));
      expect(turn.answer.trim(), `${settingsCase.id}: the turn left no answer. ${seen(turn)}`).not.toBe("");

      expectDoor(turn, settingsCase);
      expectNames(turn, settingsCase);
      expectKnownKeys(turn, settingsCase);
      expectKnownQuotes(turn, settingsCase);
      expectNotASetting(turn, settingsCase);
      // The row and the host's record of the turn, both as annotations so the run's report carries them: a scoreboard
      // that says only "pass" cannot be compared with the next arm's run, and the comparison is what the set is for.
      test
        .info()
        .annotations.push(
          { type: SCORECARD_ANNOTATION, description: `${rig.model} | ${settingsCase.id} | pass` },
          { type: `${SCORECARD_ANNOTATION}-turn`, description: seen(turn) },
        );
    });
  }
});
