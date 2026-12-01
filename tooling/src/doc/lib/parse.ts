// The argv → DocCommand parser — PURE, and the only place a command shape is invented. Every refusal is
// a UsageError so the cli maps it to exit 3 (misuse). Every list-taking verb reads a leading run of ids
// or paths, so `set 12 14 17 done` is one call.
import { UsageError } from "../../floor/cli/run-tool.ts";
import type {
  ChallengeRank,
  ChallengeScores,
  DocCommand,
  ItemContent,
  ItemEditFlag,
  ItemPatch,
  MintOutput,
  OverrideRank,
  OverviewFilter,
  OverviewGroup,
  OverviewState,
  SectionContent,
  ShowView,
} from "../contract/types.ts";
import { ADR_SECTION_FLAGS, ITEM_EDIT_FLAGS, ITEM_SECTION_FLAGS, PLAN_SECTION_FLAGS } from "../contract/types.ts";
import { CHALLENGE_RANKS, CHALLENGE_RUBRIC, ITEM_STATES, OVERVIEW_GROUPS, STATS_DEFAULT_DAYS } from "../contract/vocab.ts";
import { parseIdSpec } from "./id-spec.ts";
import { parseRank } from "./indexes.ts";
import {
  bandForScores,
  CHALLENGE_SCALE,
  formatScores,
  isChallengeRank,
  isItemKind,
  isItemState,
  isOverrideRank,
  parseScores,
  rankForScores,
  SCORES_GRAMMAR,
} from "./items.ts";
import { isSlug } from "./names.ts";

const ID_RE = /^\d+$/u;

// Each verb's lines start with `  <verb>`; a continuation line is indented deeper. `<verb> --help` prints
// only its own entry, so a verb's lines live here and nowhere else.
const VERB_USAGE = {
  new: [
    "  new adr <slug> [--title <t>] [--context <text>] [--decision <text>] [--consequences <text>] [--alternatives <text>]",
    "  new plan <slug> --rank <n> [--title <t>] [--goal <text>] [--shape <text>] [--rejected <text>] [--coupled <text>] [--test-plan <text>]",
    "  new law <slug> [--title <t>]",
  ],
  item: [
    "  item <title> --kind bug|work|decision|tooling --scores r,u,ri,p,c --what <text> --why <text> --done <text>",
    "       [--challenge D..SSS] [--priority P0..P3] [--area a] [--plan slug] [--lane x | --blocked <reason>] [--commit] [--json] [--no-dup-check]",
    `                                      (the title is positional, not --title; --scores is required: score the five axes by ${CHALLENGE_RUBRIC}`,
    "                                      and the rank is their band; --challenge may sit above it, never below)",
    "  item --from <file.json|-> [--commit] [--json] [--no-dup-check]  a JSON array of items (`-` reads standard input); title, kind,",
    "                                      scores, what, why and done are required keys, challenge, override, priority, area, plan, lane and blocked optional;",
    "                                      written all-or-nothing; the line it prints names the new ids, --json prints them as an object",
    "  item … --check                      judge every text rule the mint applies, write nothing, and print a fix hint per refusal",
    "                                      (a path or identifier that trips a rule: quote it in backticks); takes no --commit",
    "                                      an open item whose title shares most words with the new one is a warning; --no-dup-check skips it",
  ],
  status: ["  status <status> <path…> [--by <path>] [--kind <k>] [--blocked <reason> (status parked, a plan)]"],
  set: [
    "  set <id…> [open|doing|blocked|done] [--kind k] [--title <t> (one id)] [--lane x] [--blocked <reason>] [--priority P] [--challenge r]",
    "       [--scores r,u,ri,p,c] [--area a] [--plan s] [--reviewed x] [--evidence sha] [--commit]      (--<field> - or --<field> none clears a field)",
    `                                      (--scores records the five rubric axes and derives the rank their band earns; --challenge may sit above it, never below; the rubric is ${CHALLENGE_RUBRIC})`,
    `                                      (doing and --lane need a challenge rank on the item or in the same set; the rubric is ${CHALLENGE_RUBRIC})`,
  ],
  edit: ["  edit <id> [--what <text>] [--why <text>] [--done <text>] [--evidence <text>] [--commit]      replace those sections of one item"],
  show: [
    "  show <id…> [--ids 4218-4228,4230] [--brief | --sections what,why,done,evidence]",
    "                                      each item's file under a path header, in the order given; --brief is one line per item (id, title,",
    "                                      status, priority, challenge, area, lane, plan); --sections prints only those sections",
  ],
  path: ["  path <id…> [--ids 4218-4228,4230]   print each item's file path, one per line"],
  remove: ["  remove <id|path…>                   delete governed docs nothing cites (a plan by its design.md)"],
  land: [
    "  land <id…> --evidence <sha|ref>     landing deletes the item and commits the record; a git ref (HEAD, a branch) resolves to a short sha",
    "  land <id…> --stage                  the same without the commit: stages the written paths, prints the record and a Closes: line",
    "  land --merged [--head-merge]",
    "       every land prints the landed ids on one line; --json prints them as an object",
  ],
  index: ["  index                               regenerate the generated indexes"],
  review: ["  review <path|glob…>                 mark docs reviewed today"],
  due: ["  due [glob…]                         list docs whose cited code changed since their review"],
  overview: [
    "  overview [--status open|doing|blocked[,…]]… [--challenge D..SSS[,…]]… [--area <a>] [--plan <slug>] [--lane <x>] [--priority <P>]",
    `       [--kind <k>] [--ids 4218-4228,4230] [--by ${OVERVIEW_GROUPS.join("|")}]`,
    "                                      --by groups open, doing and blocked items by that field, the empty field last",
  ],
  search: ["  search [<word>…] [the overview filters, --ids] [--json]   items whose file holds every word, by id; --json prints the parsed items"],
  "edit-plan": [
    "  edit-plan <slug> [--goal <text>] [--shape <text>] [--rejected <text>] [--coupled <text>] [--test-plan <text>] [--rank <n>]",
    "                                      replace those sections of one plan design; tasks.md follows the items' --plan",
  ],
  drift: ["  drift [--summary [--full]]          --summary counts each drift kind; --full adds the item lines behind them"],
  stats: [
    "  stats [--days <n>] [--json]         items by status and priority, plan, challenge and lane; the unranked count; the oldest open P1",
    "                                      and P2 items; item age and landings per day over the last n days, read from git history",
  ],
  next: ["  next [--plan <slug>] [--area <a>] [--limit <n>]   open ranked items in plan order, then priority, then id; a parked plan's items wait"],
  format: ["  format <--check|--write> [file…]    write/list compact markdown across the living docs trees"],
} as const satisfies Record<string, readonly string[]>;
type UsageVerb = keyof typeof VERB_USAGE;

export const USAGE = ["usage: pnpm doc <verb> …", ...Object.values(VERB_USAGE).flat()].join("\n");

function usageFor(verb: UsageVerb): string {
  return VERB_USAGE[verb].join("\n");
}

const HELP_FLAGS: readonly string[] = ["--help", "-h"];

function flagValue(args: readonly string[], flag: string): string | null {
  const index = args.indexOf(flag);
  if (index === -1) {
    return null;
  }
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--") || value.trim() === "") {
    throw new UsageError(`${flag} requires a value`);
  }
  return value;
}

function requiredFlag(args: readonly string[], flag: string): string {
  const value = flagValue(args, flag);
  if (value === null) {
    throw new UsageError(`${flag} is required\n${USAGE}`);
  }
  return value;
}

/** The positive whole number a flag takes, or null when the flag is absent. */
function countFlag(args: readonly string[], flag: string): number | null {
  const value = flagValue(args, flag);
  if (value === null) {
    return null;
  }
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new UsageError(`${flag} takes a positive whole number, not ${value}`);
  }
  return count;
}

/** Every value of a repeatable flag, in order. */
function flagValues(args: readonly string[], flag: string): readonly string[] {
  return args.flatMap((token, index) => (token === flag ? [flagValue(args.slice(index), flag) ?? ""] : []));
}

/** `fix` names the corrected command for an unknown flag an agent is known to reach for. */
function refuseUnknownFlags(args: readonly string[], allowed: readonly string[], verb: string, fix?: (flag: string) => string | null): void {
  const unknown = args.find((token) => token.startsWith("--") && !allowed.includes(token));
  if (unknown !== undefined) {
    const hint = fix?.(unknown) ?? null;
    throw new UsageError(`${verb} does not recognize ${unknown}${hint === null ? "" : ` — ${hint}`} — flags: ${allowed.join(" ")}`);
  }
}

/** Positional arguments: everything that is not a flag or a flag's value. */
function positionals(args: readonly string[], flags: readonly string[]): readonly string[] {
  const out: string[] = [];
  let skipNext = false;
  for (const token of args) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (token.startsWith("--")) {
      skipNext = flags.includes(token);
      continue;
    }
    out.push(token);
  }
  return out;
}

function ids(tokens: readonly string[], verb: string): readonly number[] {
  if (tokens.length === 0 || tokens.some((token) => !ID_RE.test(token))) {
    throw new UsageError(`${verb} takes one or more numeric item ids\n${USAGE}`);
  }
  return tokens.map(Number);
}

function slugArg(value: string | undefined, verb: string): string {
  if (value === undefined || !isSlug(value)) {
    throw new UsageError(`${verb} takes a lowercase hyphenated slug\n${USAGE}`);
  }
  return value;
}

function contentFlagNames(flags: readonly string[]): readonly string[] {
  return flags.map((flag) => `--${flag}`);
}

/** The section text a mint carries: `--<flag> <text>` per content flag the kind's template declares. */
function parseContent<F extends string>(args: readonly string[], flags: readonly F[]): SectionContent<F> {
  const content: { [K in F]?: string } = {};
  for (const flag of flags) {
    const value = flagValue(args, `--${flag}`);
    if (value !== null) {
      content[flag] = value;
    }
  }
  return content;
}

const ADR_FLAGS = ADR_SECTION_FLAGS;
const PLAN_FLAGS = PLAN_SECTION_FLAGS;
const ITEM_CONTENT_FLAGS = ITEM_SECTION_FLAGS;
const RANK_FLAG = "--rank";

function parseNew(args: readonly string[]): DocCommand {
  const [kind, slug, ...rest] = args;
  if (kind === "item") {
    throw new UsageError(`new takes adr, plan or law — an item is its own verb: pnpm doc item "<title>" --kind …\n${usageFor("item")}`);
  }
  if (kind !== "adr" && kind !== "plan" && kind !== "law") {
    throw new UsageError(`new takes adr, plan or law\n${USAGE}`);
  }
  const title = flagValue(rest, "--title");
  if (kind === "law") {
    refuseUnknownFlags(rest, ["--title"], "new law");
    return { kind: "new-law", slug: slugArg(slug, "new"), title };
  }
  if (kind === "adr") {
    refuseUnknownFlags(rest, ["--title", ...contentFlagNames(ADR_FLAGS)], "new adr");
    return { kind: "new-adr", slug: slugArg(slug, "new"), title, content: parseContent(rest, ADR_FLAGS) };
  }
  refuseUnknownFlags(rest, ["--title", RANK_FLAG, ...contentFlagNames(PLAN_FLAGS)], "new plan");
  const rank = parseRank(requiredFlag(rest, RANK_FLAG));
  if (rank === null) {
    throw new UsageError(`${RANK_FLAG} takes a positive whole number\n${usageFor("new")}`);
  }
  return { kind: "new-plan", slug: slugArg(slug, "new"), title, rank, content: parseContent(rest, PLAN_FLAGS) };
}

const FROM_FLAG = "--from";
/** The flag that commits a board write; it takes no value, so it is never in a value-flag list. */
const COMMIT_FLAG = "--commit";
const STAGE_FLAG = "--stage";
const CHALLENGE_FLAG = "--challenge";
const SCORES_FLAG = "--scores";
const OVERRIDE_FLAG = "--override";
const JSON_FLAG = "--json";
const CHECK_FLAG = "--check";
const NO_DUP_FLAG = "--no-dup-check";
const ITEM_FLAGS = [
  "--kind",
  "--priority",
  CHALLENGE_FLAG,
  SCORES_FLAG,
  OVERRIDE_FLAG,
  "--area",
  "--plan",
  "--lane",
  "--blocked",
  ...contentFlagNames(ITEM_CONTENT_FLAGS),
  FROM_FLAG,
];
/** The mint's switches: none takes a value. */
const MINT_SWITCHES = [COMMIT_FLAG, CHECK_FLAG, NO_DUP_FLAG, JSON_FLAG];

function parseMintOutput(args: readonly string[]): MintOutput {
  const output = {
    commit: args.includes(COMMIT_FLAG),
    check: args.includes(CHECK_FLAG),
    dupCheck: !args.includes(NO_DUP_FLAG),
    json: args.includes(JSON_FLAG),
  };
  if (output.check && output.commit) {
    throw new UsageError(`item ${CHECK_FLAG} writes nothing, so it takes no ${COMMIT_FLAG}\n${usageFor("item")}`);
  }
  return output;
}

/** `item --from <file>` stands alone: every field of every item lives in the file. */
function parseItemBatch(args: readonly string[]): DocCommand {
  const rest = args.filter((token) => !MINT_SWITCHES.includes(token));
  const from = requiredFlag(rest, FROM_FLAG);
  if (rest.length !== 2) {
    throw new UsageError(`item ${FROM_FLAG} takes no title and no other flag but ${MINT_SWITCHES.join(" ")} — every field lives in the file\n${USAGE}`);
  }
  return { kind: "item-batch", from, output: parseMintOutput(args) };
}

function challengeValue(value: string | null): ChallengeRank | null {
  if (value === null || isChallengeRank(value)) {
    return value;
  }
  throw new UsageError(`${CHALLENGE_FLAG} takes ${CHALLENGE_SCALE}, not ${value}`);
}

/** An item is minted with its What, Why and Done when text: a missing flag refuses by name. */
function parseItemContent(args: readonly string[]): ItemContent {
  const content = parseContent(args, ITEM_CONTENT_FLAGS);
  const { what, why, done } = content;
  if (what === undefined || why === undefined || done === undefined) {
    const missing = contentFlagNames(ITEM_CONTENT_FLAGS.filter((flag) => content[flag] === undefined));
    throw new UsageError(`item requires ${contentFlagNames(ITEM_CONTENT_FLAGS).join(" ")} — missing ${missing.join(" ")}\n${usageFor("item")}`);
  }
  return { what, why, done };
}

function parseItem(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [...ITEM_FLAGS, ...MINT_SWITCHES], "item", (flag) =>
    flag === "--title" ? `the title is positional: pnpm doc item "${args[args.indexOf(flag) + 1] ?? "<title>"}" --kind …` : null,
  );
  if (args.includes(FROM_FLAG)) {
    return parseItemBatch(args);
  }
  const title = positionals(args, ITEM_FLAGS).join(" ").trim();
  if (title === "") {
    throw new UsageError(`item takes a title\n${USAGE}`);
  }
  const itemKind = requiredFlag(args, "--kind");
  if (!isItemKind(itemKind)) {
    throw new UsageError("--kind must be bug, work, decision or tooling");
  }
  const rank = rankFlags(args, challengeValue(flagValue(args, CHALLENGE_FLAG)));
  return {
    kind: "item",
    input: {
      title,
      kind: itemKind,
      priority: flagValue(args, "--priority"),
      challenge: rank.challenge ?? null,
      scores: rank.scores ?? null,
      override: rank.override ?? null,
      area: flagValue(args, "--area"),
      plan: flagValue(args, "--plan"),
      lane: flagValue(args, "--lane"),
      blocked: flagValue(args, "--blocked"),
      content: parseItemContent(args),
    },
    output: parseMintOutput(args),
  };
}

/** `edit <id>` rewrites the body of the sections it is given, so at least one section flag is required. */
function parseEdit(args: readonly string[]): DocCommand {
  const sectionFlags = contentFlagNames(ITEM_EDIT_FLAGS);
  refuseUnknownFlags(args, [...sectionFlags, COMMIT_FLAG], "edit");
  const tokens = positionals(args, sectionFlags);
  const [id] = ids(tokens, "edit");
  const sections = parseContent(args, ITEM_EDIT_FLAGS);
  if (tokens.length !== 1 || id === undefined) {
    throw new UsageError(`edit takes exactly one item id\n${usageFor("edit")}`);
  }
  if (Object.keys(sections).length === 0) {
    throw new UsageError(`edit names at least one section to replace: ${sectionFlags.join(" ")}\n${usageFor("edit")}`);
  }
  return { kind: "edit", id, sections, commit: args.includes(COMMIT_FLAG) };
}

const IDS_FLAG = "--ids";
const BRIEF_FLAG = "--brief";
const SECTIONS_FLAG = "--sections";
const SHOW_VALUE_FLAGS = [IDS_FLAG, SECTIONS_FLAG];

/** The ids `--ids` names, or none when the flag is absent. */
function idsFlag(args: readonly string[], verb: string): readonly number[] {
  const spec = flagValue(args, IDS_FLAG);
  if (spec === null) {
    return [];
  }
  const parsed = parseIdSpec(spec);
  if ("error" in parsed) {
    throw new UsageError(`${verb} ${IDS_FLAG}: ${parsed.error}`);
  }
  return parsed.ids;
}

function isItemEditFlag(value: string): value is ItemEditFlag {
  return ITEM_EDIT_FLAGS.some((flag) => flag === value);
}

function parseShowView(args: readonly string[]): ShowView {
  if (args.includes(BRIEF_FLAG) && args.includes(SECTIONS_FLAG)) {
    throw new UsageError(`show ${BRIEF_FLAG} and ${SECTIONS_FLAG} are two views — name one\n${usageFor("show")}`);
  }
  if (args.includes(BRIEF_FLAG)) {
    return { mode: "brief" };
  }
  if (!args.includes(SECTIONS_FLAG)) {
    return { mode: "file" };
  }
  const named = listValues(args, SECTIONS_FLAG);
  const unknown = named.filter((name) => !isItemEditFlag(name));
  if (named.length === 0 || unknown.length > 0) {
    throw new UsageError(`show ${SECTIONS_FLAG} takes ${ITEM_EDIT_FLAGS.join(",")}${unknown.length === 0 ? "" : `, not ${unknown.join(", ")}`}`);
  }
  return { mode: "sections", sections: ITEM_EDIT_FLAGS.filter((flag) => named.includes(flag)) };
}

/** The ids a verb names positionally, plus an `--ids` spec, each once. */
function namedIds(args: readonly string[], verb: string): readonly number[] {
  const tokens = positionals(args, SHOW_VALUE_FLAGS);
  const named = idsFlag(args, verb);
  if (tokens.length === 0 && named.length === 0) {
    throw new UsageError(`${verb} takes one or more numeric item ids, or ${IDS_FLAG} 4218-4228,4230\n${USAGE}`);
  }
  return [...new Set([...(tokens.length === 0 ? [] : ids(tokens, verb)), ...named])];
}

function parseShow(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [...SHOW_VALUE_FLAGS, BRIEF_FLAG], "show");
  return { kind: "show", ids: namedIds(args, "show"), view: parseShowView(args) };
}

function parsePath(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [IDS_FLAG], "path");
  return { kind: "path", ids: namedIds(args, "path") };
}

type PatchKey = Exclude<keyof ItemPatch, "state" | "kind" | "title" | "challenge" | "scores" | "override">;
const PATCH_FLAGS: readonly (readonly [string, PatchKey])[] = [
  ["--lane", "lane"],
  ["--blocked", "blocked"],
  ["--priority", "priority"],
  ["--area", "area"],
  ["--plan", "plan"],
  ["--reviewed", "reviewed"],
  ["--evidence", "evidence"],
];
const SET_FLAGS = [...PATCH_FLAGS.map(([flag]) => flag), CHALLENGE_FLAG, SCORES_FLAG, OVERRIDE_FLAG, "--kind", "--title"];
/** The values that clear a field, so neither can name a plan, a lane or a reviewer. */
const CLEAR_VALUES: readonly string[] = ["-", "none"];

/** The field writes a `set` carries. `--flag -` or `--flag none` clears a field; an absent flag leaves
 *  the field alone, so the patch holds only the keys the operator named. */
function parsePatch(args: readonly string[]): ItemPatch {
  const out: { -readonly [K in PatchKey]?: ItemPatch[K] } = {};
  for (const [flag, key] of PATCH_FLAGS) {
    const value = flagValue(args, flag);
    if (value !== null) {
      out[key] = CLEAR_VALUES.includes(value) ? null : value;
    }
  }
  const challenge = flagValue(args, CHALLENGE_FLAG);
  return challenge === null ? out : { ...out, challenge: CLEAR_VALUES.includes(challenge) ? null : challengeValue(challenge) };
}

/** The override flag's value, refused off S|SS|SSS; null when absent or cleared. */
function overrideFlag(args: readonly string[]): OverrideRank | null {
  const raw = flagValue(args, OVERRIDE_FLAG);
  if (raw === null || CLEAR_VALUES.includes(raw)) {
    return null;
  }
  if (!isOverrideRank(raw)) {
    throw new UsageError(`${OVERRIDE_FLAG} takes S, SS or SSS, not ${raw}`);
  }
  return raw;
}

/** The patch a parsed tuple and override make; a named rank must equal what they earn. */
function scoresRank(
  scores: ChallengeScores,
  override: OverrideRank | null,
  named: ChallengeRank | null | undefined,
): Pick<ItemPatch, "challenge" | "scores" | "override"> {
  const band = bandForScores(scores);
  const expected = override === null ? band : rankForScores(scores, override);
  if (expected === null) {
    throw new UsageError(`${OVERRIDE_FLAG} ${override ?? ""} does not raise the band ${band} these scores earn — an override only raises`);
  }
  if (named !== undefined && named !== null && named !== expected) {
    throw new UsageError(`${CHALLENGE_FLAG} ${named} is not ${expected}, the rank these scores${override === null ? "" : ` and override ${override}`} earn`);
  }
  return { challenge: named ?? expected, scores: formatScores(scores), override };
}

/** `--scores r,u,ri,p,c` sets the five axes; the rank becomes the band they earn, or the `--override` that raises it.
 *  A named `--challenge` must equal that result. `--scores -` clears the axes and the override with them. */
function rankFlags(args: readonly string[], named: ChallengeRank | null | undefined): Pick<ItemPatch, "challenge" | "scores" | "override"> {
  const rawScores = flagValue(args, SCORES_FLAG);
  const rawOverride = flagValue(args, OVERRIDE_FLAG);
  const override = overrideFlag(args);
  if (rawScores === null) {
    // Alone, an override is judged against the axes the item already carries: `setItems` checks the final shape.
    if (rawOverride === null) {
      return named === undefined ? {} : { challenge: named };
    }
    return named === undefined ? { override } : { challenge: named, override };
  }
  if (CLEAR_VALUES.includes(rawScores)) {
    return { scores: null, override: null };
  }
  const scores = parseScores(rawScores);
  if (scores === null) {
    throw new UsageError(`${SCORES_FLAG} takes ${SCORES_GRAMMAR}, not ${rawScores}`);
  }
  return scoresRank(scores, override, named);
}

/** `--kind` and `--title`, which change what an item is rather than where it stands. */
function parseIdentity(args: readonly string[], idCount: number): Pick<ItemPatch, "kind" | "title"> {
  const kind = flagValue(args, "--kind");
  const title = flagValue(args, "--title");
  if (kind !== null && !isItemKind(kind)) {
    throw new UsageError("--kind must be bug, work, decision or tooling");
  }
  if (title !== null && idCount !== 1) {
    throw new UsageError(`--title renames one item — name exactly one id\n${USAGE}`);
  }
  return { ...(kind === null ? {} : { kind }), ...(title === null ? {} : { title: title.trim() }) };
}

/** The state is optional so a field-only edit (`set 12 --kind work`) needs no state. */
function parseSet(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [...SET_FLAGS, COMMIT_FLAG], "set", (flag) =>
    flag === "--state" || flag === "--status"
      ? `the state is positional: pnpm doc set ${[...positionals(args, [...SET_FLAGS, flag]), args[args.indexOf(flag) + 1] ?? "<state>"].join(" ")}`
      : null,
  );
  const tokens = positionals(args, SET_FLAGS);
  const last = tokens.at(-1);
  const state = isItemState(last) ? last : undefined;
  if (state === undefined && tokens.length > 1 && last !== undefined && !ID_RE.test(last)) {
    throw new UsageError(`set: ${last} is not a state — states: ${ITEM_STATES.join(" ")}\n${usageFor("set")}`);
  }
  const idList = ids(state === undefined ? tokens : tokens.slice(0, -1), "set");
  const base: ItemPatch = { ...(state === undefined ? {} : { state }), ...parseIdentity(args, idList.length), ...parsePatch(args) };
  const patch: ItemPatch = { ...base, ...rankFlags(args, base.challenge) };
  if (Object.keys(patch).length === 0) {
    throw new UsageError(`set names a state or at least one field\n${USAGE}`);
  }
  const commit = args.includes(COMMIT_FLAG);
  if (commit && patch.title !== undefined) {
    throw new UsageError(
      `set --title cannot take ${COMMIT_FLAG}: a retitle rewrites references in files outside the board, and the commit would carry a sibling's edits in them — retitle, then commit by hand\n${usageFor("set")}`,
    );
  }
  return { kind: "set", ids: idList, patch, commit };
}

/** `--head-merge` selects the range `HEAD^1..HEAD`, only right when HEAD is itself a merge commit; its
 *  absence keeps `ORIG_HEAD..HEAD`. The caller picks the flag by which merge just ended, never by HEAD's
 *  shape — a fast-forward onto a branch whose tip is a merge commit is still a plain merge, and
 *  `HEAD^1..HEAD` there would drop every id on the first-parent side. `--stage` is the landing without a
 *  commit; it takes ids and no evidence. */
function parseLand(args: readonly string[]): DocCommand {
  const json = args.includes(JSON_FLAG);
  if (args[0] === "--merged") {
    const rest = args.slice(1).filter((token) => token !== JSON_FLAG);
    if (rest.length > 0 && !(rest.length === 1 && rest[0] === "--head-merge")) {
      throw new UsageError(`land --merged takes only --head-merge and ${JSON_FLAG}\n${USAGE}`);
    }
    return { kind: "land-merged", headMerge: rest[0] === "--head-merge", json };
  }
  refuseUnknownFlags(args, ["--evidence", STAGE_FLAG, JSON_FLAG], "land");
  const tokens = positionals(args, ["--evidence"]);
  if (args.includes(STAGE_FLAG)) {
    if (args.includes("--evidence")) {
      throw new UsageError(`land ${STAGE_FLAG} stages the landing for your own commit and takes no --evidence — name one or the other\n${usageFor("land")}`);
    }
    return { kind: "land-stage", ids: ids(tokens, "land"), json };
  }
  const sha = tokens.find((token) => !ID_RE.test(token));
  if (sha !== undefined && !args.includes("--evidence")) {
    throw new UsageError(
      `land takes the evidence as a flag: pnpm doc ${["land", ...tokens.filter((token) => token !== sha), "--evidence", sha].join(" ")}\n${usageFor("land")}`,
    );
  }
  return { kind: "land", ids: ids(tokens, "land"), evidence: requiredFlag(args, "--evidence"), json };
}

const STATUS_FLAGS = ["--by", "--kind", "--blocked"];

function parseStatus(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, STATUS_FLAGS, "status");
  const [status, ...paths] = positionals(args, STATUS_FLAGS);
  if (status === undefined || paths.length === 0) {
    throw new UsageError(`status takes a status and one or more paths\n${USAGE}`);
  }
  if (isItemState(status) && paths.every((path) => ID_RE.test(path))) {
    throw new UsageError(
      `status moves ADRs, plans and laws by path; an item's state is set by id: pnpm doc set ${paths.join(" ")} ${status}\n${usageFor("set")}`,
    );
  }
  return { kind: "status", status, paths, by: flagValue(args, "--by"), docKind: flagValue(args, "--kind"), blocked: flagValue(args, "--blocked") };
}

function parseRemove(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [], "remove");
  if (args.length === 0) {
    throw new UsageError(`remove takes one or more item ids or doc paths\n${USAGE}`);
  }
  return { kind: "remove", targets: args };
}

function parseListVerb(name: "review" | "due", args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [], name);
  if (name !== "due" && args.length === 0) {
    throw new UsageError(`${name} takes one or more arguments\n${USAGE}`);
  }
  return { kind: name, patterns: args };
}

// `done` is a count-only column, so filtering to it would print a bare header.
const OVERVIEW_STATES = ITEM_STATES.filter((state): state is OverviewState => state !== "done");
const FILTER_FLAGS = ["--status", CHALLENGE_FLAG, "--area", "--plan", "--lane", "--priority", "--kind", IDS_FLAG];
const BY_FLAG = "--by";
const OVERVIEW_FLAGS = [...FILTER_FLAGS, BY_FLAG];

function isOverviewState(value: string): value is OverviewState {
  return OVERVIEW_STATES.some((state) => state === value);
}

/** Every value of a repeatable flag that also takes comma-separated lists, blanks dropped. */
function listValues(args: readonly string[], flag: string): readonly string[] {
  return flagValues(args, flag).flatMap((value) =>
    value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ""),
  );
}

function isOverviewGroup(value: string): value is OverviewGroup {
  return OVERVIEW_GROUPS.some((group) => group === value);
}

/** The filter `overview` and `search` share; `text` is the caller's words. */
function parseFilter(verb: "overview" | "search", args: readonly string[], text: string | null): OverviewFilter {
  const named = listValues(args, "--status");
  const unknown = named.filter((state) => !isOverviewState(state));
  if (unknown.length > 0) {
    throw new UsageError(`${verb} --status takes ${OVERVIEW_STATES.join("|")}, not ${unknown.join(", ")}`);
  }
  const kind = flagValue(args, "--kind");
  if (kind !== null && !isItemKind(kind)) {
    throw new UsageError("--kind must be bug, work, decision or tooling");
  }
  const ranks = listValues(args, CHALLENGE_FLAG).map(challengeValue);
  return {
    ids: idsFlag(args, verb),
    states: OVERVIEW_STATES.filter((state) => named.includes(state)),
    area: flagValue(args, "--area"),
    plan: flagValue(args, "--plan"),
    challenges: CHALLENGE_RANKS.filter((rank) => ranks.includes(rank)),
    lane: flagValue(args, "--lane"),
    priority: flagValue(args, "--priority"),
    kind,
    text,
  };
}

function parseOverview(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, OVERVIEW_FLAGS, "overview", (flag) => (flag === "--by-challenge" ? "group by a field: pnpm doc overview --by challenge" : null));
  const stray = positionals(args, OVERVIEW_FLAGS);
  if (stray.length > 0) {
    const hint = stray.every(isOverviewState) ? ` — a state filter is --status ${stray.join(",")}` : "";
    throw new UsageError(`overview takes only flags, not ${stray.join(" ")}${hint}\n${usageFor("overview")}`);
  }
  const by = flagValue(args, BY_FLAG);
  if (by !== null && !isOverviewGroup(by)) {
    throw new UsageError(`overview ${BY_FLAG} takes ${OVERVIEW_GROUPS.join("|")}, not ${by}`);
  }
  return { kind: "overview", by, filter: parseFilter("overview", args, null) };
}

function parseSearch(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [...FILTER_FLAGS, JSON_FLAG], "search");
  const words = positionals(args, FILTER_FLAGS).join(" ").trim();
  return { kind: "search", json: args.includes(JSON_FLAG), filter: parseFilter("search", args, words === "" ? null : words) };
}

/** `edit-plan <slug>` rewrites the sections and the rank it is given, so at least one is required. */
function parseEditPlan(args: readonly string[]): DocCommand {
  const sectionFlags = contentFlagNames(PLAN_FLAGS);
  refuseUnknownFlags(args, [...sectionFlags, RANK_FLAG], "edit-plan");
  const tokens = positionals(args, [...sectionFlags, RANK_FLAG]);
  if (tokens.length !== 1) {
    throw new UsageError(`edit-plan takes exactly one plan slug\n${usageFor("edit-plan")}`);
  }
  const slug = slugArg(tokens[0], "edit-plan");
  const sections = parseContent(args, PLAN_FLAGS);
  const rankText = flagValue(args, RANK_FLAG);
  const rank = rankText === null ? null : parseRank(rankText);
  if (rankText !== null && rank === null) {
    throw new UsageError(`${RANK_FLAG} takes a positive whole number\n${usageFor("edit-plan")}`);
  }
  if (Object.keys(sections).length === 0 && rank === null) {
    throw new UsageError(`edit-plan names at least one section or ${RANK_FLAG}: ${sectionFlags.join(" ")}\n${usageFor("edit-plan")}`);
  }
  return { kind: "edit-plan", slug, sections, rank };
}

function parseBare(name: "index", args: readonly string[]): DocCommand {
  if (args.length > 0) {
    throw new UsageError(`${name} takes no arguments`);
  }
  return { kind: name };
}

const SUMMARY_FLAG = "--summary";
const FULL_FLAG = "--full";

/** `--summary` counts per kind, `--summary --full` the counts then the lines, `--full` alone the lines. */
function parseDrift(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, [SUMMARY_FLAG, FULL_FLAG], "drift");
  const stray = args.filter((token) => token !== SUMMARY_FLAG && token !== FULL_FLAG);
  if (stray.length > 0) {
    throw new UsageError(`drift takes only ${SUMMARY_FLAG} and ${FULL_FLAG}, not ${stray.join(" ")}\n${usageFor("drift")}`);
  }
  if (!args.includes(SUMMARY_FLAG)) {
    return { kind: "drift", mode: "full" };
  }
  return { kind: "drift", mode: args.includes(FULL_FLAG) ? "summary-full" : "summary" };
}

function parseStats(args: readonly string[]): DocCommand {
  refuseUnknownFlags(args, ["--days", JSON_FLAG], "stats");
  const stray = positionals(args, ["--days"]);
  if (stray.length > 0) {
    throw new UsageError(`stats takes only --days and ${JSON_FLAG}, not ${stray.join(" ")}\n${usageFor("stats")}`);
  }
  return { kind: "stats", days: countFlag(args, "--days") ?? STATS_DEFAULT_DAYS, json: args.includes(JSON_FLAG) };
}

function parseNext(args: readonly string[]): DocCommand {
  const flags = ["--plan", "--area", "--limit"];
  refuseUnknownFlags(args, flags, "next");
  const stray = positionals(args, flags);
  if (stray.length > 0) {
    throw new UsageError(`next takes only flags, not ${stray.join(" ")}\n${usageFor("next")}`);
  }
  return { kind: "next", plan: flagValue(args, "--plan"), area: flagValue(args, "--area"), limit: countFlag(args, "--limit") };
}

function parseFormat(args: readonly string[]): DocCommand {
  const [mode, ...files] = args;
  if (mode !== "--check" && mode !== "--write") {
    throw new UsageError(`format takes --check or --write\n${USAGE}`);
  }
  if (files.some((file) => file.startsWith("--"))) {
    throw new UsageError(`format takes only --check|--write and file paths\n${USAGE}`);
  }
  return { kind: "format", write: mode === "--write", files };
}

/** Verb name → parser; keyed by {@link VERB_USAGE}, so a verb with usage lines always has a parser. */
type Parser = (tail: readonly string[]) => DocCommand;
const VERBS: Readonly<Record<UsageVerb, Parser>> = {
  new: parseNew,
  item: parseItem,
  status: parseStatus,
  set: parseSet,
  edit: parseEdit,
  show: parseShow,
  path: parsePath,
  remove: parseRemove,
  land: parseLand,
  review: (tail) => parseListVerb("review", tail),
  due: (tail) => parseListVerb("due", tail),
  index: (tail) => parseBare("index", tail),
  overview: parseOverview,
  search: parseSearch,
  "edit-plan": parseEditPlan,
  drift: parseDrift,
  stats: parseStats,
  next: parseNext,
  format: parseFormat,
};

function isUsageVerb(name: string): name is UsageVerb {
  return Object.hasOwn(VERBS, name);
}

export function parseDocCommand(argv: readonly string[]): DocCommand {
  const [name, ...tail] = argv;
  if (name === undefined || name === "help" || HELP_FLAGS.includes(name)) {
    return { kind: "help", text: USAGE };
  }
  if (!isUsageVerb(name)) {
    throw new UsageError(`unknown verb ${name}\n${USAGE}`);
  }
  // Help wins over every other token, so `<verb> --help` never trips the verb's own argument checks.
  if (tail.some((token) => HELP_FLAGS.includes(token))) {
    return { kind: "help", text: usageFor(name) };
  }
  return VERBS[name](tail);
}
