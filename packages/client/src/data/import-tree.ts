// data/import-tree — the folder-import POST helper. Raw fetch (a Hono multipart handler, not tRPC): each
// picked file rides the repeated `file` field, its `webkitRelativePath` carried AS the part filename so the
// server can reconstruct the tree. Workload-backed: the route stages the batch + starts a per-owner import
// workload, replying `202 { workloadId }`; progress streams over the same workloads.subscribe machinery.
// What a picked folder sends, skips and splits is decided before any request by `./import-tree-plan.ts`;
// `secrets.json` is dropped here too, whatever the caller planned.

import { CSRF_HEADER } from "@orb/contracts/identity";
import type { ImportStarted, PersonaCollision, PersonaCollisionChoices, TreeLayoutDeclaration } from "@orb/contracts/import";
import {
  encodePersonaCollisionChoices,
  importRefusalSchema,
  importStartedSchema,
  isStSecretsFile,
  PERSONA_COLLISION_FIELD,
  personaCollisionReviewSchema,
  ST_SETTINGS_FILE,
  TREE_DRY_RUN_FIELD,
  TREE_DRY_RUN_VALUE,
  TREE_FILE_FIELD,
  TREE_LAYOUT_FIELD,
} from "@orb/contracts/import";
import { PORTABILITY_ROUTES } from "@orb/contracts/portability";
import { HttpError, readJsonBody, throwHttpError } from "./http-error.ts";

/** `webkitRelativePath` is present on a directory-picked File in a real browser, but it's a non-standard
 *  Chromium extension the DOM lib types as always-`string` — jsdom (and any spec-faithful `File`) doesn't
 *  implement it at all, so it's genuinely `undefined` at runtime despite the type. Read it through
 *  `unknown` so TS can't "prove" the always-present lie away. */
/** The browser's directory-relative path for a picked file (`characters/Aria.png`), or its bare name. */
export function relativePathOf(file: File): string {
  return "webkitRelativePath" in file && file.webkitRelativePath.length > 0 ? file.webkitRelativePath : file.name;
}

/** Throw the server's own refusal line for a non-OK tree route answer, so the dialog shows the sentence and not the
 *  JSON that carried it. An answer that is not that body keeps the status-line error. */
async function throwTreeRefusal(prefix: string, response: Response): Promise<never> {
  const refusal = importRefusalSchema.safeParse(await readJsonBody(response.clone()));
  if (refusal.success) {
    throw new HttpError(refusal.data.error, response.status);
  }
  return await throwHttpError(prefix, response);
}

/** POST one upload's files (each carrying its `webkitRelativePath`) to the tree-import route; resolve the
 *  enqueued workload id. Throws on a non-OK response (400 = unrecognized/invalid layout or a rejected path;
 *  409 = an import is already running; 413 = too large; 401/403 = auth/CSRF) whose message is the server's `{ error }` line.
 *  A `secrets.json` is dropped here whatever the caller planned — API keys never leave the browser. `layout`
 *  is the plan's declaration for one upload of a split native folder. `dryRun` asks the same workload to report
 *  what the upload holds and write nothing. `signal` ends the request, and the bytes still in flight, when it aborts. */
export async function importTree(
  files: readonly File[],
  personaCollisions: PersonaCollisionChoices = {},
  layout: TreeLayoutDeclaration | null = null,
  { dryRun = false, signal }: { readonly dryRun?: boolean; readonly signal?: AbortSignal } = {},
): Promise<ImportStarted> {
  const form = new FormData();
  for (const file of files) {
    const relPath = relativePathOf(file);
    if (isStSecretsFile(relPath)) {
      continue;
    }
    // The 3rd arg overrides the part filename with the browser's relative path (`characters/Aria.png`).
    form.append(TREE_FILE_FIELD, file, relPath);
  }
  for (const choice of encodePersonaCollisionChoices(personaCollisions)) {
    form.append(PERSONA_COLLISION_FIELD, choice);
  }
  if (layout !== null) {
    form.append(TREE_LAYOUT_FIELD, layout);
  }
  if (dryRun) {
    form.append(TREE_DRY_RUN_FIELD, TREE_DRY_RUN_VALUE);
  }
  const response = await fetch(PORTABILITY_ROUTES.importTree, {
    method: "POST",
    body: form,
    headers: { [CSRF_HEADER]: "1" },
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    await throwTreeRefusal("importTree", response);
  }
  return importStartedSchema.parse(await response.json());
}

const AVATARS_DIR_SEGMENT = "User Avatars";

/** The files the persona review reads: every profile's `settings.json` and its `User Avatars/` art. */
function isReviewFile(relPath: string): boolean {
  return relPath.split("/").at(-1) === ST_SETTINGS_FILE || relPath.split("/").includes(AVATARS_DIR_SEGMENT);
}

/** The persona files among `files`: all that the folder's personas are read from, so uploading them alone (a dry run)
 *  judges the personas again under new answers without sending the rest of the folder. */
export function personaFilesOf(files: readonly File[]): readonly File[] {
  return files.filter((file) => isReviewFile(relativePathOf(file)));
}

/** Ask the server which personas in the picked folder share a name with one you already own but differ in
 *  content. Read-only: nothing is staged. A folder with no `settings.json` has nothing to ask and makes no
 *  request. */
export async function reviewTreePersonas(files: readonly File[]): Promise<readonly PersonaCollision[]> {
  const reviewed = personaFilesOf(files);
  if (!reviewed.some((file) => relativePathOf(file).split("/").at(-1) === ST_SETTINGS_FILE)) {
    return [];
  }
  const form = new FormData();
  for (const file of reviewed) {
    form.append(TREE_FILE_FIELD, file, relativePathOf(file));
  }
  const response = await fetch(PORTABILITY_ROUTES.importTreeReview, { method: "POST", body: form, headers: { [CSRF_HEADER]: "1" } });
  if (!response.ok) {
    await throwTreeRefusal("reviewTreePersonas", response);
  }
  return personaCollisionReviewSchema.parse(await response.json()).collisions;
}
