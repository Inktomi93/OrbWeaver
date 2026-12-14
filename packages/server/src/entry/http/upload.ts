// The multipart ingest registrar. Two mutating byte-ingest routes; app.ts resolves the Principal and
// derives the CSRF signal but does not gate on it, so each route enforces the belts itself: auth first
// (401 before the body is read) → CSRF (403 on any mutation missing the custom header) → a
// hono/body-limit stream cap (413 over-size, rejected before the whole body is buffered).
//   • POST /api/assets/upload — a single asset file → assets.store({ enforceMagic:true, maxBytes }).
//   • POST /api/import — character-card file(s) → delegates to entry/import/run-profile-import.
//   • POST /api/import/restore-card-lorebook — ONE card file → re-asserts its embedded lorebook over the
//     character those bytes imported as (a plain re-upload keeps the owner's edited book instead).
//
// The import route accepts already-extracted card files; a profile ZIP / dir collection is a later wave.

import type { AssetUploadRefusal } from "@orb/contracts/assets";
import { ASSET_UPLOAD_REFUSAL_CODES, assetKindSchema, canonicalMimeOf } from "@orb/contracts/assets";
import type { DocumentUploadRefusal } from "@orb/contracts/databank";
import { DOCUMENT_DESTINATION_FORM_FIELD } from "@orb/contracts/databank";
import { docUploadMime, EXTRACTION_OP_CODES } from "@orb/contracts/extraction";
import { ownFunderOf } from "@orb/contracts/identity";
import type { CardImportResult } from "@orb/contracts/import";
import { cardLorebookRestoreResultSchema } from "@orb/contracts/import";
import { PORTABILITY_ROUTES } from "@orb/contracts/portability";
import type { ImportCardScripts } from "@orb/contracts/regex";
import type { ImportTagPort } from "@orb/contracts/tag";
import { ASSET_UPLOAD_MAX_BYTES, DATABANK_UPLOAD_MAX_BYTES, DATABANK_UPLOAD_ROUTE, IMPORT_MAX_TOTAL_BYTES, UPLOAD_FILE_FIELD } from "@orb/contracts/uploads";
import type { ImportWorldInfoPort } from "@orb/contracts/world-info";
import { DomainOperationError } from "@orb/kit/errors";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import type { Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { AssetsService, ImportAssetPort } from "#domain/assets";
import { ASSET_UPLOAD_KINDS, AssetContentRejectedError } from "#domain/assets";
import type { ImportCharacterPort } from "#domain/character";
import type { DatabankService } from "#domain/databank";
import { documentDestinationSchema } from "#domain/databank";
import type { ExportCurrentCard, ImportFile } from "#domain/import";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import { hasCsrfHeader } from "#infra/auth";
import { classifyDomainError, domainReason } from "#transport/trpc";
import { runCardLorebookRestore, runProfileImport } from "../import/index.ts";
import type { PrincipalEnv } from "./contract/request-env.ts";

/** The assets slice this registrar consumes, derived from the service rather than restated. */
export type UploadAssetsPort = Pick<AssetsService, "store">;
const FALLBACK_MIME = "application/octet-stream";
const ASSET_UPLOAD_ROUTE = "/api/assets/upload";
const CARD_IMPORT_REFUSED_EVENT = "import.card.refused";
const KIND_FIELD = "kind";
const NAME_FIELD = "name";

function documentUploadName(field: ReturnType<FormData["get"]>, filename: string): string {
  const name = typeof field === "string" && field.length > 0 ? field : filename;
  return name.length > 0 ? name : "document";
}

const destinationFormSchema = z.string().transform((value, ctx) => {
  try {
    return documentDestinationSchema.parse(JSON.parse(value));
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof z.ZodError)) {
      throw error;
    }
    ctx.addIssue({ code: "custom", message: "invalid document destination" });
    return z.NEVER;
  }
});

const IMAGE_MIME_PREFIX = "image/";

export interface UploadDeps {
  /** Where a refused card's filename, reason and server sentence are logged. */
  readonly logger: Logger;
  /** Serves the asset-upload `store` and the import avatar-store (`ImportAssetPort`). */
  readonly assets: UploadAssetsPort & ImportAssetPort;
  readonly character: ImportCharacterPort;
  readonly tag: ImportTagPort;
  /** So a card exported from this library finds the row the app wrote instead of landing a twin (D376). */
  readonly exportCurrentCard: ExportCurrentCard;
  /** So an imported card's `character_book` actually lands (without it embedded books are dropped). */
  readonly worldInfo: ImportWorldInfoPort;
  /** So an imported card's embedded regex scripts land as attached library rows (without it they are dropped). */
  readonly importCardScripts: ImportCardScripts;
  /** The databank producer's binary front door (bytes → extract → chunk). */
  readonly databank: Pick<DatabankService, "upload">;
  /** The admin-tunable effective `maxImageBytes` — the asset route clamps an IMAGE-kind upload to the tighter
   *  of the route cap and this (the same per-request accessor the character/imagery asset stores use). A
   *  non-image kind (document/plugin) keeps the fixed route cap. */
  readonly maxImageBytes: () => number;
  /** The admin-tunable effective `maxDatabankBytes` — the databank route rejects (413) a document over this
   *  (already ≤ the static route belt; an override may only TIGHTEN). Read per request so a retune applies live. */
  readonly maxDatabankBytes: () => number;
}

async function fileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

/** Auth-first + CSRF gate, run as middleware before the body-limit belt so an anonymous/cross-site caller
 *  is rejected before a single body byte is read.
 *
 *  EVERY ARM NEEDS THE HEADER (Spine-Identity-and-Auth invariant 9). Each credential can be ambient: the
 *  browser auto-sends the session cookie, the loopback owner fallback rides the socket a browser on the box
 *  already speaks from, and a forward-auth proxy stamps its identity header on any request that carries the
 *  proxy's own login credential, which can itself be ambient (a `SameSite=None` cookie, a sibling service on
 *  the same site, HTTP Basic). Multipart form-data is a CORS-"simple" content-type, so a cross-site form
 *  reaches this route with no preflight on any of them; only the custom `x-orb-csrf` header, which a
 *  cross-origin page cannot set without a preflight the app never grants, tells the two apart. tRPC is NOT in
 *  this bucket: its mount refuses every non-JSON POST, and JSON forces that preflight (see
 *  transport/trpc/trpc.ts). */
const authCsrfGuard: MiddlewareHandler<PrincipalEnv> = async (c, next): ReturnType<MiddlewareHandler> => {
  const principal = c.get("principal");
  if (principal === null) {
    return c.body(null, HTTP_STATUS.unauthorized);
  }
  if (!hasCsrfHeader(c.req.raw.headers)) {
    return c.body(null, HTTP_STATUS.forbidden);
  }
  await next();
};

/** A `hono/body-limit` belt that returns a 413 (rather than throwing an HTTPException, which the app's
 *  observability onError would flatten to a 500). */
function bodyCap(maxBytes: number): ReturnType<typeof bodyLimit> {
  return bodyLimit({ maxSize: maxBytes, onError: (c) => c.body(null, HTTP_STATUS.contentTooLarge) });
}

/** The reason sent for an upload over the effective size cap. */
const TOO_LARGE_REASON = "it is over the upload size limit";

/** The typed answer for a store refusal the person can act on; rethrows any other fault. */
function uploadRefusal(
  c: { readonly json: (body: AssetUploadRefusal, status: typeof HTTP_STATUS.unsupportedMediaType | typeof HTTP_STATUS.contentTooLarge) => Response },
  err: unknown,
): Response {
  if (err instanceof AssetContentRejectedError) {
    return c.json({ error: err.reason, reason: err.refusal }, HTTP_STATUS.unsupportedMediaType);
  }
  if (err instanceof DomainOperationError && err.code === ASSET_UPLOAD_REFUSAL_CODES.tooLarge) {
    return c.json({ error: TOO_LARGE_REASON, reason: ASSET_UPLOAD_REFUSAL_CODES.tooLarge }, HTTP_STATUS.contentTooLarge);
  }
  throw err;
}

function documentUploadRefusal(c: Parameters<typeof uploadRefusal>[0], error: unknown): Response {
  if (error instanceof AssetContentRejectedError || (error instanceof DomainOperationError && error.code === ASSET_UPLOAD_REFUSAL_CODES.tooLarge)) {
    return uploadRefusal(c, error);
  }
  const modeled = classifyDomainError(error);
  // A tripwire maps to a 500 that only the app's error handler logs, so it rethrows like an unmodelled error.
  if (modeled === null || modeled.code === "INTERNAL_SERVER_ERROR") {
    throw error;
  }
  const reason = domainReason(modeled);
  const refusal: DocumentUploadRefusal = reason === undefined ? { error: modeled.message } : { error: modeled.message, reason };
  return Response.json(refusal, { status: getHTTPStatusCodeFromError(modeled) });
}

/** Register `POST /api/assets/upload` + `POST /api/import` on `app`. Each: auth-first → CSRF → body cap → handler. */
export function registerUpload(app: Hono<PrincipalEnv>, deps: UploadDeps): void {
  app.post(ASSET_UPLOAD_ROUTE, authCsrfGuard, bodyCap(ASSET_UPLOAD_MAX_BYTES), async (c) => {
    const principal = c.get("principal");
    if (principal === null) {
      return c.body(null, HTTP_STATUS.unauthorized);
    }
    const form = await c.req.formData();
    const file = form.get(UPLOAD_FILE_FIELD);
    if (!(file instanceof File)) {
      return c.json({ error: `missing "${UPLOAD_FILE_FIELD}" upload` }, HTTP_STATUS.badRequest);
    }
    const kind = assetKindSchema.safeParse(form.get(KIND_FIELD));
    if (!kind.success) {
      return c.json({ error: `invalid "${KIND_FIELD}" — expected an AssetKind` }, HTTP_STATUS.badRequest);
    }
    // A kind with no client door here enters only through its own door, never around it.
    if (!ASSET_UPLOAD_KINDS.some((served) => served === kind.data)) {
      return c.json({ error: `this route does not store a ${kind.data} asset` }, HTTP_STATUS.badRequest);
    }
    // An alias a browser reports (`audio/x-wav`) is stored, and signature-checked, under the type it names.
    const mime = file.type.length > 0 ? canonicalMimeOf(file.type) : FALLBACK_MIME;
    // An image upload obeys the TIGHTER of the route cap and the admin-tunable maxImageBytes; a non-image
    // kind (document/plugin bundle) keeps the fixed route cap. Keyed on the mime family the store's magic
    // sniff verifies anyway, so the cap matches the bytes actually being stored.
    const maxBytes = mime.startsWith(IMAGE_MIME_PREFIX) ? Math.min(ASSET_UPLOAD_MAX_BYTES, deps.maxImageBytes()) : ASSET_UPLOAD_MAX_BYTES;
    // owned by uploadRefusal: it answers AssetContentRejectedError and the too-large refusal as 4xx and rethrows every other error to the app's onError. Ends if uploadRefusal stops rethrowing.
    try {
      const stored = await deps.assets.store({
        principal,
        bytes: await fileBytes(file),
        kind: kind.data,
        mime,
        enforceMagic: true,
        maxBytes,
        automationDepth: 0,
      });
      return c.json(stored);
    } catch (err) {
      return uploadRefusal(c, err);
    }
  });

  // The databank doc-upload route: a single source document → databank.upload (CAS store → extract → row →
  // enqueue ingest). Same belts as the asset route (auth → CSRF → body cap). `name` field falls back to the
  // uploaded filename; the store's own `maxBytes`/magic-sniff run inside databank.upload's assets.store call.
  app.post(DATABANK_UPLOAD_ROUTE, authCsrfGuard, bodyCap(DATABANK_UPLOAD_MAX_BYTES), async (c) => {
    const principal = c.get("principal");
    if (principal === null) {
      return c.body(null, HTTP_STATUS.unauthorized);
    }
    const form = await c.req.formData();
    const file = form.get(UPLOAD_FILE_FIELD);
    if (!(file instanceof File)) {
      return c.json({ error: `missing "${UPLOAD_FILE_FIELD}" upload` }, HTTP_STATUS.badRequest);
    }
    // The static bodyCap belt is the route ceiling; the admin override may only TIGHTEN below it, enforced
    // per-request against the effective cap (a File carries its byte size, so no full read is needed to reject).
    if (file.size > deps.maxDatabankBytes()) {
      return c.body(null, HTTP_STATUS.contentTooLarge);
    }
    const mime = docUploadMime(file.type, file.name);
    if (mime === undefined) {
      const refusal: DocumentUploadRefusal = { error: "that document type is not accepted", reason: EXTRACTION_OP_CODES.unsupportedType };
      return c.json(refusal, HTTP_STATUS.unsupportedMediaType);
    }
    const nameField = form.get(NAME_FIELD);
    const name = documentUploadName(nameField, file.name);
    const destinationField = form.get(DOCUMENT_DESTINATION_FORM_FIELD);
    const destination = destinationFormSchema.optional().safeParse(destinationField ?? undefined);
    if (!destination.success) {
      return c.json({ error: "invalid document destination" }, HTTP_STATUS.badRequest);
    }
    // owned by documentUploadRefusal: it answers asset refusals and classified domain errors as 4xx and rethrows unclassified errors to the app's onError. Ends if documentUploadRefusal stops rethrowing.
    try {
      const result = await deps.databank.upload({
        principal,
        funder: ownFunderOf(principal),
        signal: c.req.raw.signal,
        bytes: await fileBytes(file),
        mime,
        name,
        destination: destination.data,
      });
      return c.json(result);
    } catch (err) {
      return documentUploadRefusal(c, err);
    }
  });

  // The explicit restore. ONE card file, the same belts as the batch import (auth → CSRF → body cap).
  // Every refusal (unreadable card, no embedded book, no character imported from these exact bytes) comes back
  // as the verb's own operator-facing sentence with a 400, never a throw: the door renders what the domain said.
  app.post(PORTABILITY_ROUTES.restoreCardLorebook, authCsrfGuard, bodyCap(IMPORT_MAX_TOTAL_BYTES), async (c) => {
    const principal = c.get("principal");
    if (principal === null) {
      return c.body(null, HTTP_STATUS.unauthorized);
    }
    const form = await c.req.formData();
    const file = form.get(UPLOAD_FILE_FIELD);
    if (!(file instanceof File)) {
      return c.json(cardLorebookRestoreResultSchema.parse({ ok: false, error: `missing "${UPLOAD_FILE_FIELD}" card upload` }), HTTP_STATUS.badRequest);
    }
    const outcome = cardLorebookRestoreResultSchema.parse(
      await runCardLorebookRestore({
        principal,
        character: deps.character,
        assets: deps.assets,
        tag: deps.tag,
        exportCurrentCard: deps.exportCurrentCard,
        worldInfo: deps.worldInfo,
        file: { bytes: await fileBytes(file), filename: file.name },
      }),
    );
    return outcome.ok ? c.json(outcome) : c.json(outcome, HTTP_STATUS.badRequest);
  });

  app.post(PORTABILITY_ROUTES.importCards, authCsrfGuard, bodyCap(IMPORT_MAX_TOTAL_BYTES), async (c) => {
    const principal = c.get("principal");
    if (principal === null) {
      return c.body(null, HTTP_STATUS.unauthorized);
    }
    const form = await c.req.formData();
    const files: ImportFile[] = await Promise.all(
      form
        .getAll(UPLOAD_FILE_FIELD)
        .filter((entry): entry is File => entry instanceof File)
        .map(async (file) => ({ bytes: await fileBytes(file), filename: file.name })),
    );
    if (files.length === 0) {
      return c.json({ error: `no "${UPLOAD_FILE_FIELD}" card uploads` }, HTTP_STATUS.badRequest);
    }
    const result: CardImportResult = await runProfileImport({
      principal,
      character: deps.character,
      assets: deps.assets,
      tag: deps.tag,
      exportCurrentCard: deps.exportCurrentCard,
      worldInfo: deps.worldInfo,
      importCardScripts: deps.importCardScripts,
      files,
    });
    // The wire's `error` is the server's own sentence, for this log: the client keys on `reason` and never shows it.
    for (const { filename, reason, error } of result.failed) {
      getLog(deps.logger).warn({ event: CARD_IMPORT_REFUSED_EVENT, filename, reason, error }, "import: a card was refused");
    }
    return c.json(result);
  });
}
