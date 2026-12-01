// Work items as data: parse a `docs/work/NNNN-<slug>.md` file into a `WorkItem`, judge a state's final
// shape, and apply a transition patch. Any transition is legal — only the resulting shape is checked —
// which is what lets the orchestrator batch `set 12 14 17 done` without walking a lifecycle. Also the
// `item --from` batch file's schema and the messages a landing and a `--commit` board write commit with.
import { z } from "zod";
import type {
  Blocker,
  ChallengeRank,
  ChallengeScores,
  ItemKind,
  ItemPatch,
  ItemSectionFlag,
  ItemState,
  NewItemInput,
  OverrideRank,
  WorkItem,
} from "../contract/types.ts";
import { CHALLENGE_RANKS, CHALLENGE_RUBRIC, DATE_RE, DOC_TOOL_TREES, ITEM_KINDS, ITEM_STATES, OVERRIDE_RANKS } from "../contract/vocab.ts";
import { splitDocument, titleOf, withFields, withTitle } from "./frontmatter-write.ts";
import { basenameOf, padId, parseNumberedName } from "./names.ts";

const PRIORITY_RE = /^P[0-3]$/u;
const AREA_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const ON_RE = /^on (\d+)$/u;
/** `wake path <repo path>` (met when the path exists) or `wake gone <repo path>` (met when it does not).
 *  The path is repository-relative and may not climb out; nothing here is ever executed. */
const WAKE_RE = /^wake (path|gone) ([^\s/]\S*)$/u;
/** A commit id. The shape is judged here — and by `ops/tree.ts` BEFORE a doc-supplied value reaches a
 *  version-control argv, so `--help` can never become a flag; `rules.ts` proves the id reachable from
 *  `main` through the `evidenceOnMain` facts the tree walk resolves. */
const COMMIT_RE = /^[a-f0-9]{7,40}$/u;

export function isCommitId(value: string): boolean {
  return COMMIT_RE.test(value);
}
const BLOCKER_GRAMMAR = "blocked: owner | on <id> | wake path <repo path> | wake gone <repo path>";

export function isItemKind(value: string | undefined): value is ItemKind {
  return ITEM_KINDS.some((kind) => kind === value);
}

export function isItemState(value: string | undefined): value is ItemState {
  return ITEM_STATES.some((state) => state === value);
}

export function isChallengeRank(value: string | undefined): value is ChallengeRank {
  return CHALLENGE_RANKS.some((rank) => rank === value);
}

/** The five axis scores as written: five integers 0..3, in {@link CHALLENGE_AXES} order. */
const SCORES_RE = /^([0-3]),([0-3]),([0-3]),([0-3]),([0-3])$/u;
export const SCORES_GRAMMAR = "five integers 0..3, comma-separated (reach,unknowns,risk,proof,coupling)";

export function parseScores(value: string): ChallengeScores | null {
  const match = SCORES_RE.exec(value);
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5])];
}

export const formatScores = (scores: ChallengeScores): string => scores.join(",");

export function isOverrideRank(value: string | undefined): value is OverrideRank {
  return OVERRIDE_RANKS.some((rank) => rank === value);
}

/** The highest total each rank covers, from `docs/law/challenge-rating.md`. */
const BAND_D = 2;
const BAND_C = 5;
const BAND_B = 8;
const BAND_A = 11;
const BAND_S = 15;
const BANDS: readonly (readonly [number, ChallengeRank])[] = [
  [BAND_D, "D"],
  [BAND_C, "C"],
  [BAND_B, "B"],
  [BAND_A, "A"],
  [BAND_S, "S"],
];

/** The rank a score total earns before any override. */
function bandForTotal(total: number): ChallengeRank {
  for (const [max, rank] of BANDS) {
    if (total <= max) {
      return rank;
    }
  }
  return "S";
}

export const bandForScores = (scores: ChallengeScores): ChallengeRank => bandForTotal(scores.reduce((sum, score) => sum + score, 0));

/** The rank a tuple earns with an optional override, or null when the override does not sit above the band. */
export function rankForScores(scores: ChallengeScores, override: OverrideRank | null): ChallengeRank | null {
  const band = bandForScores(scores);
  if (override === null) {
    return band;
  }
  return rankIndex(override) > rankIndex(band) ? override : null;
}

/** A rank's place on the scale, or -1 for a value off it. */
function rankIndex(rank: string): number {
  return CHALLENGE_RANKS.indexOf(rank as ChallengeRank);
}

/** The scale and its rubric, as every `challenge` refusal states them. */
export const CHALLENGE_SCALE = `${CHALLENGE_RANKS.join("|")} (${CHALLENGE_RUBRIC})`;

/** The next step for an item with no rank, as every missing-rank refusal and drift line states it. */
export function challengeRankCommand(id: number): string {
  return `rate it by ${CHALLENGE_RUBRIC}, then pnpm doc set ${String(id)} --challenge <rank>`;
}

/** A live item (open, doing or blocked) that carries no challenge rank. A done item is about to be deleted. */
export function isUnranked(item: WorkItem): boolean {
  return item.state !== "done" && item.challenge === null;
}

export function isItemPath(path: string): boolean {
  return path.startsWith(DOC_TOOL_TREES.work) && parseNumberedName(basenameOf(path)) !== null;
}

/** The blocker a `blocked:` value names, or null when the value is in no grammar. */
export function parseBlocker(value: string): Blocker | null {
  if (value === "owner") {
    return { kind: "owner" };
  }
  const on = ON_RE.exec(value)?.[1];
  if (on !== undefined) {
    return { kind: "on", id: Number(on) };
  }
  const wake = WAKE_RE.exec(value);
  if (wake === null || wake[2] === undefined || wake[2].split("/").includes("..")) {
    return null;
  }
  return { kind: "wake", presence: wake[1] === "gone" ? "gone" : "path", path: wake[2] };
}

/** `null` when the file is not an item (wrong tree, no block, unknown kind or state); the schema rules
 *  report those separately, so a caller listing items never sees a half-parsed one. */
export function parseItem(path: string, source: string): WorkItem | null {
  const name = parseNumberedName(basenameOf(path));
  const { fields, body } = splitDocument(source);
  if (name === null || fields === null || !isItemKind(fields["kind"]) || !isItemState(fields["status"])) {
    return null;
  }
  const field = (key: string): string | null => fields[key] ?? null;
  return {
    id: name.id,
    path,
    title: titleOf(body) ?? name.slug,
    kind: fields["kind"],
    state: fields["status"],
    updated: fields["updated"] ?? "",
    priority: field("priority"),
    challenge: field("challenge"),
    scores: field("scores"),
    override: field("override"),
    area: field("area"),
    lane: field("lane"),
    blocked: field("blocked"),
    plan: field("plan"),
    evidence: field("evidence"),
    reviewed: field("reviewed"),
  };
}

/** The rank, its axes and its recorded override: the rank must be exactly what the scores and override earn. */
function rankProblems(item: WorkItem): readonly string[] {
  const problems: string[] = [];
  if (item.override !== null && !isOverrideRank(item.override)) {
    problems.push(`override must be one of ${OVERRIDE_RANKS.join("|")}, found ${item.override}`);
  }
  if (item.scores === null) {
    if (item.override !== null && isOverrideRank(item.override)) {
      problems.push("an override needs the scores it raises: pnpm doc set <id> --scores <reach,unknowns,risk,proof,coupling> --override <S|SS|SSS>");
    }
    return problems;
  }
  const scores = parseScores(item.scores);
  if (scores === null) {
    problems.push(`scores must be ${SCORES_GRAMMAR}, found ${item.scores}`);
    return problems;
  }
  if (item.override === null) {
    if (item.challenge !== null && rankIndex(item.challenge) >= 0 && item.challenge !== bandForScores(scores)) {
      problems.push(`challenge ${item.challenge} is not ${bandForScores(scores)}, the band its scores earn — name an override to raise it`);
    }
    return problems;
  }
  if (!isOverrideRank(item.override)) {
    return problems;
  }
  const expected = rankForScores(scores, item.override);
  if (expected === null) {
    problems.push(`override ${item.override} does not raise the band ${bandForScores(scores)} its scores earn — an override only raises`);
  } else if (item.challenge !== null && item.challenge !== expected) {
    problems.push(`challenge ${item.challenge} is not ${expected}, the rank these scores and that override earn`);
  }
  return problems;
}

function fieldGrammarProblems(item: WorkItem): readonly string[] {
  const problems = [...rankProblems(item)];
  if (item.priority !== null && !PRIORITY_RE.test(item.priority)) {
    problems.push(`priority must be P0..P3, found ${item.priority}`);
  }
  if (item.challenge !== null && !isChallengeRank(item.challenge)) {
    problems.push(`challenge must be one of ${CHALLENGE_SCALE}, found ${item.challenge}`);
  }
  if (item.area !== null && !AREA_RE.test(item.area)) {
    problems.push(`area must be one lowercase token, found ${item.area}`);
  }
  if (!DATE_RE.test(item.updated)) {
    problems.push("updated must be YYYY-MM-DD");
  }
  return problems;
}

/** What is wrong with a `blocked` value in the blocker grammar, or null: `what` names the carrier (a
 *  blocked item, a parked plan) in the message. `known` is every item id on the tree. */
export function blockerProblem(value: string | null, known: ReadonlySet<number>, what: string): string | null {
  const blocker = value === null ? null : parseBlocker(value);
  if (blocker === null) {
    return `${what} carries a reason: ${BLOCKER_GRAMMAR}`;
  }
  if (blocker.kind === "on" && !known.has(blocker.id)) {
    return `blocked on ${String(blocker.id)}, which is not an item under ${DOC_TOOL_TREES.work}`;
  }
  return null;
}

function blockedProblem(item: WorkItem, known: ReadonlySet<number>): string | null {
  return blockerProblem(item.blocked, known, "a blocked item");
}

/** The companion a state owes, or null when the state is complete. */
function stateProblem(item: WorkItem, known: ReadonlySet<number>): string | null {
  if (item.state === "doing" && item.lane === null) {
    return "a doing item names its lane: pnpm doc set <id> doing --lane <lane>";
  }
  if (item.state === "blocked") {
    return blockedProblem(item, known);
  }
  if (item.state === "done" && (item.evidence === null || !isCommitId(item.evidence))) {
    return "a done item carries its evidence commit: pnpm doc land <id> --evidence <sha>";
  }
  return null;
}

/** Every way an item's FINAL shape is wrong: a state without its companion, a companion in a wrong
 *  grammar, or an `on <id>` blocker naming no item. `known` is every item id on the tree. A live item with
 *  no challenge rank is a problem only when `refuseUnranked` is on (`UNRANKED_ITEMS_FAIL_CHECK`); until then
 *  `drift` reports it. */
export function itemShapeProblems(item: WorkItem, known: ReadonlySet<number>, refuseUnranked: boolean, refuseUnscored = false): readonly string[] {
  const state = stateProblem(item, known);
  const unranked = refuseUnranked && isUnranked(item) ? [`has no challenge rank — ${challengeRankCommand(item.id)}`] : [];
  const unscored =
    refuseUnscored && item.state !== "done" && item.challenge !== null && item.scores === null
      ? [`has a rank but no axes — pnpm doc set ${String(item.id)} --scores <reach,unknowns,risk,proof,coupling>`]
      : [];
  return [...fieldGrammarProblems(item), ...(state === null ? [] : [state]), ...unranked, ...unscored].map((what) => `${item.path}: ${what}`);
}

/** The item file with a transition applied as a whole-block rewrite. A state change clears the companions
 *  that belong to the states left behind, so a `blocked` reason never survives into `doing`. */
export function applyPatch(source: string, item: WorkItem, patch: ItemPatch, today: string): string {
  const next: Record<string, string | null> = { updated: today };
  if (patch.kind !== undefined) {
    next["kind"] = patch.kind;
  }
  const state = patch.state ?? item.state;
  if (patch.state !== undefined) {
    next["status"] = patch.state;
    if (state !== "doing") {
      next["lane"] = null;
    }
    if (state !== "blocked") {
      next["blocked"] = null;
    }
    if (state !== "done") {
      next["evidence"] = null;
    }
  }
  for (const key of ["priority", "challenge", "scores", "override", "area", "lane", "blocked", "plan", "evidence", "reviewed"] as const) {
    const value = patch[key];
    if (value !== undefined) {
      next[key] = value;
    }
  }
  const patched = withFields(source, next);
  return patch.title === undefined ? patched : withTitle(patched, patch.title);
}

/** One past the highest id on disk or ever seen (`floor`): a landed id is never minted again. */
export function nextItemId(items: readonly WorkItem[], floor = 0): number {
  return items.reduce((max, item) => Math.max(max, item.id), floor) + 1;
}

const optionalField = z.string().nullable().optional();
const requiredText = z.string();
/** One score's ceiling and how many axes a tuple carries: the rubric's 0..3 over five axes. */
const SCORE_MAX = 3;
const SCORE_COUNT = 5;
const SCORES_ENTRY = z.array(z.number().int().min(0).max(SCORE_MAX)).length(SCORE_COUNT);

/** One entry of an `item --from` file: the `item` flags, spelled without their dashes. Strict, so a
 *  misspelled key is a refusal instead of a silently dropped section. The authored sections are required
 *  keys; `newItems` refuses a blank or prompt value. `challenge` parses as optional so `newItems` can refuse
 *  a missing rank by entry title, naming the rubric. */
const BATCH_ENTRY = z.strictObject({
  title: z.string().trim().min(1),
  kind: z.enum(ITEM_KINDS),
  priority: optionalField,
  challenge: z.enum(CHALLENGE_RANKS).nullable().optional(),
  scores: SCORES_ENTRY.nullable().optional(),
  override: z.enum(OVERRIDE_RANKS).nullable().optional(),
  area: optionalField,
  plan: optionalField,
  lane: optionalField,
  blocked: optionalField,
  what: requiredText,
  why: requiredText,
  done: requiredText,
} satisfies Record<ItemSectionFlag, typeof requiredText> & Record<string, z.ZodType>);
const BATCH = z.array(BATCH_ENTRY).min(1);
type BatchEntry = z.infer<typeof BATCH_ENTRY>;

/** A validated entry's score array as the tuple the rules take, or null when it carries none. */
function tupleOf(values: readonly number[] | null | undefined): ChallengeScores | null {
  return values === undefined || values === null ? null : [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 0, values[4] ?? 0];
}

/** One validated batch entry as a mint input; `scores` with an `override` derive the rank when it is absent. */
function batchInput(entry: BatchEntry): NewItemInput {
  const scores = tupleOf(entry.scores);
  const override = entry.override ?? null;
  return {
    title: entry.title,
    kind: entry.kind,
    priority: entry.priority ?? null,
    challenge: entry.challenge ?? (scores === null ? null : rankForScores(scores, override)),
    scores: scores === null ? null : formatScores(scores),
    override,
    area: entry.area ?? null,
    plan: entry.plan ?? null,
    lane: entry.lane ?? null,
    blocked: entry.blocked ?? null,
    content: { what: entry.what, why: entry.why, done: entry.done },
  };
}

/** The items an `item --from` file names, or the one line saying why the file is not a batch. */
export function parseItemBatch(json: unknown): { readonly items: readonly NewItemInput[] } | { readonly error: string } {
  const parsed = BATCH.safeParse(json);
  if (!parsed.success) {
    return { error: z.prettifyError(parsed.error) };
  }
  return { items: parsed.data.map(batchInput) };
}

/** The `pnpm doc edit` command that writes the named sections of one item. */
export function itemEditCommand(id: number, flags: readonly ItemSectionFlag[]): string {
  return `pnpm doc edit ${String(id)} ${flags.map((flag) => `--${flag} <text>`).join(" ")}`;
}

/** One landed item as its landing commit records it: the file is deleted, so this is the record. A staged
 *  landing has no evidence yet, so `evidence` is null and its block omits the line. */
export interface LandingRecord {
  readonly id: number;
  readonly title: string;
  readonly what: string;
  readonly evidence: string | null;
}

/** What `land --stage` hands the caller for its own commit message: the records and the trailer line. */
export interface StagedLanding {
  readonly record: string;
  readonly closes: string;
}

/** The longest commit header the commit-message contract accepts. */
export const MAX_HEADER = 200;

const WORK_HEADER = "chore(work): ";
const LAND_VERB = "land";
/** What opens the header of every landing commit `land --commit` makes. */
export const LAND_HEADER_PREFIX = `${WORK_HEADER}${LAND_VERB} `;

/** A work-commit header naming `ids`, or their count when the list would pass the commit-message cap. */
function workHeader(verb: string, ids: readonly number[]): string {
  const full = `${WORK_HEADER}${verb} ${ids.join(", ")}`;
  return full.length > MAX_HEADER ? `${WORK_HEADER}${verb} ${String(ids.length)} items` : full;
}

/** One block per item with its title, evidence (when it has one) and What text. Every body line is
 *  indented, so no line of an item's prose can read as a `Closes:` or `Co-Authored-By:` trailer. */
function landingBlocks(records: readonly LandingRecord[]): string {
  return records
    .map((record) =>
      [
        `${padId(record.id)} ${record.title}`,
        ...(record.evidence === null ? [] : [`  evidence: ${record.evidence}`]),
        ...record.what.split(/\r?\n/u).map((line) => (line.trim() === "" ? "" : `  ${line.trimEnd()}`)),
      ].join("\n"),
    )
    .join("\n\n");
}

/** The landing commit message: the header, the item blocks and the trailer. */
export function landingMessage(records: readonly LandingRecord[], trailer: string): string {
  const header = workHeader(
    LAND_VERB,
    records.map((record) => record.id),
  );
  return `${header}\n\n${landingBlocks(records)}\n\n${trailer}`;
}

/** The pieces a caller pastes into its own commit message when the landing is staged, not committed. */
export function stagedLanding(records: readonly LandingRecord[]): StagedLanding {
  return { record: landingBlocks(records), closes: `Closes: ${records.map((record) => String(record.id)).join(", ")}` };
}

/** The message of the commit `--commit` makes on a board write: the item ids it carries and the trailer. */
export function workCommitMessage(ids: readonly number[], trailer: string): string {
  return `${workHeader("update", ids)}\n\n${trailer}`;
}
