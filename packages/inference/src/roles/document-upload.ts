// roles/document-upload — a server that reads a document only by the id of a parsed upload (`features.documentUpload`)
// gets each PDF of the turn as a file reference: the bytes go up once per key, and the id is kept, so a later turn, a
// history resend and a restarted server read the stored id instead of paying the per-page parse again. The parse is
// billed at upload, so the upload's charge lands on the owner's spend beside the stored id. The reply carries no page
// count, so the charge is the page count of the bytes at the row's price, marked estimated.
//
// The upload waits for the server's parse, which has its own limits (`docs/law/deepseek-api-surface.md`, Document
// parsing), so it runs under its own deadline joined to the turn's signal. A row with no stored key has nothing to keep
// an id under; its documents are withheld and reported rather than uploaded and billed on every turn.

import { createHash } from "node:crypto";
import type { LanguageModelV4FilePart } from "@ai-sdk/provider";
import type { DocumentUpload } from "@orb/contracts/inference";
import { pdfPageCount } from "@orb/kit/pdf-pages";
import type { ScheduleOp } from "@orb/kit/time";
import { z } from "zod";
import type { ChatHistoryMessage, ChatRequest, DocumentUploadStore, UserContentPart } from "#contract";
import { ProviderError } from "#contract";
import { PDF_MEDIA_TYPE } from "#src/contract/chat.ts";
import { authHeaders, fetchJson, keyCheckUrl } from "../backends/http/fetch-json.ts";
import { resolvedScrubSet } from "../backends/http/sanitize.ts";
import { fileReferenceKeyOf } from "./attachment-fit.ts";

/** The upload's own bound: the server allows the transfer 120 s and the parse another 120 s, and answers only after both. */
const UPLOAD_DEADLINE_S = 240;
const MS_PER_S = 1000;
const UPLOAD_LABEL = "document upload";
const PURPOSE_FIELD = "purpose";
const FILE_FIELD = "file";
const DEFAULT_FILENAME = "document.pdf";

const fileObjectSchema = z.looseObject({ id: z.string().min(1) });

export interface DocumentUploadDeps {
  readonly store: DocumentUploadStore;
  readonly fetch: typeof fetch;
  readonly scheduleTimeout: ScheduleOp;
}

interface InlineDocument {
  readonly part: LanguageModelV4FilePart;
  readonly bytes: Uint8Array<ArrayBuffer>;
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

interface UploadArgs extends InlineDocument {
  readonly req: ChatRequest;
  readonly upload: DocumentUpload;
}

function deadlineRefusal(cause: unknown): ProviderError {
  return new ProviderError({ kind: "server", retryable: true, message: `${UPLOAD_LABEL}: no answer within ${UPLOAD_DEADLINE_S} s`, cause });
}

async function uploadOnce({ req, upload, part, bytes }: UploadArgs, deps: DocumentUploadDeps): Promise<string> {
  const { connection } = req;
  if (connection.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${UPLOAD_LABEL}: the connection carries no base URL` });
  }
  // The server reads the purpose only when it comes before the file.
  const form = new FormData();
  form.append(PURPOSE_FIELD, upload.purpose);
  form.append(FILE_FIELD, new Blob([bytes], { type: part.mediaType }), part.filename ?? DEFAULT_FILENAME);
  const deadline = new AbortController();
  const cancelDeadline = deps.scheduleTimeout(() => deadline.abort(), UPLOAD_DEADLINE_S * MS_PER_S);
  try {
    const result = await fetchJson({
      fetch: deps.fetch,
      url: keyCheckUrl(connection.baseUrl, upload.path),
      method: "POST",
      headers: authHeaders(connection.credential.secret, connection.transport?.headers),
      form,
      secrets: resolvedScrubSet(connection),
      label: UPLOAD_LABEL,
      signal: AbortSignal.any([req.signal, deadline.signal]),
      wire: connection.wire,
    });
    const parsed = fileObjectSchema.safeParse(result.json);
    if (!parsed.success) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: `${UPLOAD_LABEL}: the answer names no file id` });
    }
    return parsed.data.id;
  } catch (err) {
    throw deadline.signal.aborted && !req.signal.aborted ? deadlineRefusal(err) : err;
  } finally {
    cancelDeadline();
  }
}

/** The request with every PDF of its user rows referenced by the id of a parsed upload, where the connection's server
 *  reads documents that way; unchanged elsewhere. Run after the credential resolves: the upload carries the key. */
export async function withUploadedDocuments(req: ChatRequest, deps: DocumentUploadDeps): Promise<ChatRequest> {
  const upload = req.connection.features.documentUpload;
  if (req.api === "agent-sdk" || upload === undefined) {
    return req;
  }
  const referenceKey = fileReferenceKeyOf(req.connection, req.api);
  const carries = req.history.some((row) => row.role === "user" && row.content.some((part) => inlineDocumentOf(part) !== null));
  if (referenceKey === null || !carries) {
    return req;
  }
  const { credentialId } = req.connection.credential;
  // One upload per distinct document in the turn, however many rows carry it.
  const ids = new Map<string, Promise<string>>();
  const fileIdOf = ({ part, bytes }: InlineDocument, owner: NonNullable<typeof credentialId>): Promise<string> => {
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    const known = ids.get(contentHash);
    if (known !== undefined) {
      return known;
    }
    const key = { credentialId: owner, contentHash, purpose: upload.purpose };
    const pending = (async (): Promise<string> => {
      const stored = await deps.store.find(key);
      if (stored !== null) {
        return stored;
      }
      const fileId = await uploadOnce({ req, upload, part, bytes }, deps);
      await deps.store.record({ ...key, ownerId: req.connection.ownerId, fileId, costUsd: pdfPageCount(bytes) * upload.usdPerPage, estimated: true });
      return fileId;
    })();
    ids.set(contentHash, pending);
    return pending;
  };
  const referenced = async (part: UserContentPart): Promise<UserContentPart[]> => {
    const document = inlineDocumentOf(part);
    if (document === null) {
      return [part];
    }
    if (credentialId === null) {
      return [];
    }
    const fileId = await fileIdOf(document, credentialId);
    return [{ ...document.part, data: { type: "reference", reference: { [referenceKey]: fileId } } }];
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
    return { ...req, history };
  }
  // The history carries a PDF, so a row with no key withheld at least one.
  const reported = new Set([...(req.withheldAttachments ?? []), "file" as const]);
  return { ...req, history, withheldAttachments: [...reported] };
}
