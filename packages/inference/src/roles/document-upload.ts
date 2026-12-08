// roles/document-upload — a server that reads a document only by the id of a parsed upload (`features.documentUpload`)
// gets each PDF of the turn as a file reference: the bytes go up once per key, and the id is kept, so a later turn, a
// history resend and a restarted server read the stored id instead of paying the per-page parse again. The parse is
// billed at upload, so the upload's charge lands on the owner's spend beside the stored id. The reply carries no page
// count, so the charge is the page count of the bytes at the row's price, marked estimated.
//
// The server finishes and bills a parse even after its client leaves (`docs/law/deepseek-api-surface.md`, Document
// parsing). So a sent upload is never cancelled with its turn: it runs to its own deadline, then records its id and
// charge, and a stopped turn hands it to the runtime's supervisor. A turn that sends a document another turn is still
// uploading on the same key joins that upload instead of paying for a second; a turn on a key replaced meanwhile does
// not, and uploads on its own. A key replaced while its upload runs may sign in to another account, which cannot read
// the file: the upload's charge lands, its id is not kept.
//
// A stored id the server no longer knows (a file deleted at the vendor) fails the turn's request. The executor then asks
// the server for each stored id the request reused, forgets the ones it answers unknown for, and sends the turn once more
// with fresh uploads. A row with no stored key has nothing to keep an id under; its documents are withheld and reported
// rather than uploaded and billed on every turn, and the turn says so under its own warning code.

import { createHash } from "node:crypto";
import type { LanguageModelV4FilePart } from "@ai-sdk/provider";
import type { CredentialExecutionWitness } from "@orb/contracts/credentials";
import type { DocumentUpload } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { pdfPageCount } from "@orb/kit/pdf-pages";
import type { ScheduleOp } from "@orb/kit/time";
import { z } from "zod";
import { authHeaders, fetchJson, resolvedScrubSet } from "#backends/http";
import type { ChatHistoryMessage, ChatRequest, DocumentUploadKey, DocumentUploadStore, UserContentPart } from "#contract";
import { carriesHistory, ProviderError } from "#contract";
import { PDF_MEDIA_TYPE } from "#src/contract/chat.ts";
import type { InferenceDeps } from "#src/contract/runtime.ts";
import { fileReferenceKeyOf } from "./attachment-fit.ts";

/** The upload's own bound: the server allows the transfer 120 s and the parse another 120 s, and answers only after both. */
const UPLOAD_DEADLINE_S = 240;
const MS_PER_S = 1000;
export const UPLOAD_DEADLINE_MS = UPLOAD_DEADLINE_S * MS_PER_S;
const UPLOAD_LABEL = "document upload";
const LOOKUP_LABEL = "document lookup";
const PURPOSE_FIELD = "purpose";
const FILE_FIELD = "file";
const DEFAULT_FILENAME = "document.pdf";
const DETACHED_SPAN = "inference.document-upload";

const fileObjectSchema = z.looseObject({ id: z.string().min(1) });

export interface DocumentUploadDeps {
  readonly store: DocumentUploadStore;
  readonly fetch: typeof fetch;
  readonly scheduleTimeout: ScheduleOp;
  readonly superviseDetached: InferenceDeps["superviseDetached"];
}

/** A stored id a request sent, so the executor can ask the server about it when the request fails. */
type ReusedUpload = DocumentUploadKey & { readonly fileId: string; readonly path: DocumentUpload["path"] };

export interface AttachedDocuments {
  readonly request: ChatRequest;
  readonly reused: readonly ReusedUpload[];
}

export interface DocumentUploads {
  /** The request with every PDF of its user rows referenced by the id of a parsed upload, where the connection's server
   *  reads documents that way; unchanged elsewhere. Run after the credential resolves: the upload carries the key. */
  readonly attach: (req: ChatRequest) => Promise<AttachedDocuments>;
  /** Forget each reused id the server answers unknown for; `true` when one was forgotten, so a resend uploads it again. */
  readonly forgetUnknown: (req: ChatRequest, reused: readonly ReusedUpload[]) => Promise<boolean>;
}

interface InlineDocument {
  readonly part: LanguageModelV4FilePart;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

interface UploadOutcome {
  readonly fileId: string;
  readonly reused: boolean;
}

// A PDF the row carries inline, with its bytes; `null` for any other part, which rides as it is.
function inlineDocumentOf(part: UserContentPart): InlineDocument | null {
  if (part.type !== "file" || part.data.type !== "data" || part.mediaType.split(";", 1)[0]?.trim().toLowerCase() !== PDF_MEDIA_TYPE) {
    return null;
  }
  const { data } = part.data;
  // A copy, so the upload body holds plain bytes whatever buffer the part was built over.
  return { part, bytes: typeof data === "string" ? Buffer.from(data, "base64") : new Uint8Array(data) };
}

function requireBaseUrl(req: ChatRequest, label: string): string {
  if (req.connection.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the connection carries no base URL` });
  }
  return req.connection.baseUrl;
}

function deadlineRefusal(cause: unknown): ProviderError {
  return new ProviderError({ kind: "server", retryable: true, message: `${UPLOAD_LABEL}: no answer within ${UPLOAD_DEADLINE_S} s`, cause });
}

function stoppedRefusal(): ProviderError {
  return new ProviderError({ kind: "aborted", retryable: false, message: `${UPLOAD_LABEL}: request aborted` });
}

// One document of one turn on one key, with the evidence of the material the key sent and the secret that material
// signs in with.
interface UploadJob {
  readonly req: ChatRequest;
  readonly upload: DocumentUpload;
  readonly document: InlineDocument;
  readonly key: DocumentUploadKey;
  readonly executionWitness: CredentialExecutionWitness;
  readonly secret: string;
}

interface UploadArgs extends InlineDocument {
  readonly req: ChatRequest;
  readonly upload: DocumentUpload;
}

// Bound by the upload's own deadline alone: the turn's signal never reaches it.
async function uploadOnce({ req, upload, part, bytes }: UploadArgs, deps: DocumentUploadDeps): Promise<string> {
  const { connection } = req;
  const baseUrl = requireBaseUrl(req, UPLOAD_LABEL);
  // The server reads the purpose only when it comes before the file.
  const form = new FormData();
  form.append(PURPOSE_FIELD, upload.purpose);
  form.append(FILE_FIELD, new Blob([bytes], { type: part.mediaType }), part.filename ?? DEFAULT_FILENAME);
  const deadline = new AbortController();
  const cancelDeadline = deps.scheduleTimeout(() => deadline.abort(), UPLOAD_DEADLINE_MS);
  try {
    const result = await fetchJson({
      fetch: deps.fetch,
      url: new URL(upload.path, baseUrl).toString(),
      method: "POST",
      headers: authHeaders(connection.credential.secret, connection.transport?.headers),
      form,
      secrets: resolvedScrubSet(connection),
      label: UPLOAD_LABEL,
      signal: deadline.signal,
      wire: connection.wire,
    });
    const parsed = fileObjectSchema.safeParse(result.json);
    if (!parsed.success) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: `${UPLOAD_LABEL}: the answer names no file id` });
    }
    return parsed.data.id;
  } catch (err) {
    throw deadline.signal.aborted ? deadlineRefusal(err) : err;
  } finally {
    cancelDeadline();
  }
}

// Wait for `work` while the turn runs; a stopped turn rejects at once and leaves the work to the supervisor.
async function untilStopped<T>(work: Promise<T>, signal: AbortSignal, supervise: (operation: () => unknown) => void): Promise<T> {
  const stop = Promise.withResolvers<never>();
  const onStop = (): void => {
    supervise(() => work);
    stop.reject(stoppedRefusal());
  };
  signal.addEventListener("abort", onStop, { once: true });
  try {
    return await Promise.race([work, stop.promise]);
  } finally {
    signal.removeEventListener("abort", onStop);
  }
}

// The two ids a URL parser reads as a directory step instead of a name: encoding leaves a dot alone, so `..` would ask
// the server's root and `.` its file list.
const DOT_SEGMENT_IDS: ReadonlySet<string> = new Set([".", ".."]);

// Whether the server knows the stored id: it answers the file's own path, and a 404 is the one answer that says it does
// not. Every other failure is the lookup's own and fails the turn as the request's did. The id is the server's own
// spelling, so it is asked about whatever its shape, as one encoded path segment. A dot-segment id has no path of its
// own to ask, so it is never asked: it counts as unknown, and the resend uploads the document again.
async function serverKnows(req: ChatRequest, stored: ReusedUpload, deps: DocumentUploadDeps): Promise<boolean> {
  if (DOT_SEGMENT_IDS.has(stored.fileId)) {
    return false;
  }
  const { connection } = req;
  try {
    await fetchJson({
      fetch: deps.fetch,
      url: new URL(`${stored.path}/${encodeURIComponent(stored.fileId)}`, requireBaseUrl(req, LOOKUP_LABEL)).toString(),
      headers: authHeaders(connection.credential.secret, connection.transport?.headers),
      secrets: resolvedScrubSet(connection),
      label: LOOKUP_LABEL,
      signal: req.signal,
      wire: connection.wire,
    });
    return true;
  } catch (err) {
    if (err instanceof ProviderError && err.apiErrorStatus === HTTP_STATUS.notFound) {
      return false;
    }
    throw err;
  }
}

/** The document uploads of one runtime: the uploads in flight, joined by any turn that sends the same document on the
 *  same key while they run. */
export function createDocumentUploads(deps: DocumentUploadDeps): DocumentUploads {
  const inFlight = new Map<string, Promise<UploadOutcome>>();
  const supervise = (operation: () => unknown): void => deps.superviseDetached(DETACHED_SPAN, {}, operation);

  const outcomeOf = ({ req, upload, document, key, executionWitness, secret }: UploadJob): Promise<UploadOutcome> => {
    // The secret is in the slot because a key replace keeps its credential id: a turn on the new key must not share an
    // upload the old key sent, whose file id the new account cannot read. A digest keeps the secret out of the map.
    const material = createHash("sha256").update(secret).digest("hex");
    const slot = `${key.credentialId}\u0000${material}\u0000${key.contentHash}\u0000${key.purpose}`;
    const running = inFlight.get(slot);
    if (running !== undefined) {
      return running;
    }
    const work = (async (): Promise<UploadOutcome> => {
      const stored = await deps.store.find(key);
      if (stored !== null) {
        return { fileId: stored, reused: true };
      }
      const fileId = await uploadOnce({ req, upload, ...document }, deps);
      await deps.store.record({
        ...key,
        ownerId: req.connection.ownerId,
        executionWitness,
        fileId,
        costUsd: pdfPageCount(document.bytes) * upload.usdPerPage,
        estimated: true,
      });
      return { fileId, reused: false };
    })().finally(() => inFlight.delete(slot));
    inFlight.set(slot, work);
    return work;
  };

  return {
    attach: async (req): Promise<AttachedDocuments> => {
      const upload = req.connection.features.documentUpload;
      if (!carriesHistory(req) || upload === undefined) {
        return { request: req, reused: [] };
      }
      const referenceKey = fileReferenceKeyOf(req.connection, req.connection.api);
      const carries = req.history.some((row) => row.role === "user" && row.content.some((part) => inlineDocumentOf(part) !== null));
      if (referenceKey === null || !carries) {
        return { request: req, reused: [] };
      }
      if (req.signal.aborted) {
        throw stoppedRefusal();
      }
      const { credentialId, executionWitness, secret } = req.connection.credential;
      const reused: ReusedUpload[] = [];
      const referenced = async (part: UserContentPart): Promise<UserContentPart[]> => {
        const document = inlineDocumentOf(part);
        if (document === null) {
          return [part];
        }
        if (credentialId === null) {
          return [];
        }
        const key = { credentialId, contentHash: createHash("sha256").update(document.bytes).digest("hex"), purpose: upload.purpose };
        const outcome = await untilStopped(outcomeOf({ req, upload, document, key, executionWitness, secret }), req.signal, supervise);
        if (outcome.reused) {
          reused.push({ ...key, fileId: outcome.fileId, path: upload.path });
        }
        return [{ ...document.part, data: { type: "reference", reference: { [referenceKey]: outcome.fileId } } }];
      };
      const history = await Promise.all(
        req.history.map(async (row): Promise<ChatHistoryMessage> => {
          if (row.role !== "user") {
            return row;
          }
          return { ...row, content: (await Promise.all(row.content.map(referenced))).flat() };
        }),
      );
      if (credentialId !== null) {
        return { request: { ...req, history }, reused };
      }
      // The history carries a PDF, so a row with no key withheld at least one.
      return { request: { ...req, history, documentsNeedKey: true }, reused };
    },
    forgetUnknown: async (req, reused): Promise<boolean> => {
      let forgot = false;
      for (const stored of reused) {
        if (!(await serverKnows(req, stored, deps))) {
          await deps.store.forget(stored);
          forgot = true;
        }
      }
      return forgot;
    },
  };
}
