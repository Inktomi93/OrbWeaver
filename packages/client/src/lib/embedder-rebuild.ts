// The embedder-change rebuild as the client speaks of it: the confirm's words before a change that rebuilds the
// search index, and the vector role row's rebuild line after. Pure and barrel-free, because node-side CT specs import it.

import type { Capability, EmbedSpaceChangePreview, EmbedTargetRefusal, RoutableTask } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import type { WorkloadKind, WorkloadStatus } from "@orb/contracts/workloads";
import { ACTIVE_WORKLOAD_STATUSES, EMBEDDER_REBUILD_KINDS } from "@orb/contracts/workloads";
import type { UserId } from "@orb/kit/ids";
import { groupThousands, sentenceCase } from "@orb/kit/strings";
import { SMALL_EMBED_WINDOW_TOKENS } from "./embedding.ts";
import { grouped } from "./fact-format.ts";
import type { NotifyNotice } from "./notify.ts";
import { trpcErrorDetailFlag, trpcErrorDetailNumber, trpcErrorReason } from "./trpc-error-reason.ts";

/** The roles whose binding defines the owner's vector space; re-pointing the user's own one can rebuild the index. */
export const VECTOR_ROLES: readonly RoutableTask[] = ["embed", "imageEmbed"];

/** The embedder-change confirm's fixed words. */
export const REINDEX_CONFIRM_COPY = {
  title: "Rebuild your search index?",
  confirmLabel: "Rebuild index",
  thisChange: "This change",
  pause: {
    search: "search",
    pictures: "picture search",
    memory: "memory recall",
  },
  resummarize: "Rebuilding chat memory re-summarizes your chats with the Utility model.",
  noUtility: "Chat memory can't rebuild until a Utility model is set.",
  notRecorded: "The index's earlier embedding settings weren't recorded, so they can't be compared.",
  unnamedCause: "The embedding connection is another one, or its headers, extras or address path changed, so its vectors can't be known to match the old ones.",
  unset: "not set",
} as const;

const SPOKEN_LIST = new Intl.ListFormat("en", { type: "conjunction" });

/** What one stored vector of each scope is, in the user's words. */
const REINDEX_SCOPE_NOUNS = {
  cards: "cards",
  memory: "chat memory entries",
  documents: "databank passages",
  images: "pictures",
} as const satisfies Record<keyof EmbedSpaceChangePreview["stored"], string>;

/** Ask first only when the change moves to a new embedding generation AND that index holds something:
 *  rebuilding an empty index costs nothing the user could want to weigh. */
export function reindexNeedsConfirm(preview: EmbedSpaceChangePreview): boolean {
  return preview.reindex && preview.embedCalls > 0;
}

/** What pauses, named from the scopes the rebuild actually covers: text search, picture search alone, memory. */
function pausedScopes(stored: EmbedSpaceChangePreview["stored"]): readonly string[] {
  const search = stored.cards > 0 || stored.documents > 0 ? [REINDEX_CONFIRM_COPY.pause.search] : [];
  const pictures = search.length === 0 && stored.images > 0 ? [REINDEX_CONFIRM_COPY.pause.pictures] : [];
  return [...search, ...pictures, ...(stored.memory > 0 ? [REINDEX_CONFIRM_COPY.pause.memory] : [])];
}

// A whole number is grouped as every count the confirm says is ("1,024"); any other value is said as stored.
function spelledFact(value: string | null): string {
  if (value === null) {
    return REINDEX_CONFIRM_COPY.unset;
  }
  return /^\d+$/u.test(value) ? groupThousands(Number(value)) : value;
}

/** What the change deletes, led by the change: the encoder facts it moves when the server could name them, else the
 *  caller's names for the edit, so every confirm says what the user changed. */
function changeLead(move: EmbedSpaceChangePreview["spaceMove"] | null, names: readonly string[], index: string): string {
  if (move !== null && move.moved.length > 0) {
    const changes = SPOKEN_LIST.format(move.moved.map((fact) => `the ${fact.name} from ${spelledFact(fact.before)} to ${spelledFact(fact.after)}`));
    return `Changing ${changes} deletes ${index} and rebuilds it.`;
  }
  if (names.length === 0) {
    return `${REINDEX_CONFIRM_COPY.thisChange} deletes ${index} and rebuilds it.`;
  }
  return `${sentenceCase(SPOKEN_LIST.format(names))}: saving ${names.length === 1 ? "it" : "them"} deletes ${index} and rebuilds it.`;
}

/** What pauses while the rebuild runs: "Search pauses", or "Both search and memory recall pause". */
function pauseSubject(paused: readonly string[]): string {
  const [only, ...more] = paused;
  return only !== undefined && more.length === 0 ? `${sentenceCase(only)} pauses` : `Both ${SPOKEN_LIST.format(paused)} pause`;
}

/** Why the old vectors cannot be kept: the one moved fact's reason, or why no fact could be named. Several moved facts
 *  are named in the lead and give no single reason. */
function whySentence(move: EmbedSpaceChangePreview["spaceMove"]): readonly string[] {
  if (!move.recorded) {
    return [REINDEX_CONFIRM_COPY.notRecorded];
  }
  const [only, ...more] = move.moved;
  if (only === undefined) {
    return [REINDEX_CONFIRM_COPY.unnamedCause];
  }
  return more.length === 0 ? [`${sentenceCase(only.reason)}.`] : [];
}

/** The confirm's consequence: the change and what it deletes first, then why, what pauses while it rebuilds, and what
 *  chat memory needs. `null` = the preview could not be read, so the counts are unknown and it says only what the change
 *  does. `names` are the caller's words for the edit, one per field it sets. */
export function reindexConfirmDescription(preview: EmbedSpaceChangePreview | null, names: readonly string[] = []): string {
  if (preview === null) {
    return `${changeLead(null, names, "your search index")} ${pauseSubject([REINDEX_CONFIRM_COPY.pause.search])} until it finishes.`;
  }
  const parts = (Object.keys(REINDEX_SCOPE_NOUNS) as (keyof EmbedSpaceChangePreview["stored"])[])
    .filter((scope) => preview.stored[scope] > 0)
    .map((scope) => `${groupThousands(preview.stored[scope])} ${REINDEX_SCOPE_NOUNS[scope]}`);
  const paused = pausedScopes(preview.stored);
  const memory = preview.stored.memory > 0 ? [preview.utilityModelSet ? REINDEX_CONFIRM_COPY.resummarize : REINDEX_CONFIRM_COPY.noUtility] : [];
  return [
    changeLead(preview.spaceMove, names, `your search index (${SPOKEN_LIST.format(parts)})`),
    ...whySentence(preview.spaceMove),
    `${pauseSubject(paused)} while ${groupThousands(preview.embedCalls)} items rebuild in the background under Settings → Jobs.`,
    ...memory,
  ].join(" ");
}

/** Why the server undid an embedder write before anything moved, or `null` when it failed for another reason. */
export function embedRefusalOf(error: unknown): EmbedTargetRefusal | null {
  const reason = trpcErrorReason(error);
  if (reason === CONNECTION_OP_CODES.embedUnreachable) {
    return { kind: "unreachable" };
  }
  if (reason === CONNECTION_OP_CODES.embedAuth) {
    return { kind: "auth" };
  }
  if (reason !== CONNECTION_OP_CODES.embedWidthUnmakeable) {
    return null;
  }
  const stated = trpcErrorDetailNumber(error, "stated");
  const measured = trpcErrorDetailNumber(error, "measured");
  return stated === null || measured === null
    ? null
    : { kind: "width", stated, measured, truncatable: trpcErrorDetailFlag(error, "truncatable"), assumed: trpcErrorDetailFlag(error, "assumed") };
}

/** The `data-refusal` a refusal line carries, per refusal kind. */
export const EMBED_REFUSAL_SLOTS = {
  width: "embed-width",
  unreachable: "embed-unreachable",
  auth: "embed-auth",
} as const satisfies Record<EmbedTargetRefusal["kind"], string>;

/** The next step after an embedder did not answer: a sleeping or stopped server is the usual cause. */
const UNREACHABLE_NEXT_STEP = "Check that its server is running, then try again.";

/** The next step after an embedder's server refused the key: the key is fixed where it is kept. */
const AUTH_NEXT_STEP = "Check the key under Credentials, then try again.";

type WidthRefusal = Extract<EmbedTargetRefusal, { readonly kind: "width" }>;

/** The width row's own formatter says each width ({@link grouped}), so the row and its refusal read one number one way.
 *  "makes 768-wide vectors, not 1,024", "makes at most 1,024-wide…" for a model that can shorten its vectors, and
 *  "…not the 1,024 assumed for it" when no width was set, so the user is not told they stated one. */
function makesWidth(refusal: WidthRefusal): string {
  const stated = grouped(refusal.stated);
  return `makes ${refusal.truncatable ? "at most " : ""}${grouped(refusal.measured)}-wide vectors, not ${refusal.assumed ? `the ${stated} assumed for it` : stated}`;
}

/** A role re-pointed at a connection, as the rebuild confirm names the change: "Text embedding on Corpus embed". */
export function roleMoveName(role: string, to: string): string {
  return `${role} on ${to}`;
}

/** Why an embedder write was refused, and what to do next. `embedder` names the connection where the control beside
 *  the line no longer shows it (a picker rolled back to what is bound). */
export function embedRefusalText(refusal: EmbedTargetRefusal, embedder?: string): string {
  switch (refusal.kind) {
    case "unreachable":
      return `Couldn't reach ${embedder ?? "this embedder"} to check its vector width, so nothing changed. ${UNREACHABLE_NEXT_STEP}`;
    case "auth":
      return `${embedder ?? "This embedder"} refused its key, so its vector width couldn't be checked and nothing changed. ${AUTH_NEXT_STEP}`;
    case "width":
      return `${embedder ?? "This model"} ${makesWidth(refusal)}, so nothing changed. Set its vector width under Advanced to ${grouped(refusal.measured)}.`;
  }
}

/** A refused edit's line, naming the edit: `change` is the edit in the user's words ("Model corpus-embed-v2", or a fact
 *  row's lowercase name), so the line stays true after another edit lands. It opens the sentence, so it is capitalized. */
export function refusedEditText(change: string, refusal: EmbedTargetRefusal): string {
  const edit = sentenceCase(change);
  switch (refusal.kind) {
    case "unreachable":
      return `${edit} wasn't saved: the embedder couldn't be reached to check its vector width. ${UNREACHABLE_NEXT_STEP}`;
    case "auth":
      return `${edit} wasn't saved: the embedder refused its key, so its vector width couldn't be checked. ${AUTH_NEXT_STEP}`;
    case "width":
      return `${edit} wasn't saved: this model ${makesWidth(refusal)}. Set its vector width under Advanced to ${grouped(refusal.measured)}.`;
  }
}

/** The same refusal said on the editor row whose change it refused. The rollback already put the row back, so it says
 *  what was kept rather than what to set. */
export function embedRefusalRowText(refusal: EmbedTargetRefusal): string {
  switch (refusal.kind) {
    case "unreachable":
      return `Kept as it was: couldn't reach this embedder to check its vector width. ${UNREACHABLE_NEXT_STEP}`;
    case "auth":
      return `Kept as it was: this embedder refused its key. ${AUTH_NEXT_STEP}`;
    case "width":
      return `Kept as it was: this model ${makesWidth(refusal)}.`;
  }
}

/** The title of the toast that says a refusal after its control closed; the reason rides as its description. */
export const EMBED_REFUSAL_TOAST_TITLE = "Embedder change not applied";

/** The status line while the server checks the embedder a write would move the index onto. */
export function embedderCheckingText(embedder?: string): string {
  return `Checking ${embedder ?? "this embedder"}…`;
}

/** The status while guarded edits are being checked one at a time: the one asking and every one waiting its turn. */
export function reindexWaitingText(count: number): string {
  return count === 1 ? "Checking your change before it's saved…" : `Checking ${String(count)} changes before they're saved, one at a time…`;
}

/** The notice for an editor change dropped because the user left the editor before its rebuild confirm was answered: what
 *  was dropped, on which connection, and that the notice's action reopens it. `edits` name each field the change set, in the
 *  user's words; a name that opens a sentence is capitalized. */
export function droppedEditsNotice(edits: readonly string[], connection: string): { readonly title: string; readonly description: string } {
  const one = edits.length === 1;
  return {
    title: one ? `${sentenceCase(edits.join(""))} wasn't saved on ${connection}` : `${String(edits.length)} changes weren't saved on ${connection}`,
    description: `${one ? "" : `${sentenceCase(edits.join("; "))}. `}You left the connection before the rebuild ${one ? "it needs" : "they need"} was confirmed. Open it to make ${one ? "it" : "them"} again.`,
  };
}

/** Leaving the surface before a change's confirm was answered drops that change; this says so. */
export function reindexDroppedNotice(): NotifyNotice {
  return {
    title: "A change wasn't saved",
    description: "You left before its rebuild was confirmed. Make it again to save it.",
  };
}

/** The vector role row's rebuild line while an embedder change re-indexes, and after one failed. */
export const REBUILD_STATUS_COPY = {
  running: "Re-indexing: search paused.",
  failed: "Rebuild failed: search is paused until a retry finishes.",
} as const;

/**
 * The text embed row's notice that its model reads only a small window, or `null` when the window is not small. A
 * local encoder windows long text without loss, so it never gets one whatever its accepted input size.
 */
export function embedWindowNotice(capability: Capability | null): string | null {
  if (
    capability?.kind !== "embedding" ||
    capability.embedding.localTextEncoding !== undefined ||
    capability.embedding.maxInputTokens >= SMALL_EMBED_WINDOW_TOKENS
  ) {
    return null;
  }
  return `This model reads only the first ${groupThousands(capability.embedding.maxInputTokens)} tokens of a long card, so search finds a long card by its opening. A model with a larger window indexes more of it.`;
}

/** The control beside a rebuild line or a paused search that opens the rebuild's jobs. */
export const REBUILD_JOBS_LABEL = "See Jobs";

/** What a search surface says while the owner's index is moving: for the rebuild running, failed, or no rebuild found. */
export const SEARCH_PAUSED_COPY = {
  running: "Search is paused while your index rebuilds.",
  failed: "The last rebuild failed, so search is paused. Retry it under Jobs.",
  unknown: "Search is paused until your index is rebuilt.",
  textInstead: "Search Text instead",
} as const;
type RebuildState = keyof typeof REBUILD_STATUS_COPY;

/** The fields of a `workloads.list` row the rebuild state reads. */
interface RebuildRow {
  readonly kind: WorkloadKind;
  readonly status: WorkloadStatus;
  readonly ownerId: UserId | null;
  readonly createdAt: number;
  readonly params: unknown;
}

function isEmbedderRebuild(row: RebuildRow): boolean {
  const { params } = row;
  return (
    EMBEDDER_REBUILD_KINDS.some((kind) => kind === row.kind) &&
    typeof params === "object" &&
    params !== null &&
    "embedderChanged" in params &&
    params.embedderChanged === true
  );
}

/**
 * The viewer's embedder rebuild (their own, or a box-wide sweep), shown only while their search is paused for it:
 * running while the newest rebuild of any kind is active, failed when one of them failed, else nothing.
 *
 * @remarks The space status decides first: once search answers, an older failed row is history, not the state. A move
 * whose memory is off queues no memory rebuild, so a failed memory row can outlive the rebuild that superseded it.
 */
export function embedderRebuildState(
  rows: readonly RebuildRow[],
  viewerId: UserId | null,
  space: { readonly paused: boolean } | undefined,
): RebuildState | null {
  if (space?.paused !== true) {
    return null;
  }
  const newestByKind = new Map<string, RebuildRow>();
  for (const row of rows.filter((candidate) => isEmbedderRebuild(candidate) && (candidate.ownerId === null || candidate.ownerId === viewerId))) {
    const newest = newestByKind.get(row.kind);
    if (newest === undefined || row.createdAt > newest.createdAt) {
      newestByKind.set(row.kind, row);
    }
  }
  const newest = [...newestByKind.values()];
  if (newest.some((row) => ACTIVE_WORKLOAD_STATUSES.some((status) => status === row.status))) {
    return "running";
  }
  return newest.some((row) => row.status === "failed" || row.status === "worker_died") ? "failed" : null;
}
