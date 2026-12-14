// workloads-failure-copy — the Workloads pane's friendly failure mapping: a pure client-side lookup from
// a raw runner exception string, or a coded import failure, to user-actionable copy. DOM-free. The row shows the friendly line,
// keeps the raw string one disclosure away for support.

import type { ImportRunFailure } from "@orb/contracts/import";
import { IMPORT_BACKUP_NEWER, IMPORT_BACKUP_UNREADABLE, IMPORT_STORAGE_FAILED } from "@orb/contracts/import";
import { groupThousands } from "@orb/kit/strings";
import { importRunFailureOf } from "./run-failure.ts";

/** What a delegated admin reads when the account list fails: without it no row can be told from the box owner's, so
 *  the controls on other people's rows stay hidden. */
export const OTHERS_CONTROLS_HIDDEN_TEXT = "Couldn't load the account list, so the controls on other people's rows are hidden.";

/** A failure class → user-actionable copy; each entry pairs a lowercase substring matcher with its copy. */
interface FailureClass {
  readonly match: readonly string[];
  /** When present, the failure must also carry one of these. */
  readonly also?: readonly string[];
  readonly friendly: string;
}

const FAILURE_CLASSES: readonly FailureClass[] = [
  {
    // Listed first so it wins over any coincidental substring in a normal runtime error.
    match: ["a dependency did not succeed", "dependency_failed"],
    friendly: "This job never ran. One of the jobs it depends on didn't succeed. Retry after its dependencies finish.",
  },
  {
    // An embed call's own label (`<provider> embed (<model>)`, `image-embed`) beside a server that did not answer. Listed
    // before the generic network class so a rebuild says which server to check.
    match: [" embed (", "image-embed"],
    also: ["econnrefused", "fetch failed", "socket hang up", "enotfound", "etimedout", "server", "unavailable", "bad gateway", "down"],
    friendly: "The embedding server didn't answer, so this run stopped. Check that the server is running, then Retry.",
  },
  {
    match: ["model file", "model buffer", "onnx", "no model", "model not found", "model unavailable"],
    friendly: "A required local model wasn't available. Check the model is installed, then retry.",
  },
  {
    match: ["econnrefused", "etimedout", "enotfound", "fetch failed", "network", "socket hang up"],
    friendly: "A network or provider call failed. Check the connection, then retry.",
  },
  {
    match: ["timed out", "timeout", "deadline"],
    friendly: "The job took too long and timed out. Retry: it resumes where it left off.",
  },
  {
    match: ["out of memory", "oom", "enospc", "no space"],
    friendly: "The job ran out of memory or disk. Free some space, then retry.",
  },
  {
    match: ["rate limit", "429", "too many requests", "quota"],
    friendly: "The provider rate-limited this run. Wait a moment, then retry.",
  },
  {
    match: ["worker heartbeat", "worker_died", "reaped"],
    friendly: "The worker running this job stopped unexpectedly. Retry to run it again.",
  },
];

// The two spellings of "the embedder's vectors are not the width the connection states": the embeddings store's
// width check and the inference backends' fit. Both name the stated width and the produced one.
const WIDTH_MISMATCHES: readonly { readonly pattern: RegExp; readonly stated: number; readonly made: number }[] = [
  { pattern: /declared space dim (\d+), embedder returned (\d+)/u, stated: 1, made: 2 },
  { pattern: /returned a (\d+)-wide vector, but the connection states (\d+)/u, stated: 2, made: 1 },
];

/** The rebuild-stopped line for an embedder whose real width disagrees with its connection, or `null`. */
function widthMismatchCopy(raw: string): string | null {
  for (const { pattern, stated, made } of WIDTH_MISMATCHES) {
    const match = pattern.exec(raw);
    const statedWidth = Number(match?.[stated]);
    const madeWidth = Number(match?.[made]);
    if (match !== null && Number.isFinite(statedWidth) && Number.isFinite(madeWidth)) {
      const madeText = groupThousands(madeWidth);
      return `The rebuild stopped: this embedder makes ${madeText}-wide vectors but the connection says ${groupThousands(statedWidth)}. Set the vector width under Advanced to ${madeText}, then Retry.`;
    }
  }
  return null;
}

/** What a person reads for each coded import failure; the run stores the code, never words of its own. */
export const IMPORT_RUN_FAILURE_COPY: Readonly<Record<ImportRunFailure, string>> = {
  [IMPORT_STORAGE_FAILED]:
    "The library database could not save part of this import, so the import stopped. Files imported before that point are kept. Try the import again.",
  [IMPORT_BACKUP_NEWER]: "This backup was made by a newer version of Orbweaver, so nothing was imported. Update this install, then restore it.",
  [IMPORT_BACKUP_UNREADABLE]: "This backup's format file cannot be read, so nothing was imported. Download a new backup from the install that made it.",
};

/** The user-actionable line for a raw failure string, or `null` when nothing maps. */
export function friendlyWorkloadError(raw: string): string | null {
  const coded = importRunFailureOf(raw);
  if (coded !== null) {
    return IMPORT_RUN_FAILURE_COPY[coded];
  }
  const width = widthMismatchCopy(raw);
  if (width !== null) {
    return width;
  }
  const haystack = raw.toLowerCase();
  for (const cls of FAILURE_CLASSES) {
    if (cls.match.some((needle) => haystack.includes(needle)) && (cls.also?.some((needle) => haystack.includes(needle)) ?? true)) {
      return cls.friendly;
    }
  }
  return null;
}
