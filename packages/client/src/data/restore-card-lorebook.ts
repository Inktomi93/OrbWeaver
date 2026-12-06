// The explicit RESTORE-embedded-book door — `POST /api/import/restore-card-lorebook`. Raw fetch (a
// Hono multipart route, not tRPC), the `import-characters.ts` shape: ONE card file's bytes, matched
// server-side against the character those exact bytes imported as (an ordinary re-upload through
// `/api/import` now KEEPS an edited primary book — this is the separate, explicitly-asked-for door that
// puts the card's own book back).
//
// The server NEVER THROWS for a bad/unmatched card — `runCardLorebookRestore`'s refusal rides back as a
// 400 body with `{ok:false, error}`, exactly like a card import's per-file `failed[]` isolation, so a
// caller renders it as data. A whole-request rejection (401/403/413/5xx — no auth, no CSRF, over-size, a
// server fault) is the only arm that throws.

import { CSRF_HEADER } from "@orb/contracts/identity";
import type { CardLorebookRestoreResult } from "@orb/contracts/import";
import { cardLorebookRestoreResultSchema } from "@orb/contracts/import";
import { PORTABILITY_ROUTES } from "@orb/contracts/portability";
import { UPLOAD_FILE_FIELD } from "@orb/contracts/uploads";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { throwHttpError } from "./http-error.ts";

/** POST one card file's bytes to the restore route and return the server's verdict (`replaced:false` means
 *  the character held no primary book and the card's book landed fresh). The 400 "this
 *  card doesn't match anything of yours" arm still carries a real JSON body and is read as data, never
 *  thrown — only a whole-request rejection (a status the route never uses for its own refusal) throws. */
export async function restoreCardLorebook(file: File): Promise<CardLorebookRestoreResult> {
  const form = new FormData();
  form.append(UPLOAD_FILE_FIELD, file);
  const response = await fetch(PORTABILITY_ROUTES.restoreCardLorebook, {
    method: "POST",
    body: form,
    headers: { [CSRF_HEADER]: "1" },
  });
  if (!response.ok && response.status !== HTTP_STATUS.badRequest) {
    await throwHttpError("restoreCardLorebook", response);
  }
  return cardLorebookRestoreResultSchema.parse(await response.json());
}
