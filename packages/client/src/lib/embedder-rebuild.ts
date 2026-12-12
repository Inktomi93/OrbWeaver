// The embedder-change rebuild as the client speaks of it: the confirm's words before a change that rebuilds the
// search index, and the vector role row's rebuild line after. Pure and barrel-free, because node-side CT specs import it.

import type { Capability, EmbedSpaceChangePreview, EmbedTargetRefusal, RoutableTask } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES, SMALL_EMBED_WINDOW_TOKENS } from "@orb/contracts/inference";
import type { WorkloadKind, WorkloadStatus } from "@orb/contracts/workloads";
import { ACTIVE_WORKLOAD_STATUSES, EMBEDDER_REBUILD_KINDS } from "@orb/contracts/workloads";
import type { UserId } from "@orb/kit/ids";
import { groupThousands } from "@orb/kit/strings";
import type { NotifyNotice } from "./notify.ts";
import { trpcErrorDetailFlag, trpcErrorDetailNumber, trpcErrorReason } from "./trpc-error-reason.ts";

/** The roles whose binding defines the owner's vector space; re-pointing the user's own one can rebuild the index. */
export const VECTOR_ROLES: readonly RoutableTask[] = ["embed", "imageEmbed"];

/** The embedder-change confirm's fixed words. */
export const REINDEX_CONFIRM_COPY = {
  title: "Rebuild your search index?",
  confirmLabel: "Rebuild index",
  unknown: "This change deletes your search index and rebuilds it.",
  pause: {
    search: "Search pauses until the rebuild finishes.",
    pictures: "Picture search pauses until the rebuild finishes.",
    memory: "Memory recall pauses until the rebuild finishes.",
  },
  resummarize: "Rebuilding chat memory re-summarizes your chats with the Utility model.",
  noUtility: "Chat memory can't rebuild until a Utility model is set.",
  notRecorded: "The earlier embedding model's settings weren't recorded, so what changed can't be named.",
  unnamedCause: "The embedding connection is another one, or its headers, extras or address path changed, so its vectors can't be known to match the old ones.",
  unset: "not set",
} as const;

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
function pauseSentences(stored: EmbedSpaceChangePreview["stored"]): readonly string[] {
  const sentences: string[] = [];
  if (stored.cards > 0 || stored.documents > 0) {
    sentences.push(REINDEX_CONFIRM_COPY.pause.search);
  } else if (stored.images > 0) {
    sentences.push(REINDEX_CONFIRM_COPY.pause.pictures);
  }
  if (stored.memory > 0) {
    sentences.push(REINDEX_CONFIRM_COPY.pause.memory);
  }
  return sentences;
}

/** The sentences that say which encoder facts move the library, or that the earlier ones were never recorded. */
function moveSentences(move: EmbedSpaceChangePreview["spaceMove"]): readonly string[] {
  if (!move.recorded) {
    return [REINDEX_CONFIRM_COPY.notRecorded];
  }
  if (move.moved.length === 0) {
    return [REINDEX_CONFIRM_COPY.unnamedCause];
  }
  const spelled = (value: string | null): string => value ?? REINDEX_CONFIRM_COPY.unset;
  return move.moved.map((fact) => `${fact.name} changed from ${spelled(fact.before)} to ${spelled(fact.after)}: ${fact.reason}.`);
}

/** The confirm's consequence. `null` = the preview could not be read, so the counts are unknown and the
 *  description says only what the change does. */
export function reindexConfirmDescription(preview: EmbedSpaceChangePreview | null): string {
  if (preview === null) {
    return `${REINDEX_CONFIRM_COPY.unknown} ${REINDEX_CONFIRM_COPY.pause.search}`;
  }
  const parts = (Object.keys(REINDEX_SCOPE_NOUNS) as (keyof EmbedSpaceChangePreview["stored"])[])
    .filter((scope) => preview.stored[scope] > 0)
    .map((scope) => `${groupThousands(preview.stored[scope])} ${REINDEX_SCOPE_NOUNS[scope]}`);
  const memory = preview.stored.memory > 0 ? [preview.utilityModelSet ? REINDEX_CONFIRM_COPY.resummarize : REINDEX_CONFIRM_COPY.noUtility] : [];
  return [
    `This change deletes your search index (${parts.join(", ")}) and rebuilds it.`,
    ...moveSentences(preview.spaceMove),
    ...pauseSentences(preview.stored),
    ...memory,
    `Rebuilding ${groupThousands(preview.embedCalls)} items runs in the background: follow it under Settings → Jobs.`,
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

/** "makes 768-wide vectors, not 1,024", "makes at most 1,024-wide…" for a model that can shorten its vectors, and
 *  "…not the 1,024 assumed for it" when no width was set, so the user is not told they stated one. */
function makesWidth(refusal: WidthRefusal): string {
  const stated = groupThousands(refusal.stated);
  return `makes ${refusal.truncatable ? "at most " : ""}${groupThousands(refusal.measured)}-wide vectors, not ${refusal.assumed ? `the ${stated} assumed for it` : stated}`;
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
      return `${embedder ?? "This model"} ${makesWidth(refusal)}, so nothing changed. Set its vector width under Advanced to ${groupThousands(refusal.measured)}.`;
  }
}

/** A refused edit's line, naming the edit: `edit` is the change in the user's words ("Model corpus-embed-v2"), so the
 *  line stays true after another edit lands. */
export function refusedEditText(edit: string, refusal: EmbedTargetRefusal): string {
  switch (refusal.kind) {
    case "unreachable":
      return `${edit} wasn't saved: the embedder couldn't be reached to check its vector width. ${UNREACHABLE_NEXT_STEP}`;
    case "auth":
      return `${edit} wasn't saved: the embedder refused its key, so its vector width couldn't be checked. ${AUTH_NEXT_STEP}`;
    case "width":
      return `${edit} wasn't saved: this model ${makesWidth(refusal)}. Set its vector width under Advanced to ${groupThousands(refusal.measured)}.`;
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

/** Leaving the surface while guarded edits were still being checked drops every one not yet written; this says so. */
export function reindexDroppedNotice(count: number): NotifyNotice {
  return {
    title: count === 1 ? "A change wasn't saved" : `${String(count)} changes weren't saved`,
    description: `You left while ${count === 1 ? "it was" : "they were"} still being checked. Make ${count === 1 ? "it" : "them"} again to save ${count === 1 ? "it" : "them"}.`,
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
