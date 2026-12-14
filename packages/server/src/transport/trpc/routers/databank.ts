// transport/trpc/routers/databank — the source-document producer + scope-junction surface (Tier-4-Transport).
// authed; owner-scoped. Thin: validate → `ctx.services.databank.<verb>` → the global error-mapping maps
// DocumentNotFoundError → NOT_FOUND. Input shapes (origin/reindex axes) derive from `@orb/contracts/databank`.
//
// `upload` is NOT here: it takes raw bytes, so it rides the `POST /api/databank/upload` multipart route
// (entry/http/upload.ts), the databank producer's binary front door. `scrapeWeb` (DB7) IS here — it takes a url string, not
// bytes; the fetch rides the compose-bound ANY_HOST safeFetch guard, a refused/failed fetch surfaces as a
// leak-free BAD_REQUEST (`ScrapeFailedError`). The chat GATHER op + the search.documents lens are later waves
// (DB5/DB6). The character-scope attach/detach verbs are DB8 (owner-gated on BOTH sides).

import {
  bankHealthViewSchema,
  DATABANK_NAME_MAX,
  documentDetailViewSchema,
  documentIdSchema,
  documentViewSchema,
  getDocumentInputSchema,
  listDocumentsInputSchema,
  listDocumentsResultSchema,
  reindexModeSchema,
  reindexScopeSchema,
  uploadResultSchema,
} from "@orb/contracts/databank";
import { ownFunderOf } from "@orb/contracts/identity";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import { activeChatDocumentViewSchema, documentAttachmentsViewSchema, documentDestinationSchema } from "#domain/databank";
import { databankTextDocumentSchema } from "#primitives/plugin-host";
import { authedProcedure, procedureSignal, t } from "../trpc.ts";

export const databankRouter = t.router({
  createFromText: authedProcedure
    .output(uploadResultSchema)
    .input(databankTextDocumentSchema.extend({ destination: documentDestinationSchema.optional() }))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.databank.createFromText({
        principal: ctx.auth,
        funder: ownFunderOf(ctx.auth),
        signal: procedureSignal(signal),
        name: input.name,
        text: input.text,
        destination: input.destination,
      }),
    ),

  scrapeWeb: authedProcedure
    .output(uploadResultSchema)
    .input(z.strictObject({ url: z.url(), destination: documentDestinationSchema.optional() }))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.databank.scrapeWeb({ principal: ctx.auth, signal: procedureSignal(signal), url: input.url, destination: input.destination }),
    ),

  scrapeYoutube: authedProcedure
    .output(uploadResultSchema)
    .input(z.strictObject({ url: z.url(), lang: z.string().default("en"), destination: documentDestinationSchema.optional() }))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.databank.scrapeYoutube({
        principal: ctx.auth,
        signal: procedureSignal(signal),
        url: input.url,
        lang: input.lang,
        destination: input.destination,
      }),
    ),

  scrapeWiki: authedProcedure
    .output(uploadResultSchema)
    .input(z.strictObject({ url: z.url(), destination: documentDestinationSchema.optional() }))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.databank.scrapeWiki({ principal: ctx.auth, signal: procedureSignal(signal), url: input.url, destination: input.destination }),
    ),

  get: authedProcedure
    .output(documentDetailViewSchema)
    .input(getDocumentInputSchema)
    .query(({ ctx, input, signal }) =>
      ctx.services.databank.get({
        principal: ctx.auth,
        signal: procedureSignal(signal),
        id: input.id,
        ...(input.includeText !== undefined ? { includeText: input.includeText } : {}),
      }),
    ),

  // Keyset-paged, and EVERY lens is an input here (owner ruling — a paged list's filters are the
  // server's, or they are a claim about rows the client never fetched). `cursor` rides as ONE field because
  // tRPC's `infiniteQueryOptions` threads exactly one `cursor` input through as the page param, overwriting
  // it wholesale per next-page fetch (the `character.list` shape); `search`/`phase`/`origin`/`limit` are
  // separate top-level inputs, so changing a lens RESETS the infinite query's pages rather than mixing
  // keysets. `.nullish()` on the cursor because the client seeds the first page with `initialCursor: null`.
  list: authedProcedure
    .output(listDocumentsResultSchema)
    .input(listDocumentsInputSchema)
    .query(({ ctx, input, signal }) =>
      ctx.services.databank.list({
        principal: ctx.auth,
        signal: procedureSignal(signal),
        ...(input.search !== undefined ? { search: input.search } : {}),
        ...(input.phase !== undefined ? { phase: input.phase } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.cursor !== undefined && input.cursor !== null ? { cursor: input.cursor } : {}),
      }),
    ),

  // The home tile's D-7 census (owner-wide counts + passage sums). Its own read, never a field on `list`:
  // resolving it costs a bank-wide chunk read that the paging library must not pay per page (verbs/bank-health.ts).
  bankHealth: authedProcedure
    .output(bankHealthViewSchema)
    .query(({ ctx, signal }) => ctx.services.databank.bankHealth({ principal: ctx.auth, signal: procedureSignal(signal) })),

  rename: authedProcedure
    .output(documentViewSchema)
    .input(z.strictObject({ id: typeIdSchema(ID_PREFIX.document), name: z.string().min(1).max(DATABANK_NAME_MAX) }))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.databank.rename({ principal: ctx.auth, signal: procedureSignal(signal), id: input.id, name: input.name }),
    ),

  remove: authedProcedure
    .output(z.void())
    .input(z.strictObject({ id: typeIdSchema(ID_PREFIX.document) }))
    .mutation(({ ctx, input }) => ctx.services.databank.remove({ principal: ctx.auth, id: input.id })),

  reindex: authedProcedure
    .output(z.void())
    .input(strictTwin(z.strictObject({ scope: reindexScopeSchema, mode: reindexModeSchema.optional() })))
    .mutation(({ ctx, input }) =>
      ctx.services.databank.reindex({ principal: ctx.auth, scope: input.scope, ...(input.mode !== undefined ? { mode: input.mode } : {}) }),
    ),

  attachGlobal: authedProcedure
    .output(z.void())
    .input(z.strictObject({ documentId: typeIdSchema(ID_PREFIX.document) }))
    .mutation(({ ctx, input }) => ctx.services.databank.attachGlobal({ principal: ctx.auth, documentId: input.documentId })),

  detachGlobal: authedProcedure
    .output(z.void())
    .input(z.strictObject({ documentId: typeIdSchema(ID_PREFIX.document) }))
    .mutation(({ ctx, input }) => ctx.services.databank.detachGlobal({ principal: ctx.auth, documentId: input.documentId })),

  // D-1: the library row's `Everywhere` state as ONE read — the `worldInfo.listGlobal`
  // twin. Without it the row toggle's only source is a `listAttachments` per row (legacy's N+1).
  listGlobal: authedProcedure.output(z.array(documentIdSchema)).query(({ ctx }) => ctx.services.databank.listGlobal({ principal: ctx.auth })),

  attachToChat: authedProcedure
    .output(z.void())
    .input(z.strictObject({ documentId: typeIdSchema(ID_PREFIX.document), chatId: typeIdSchema(ID_PREFIX.chat) }))
    .mutation(({ ctx, input }) => ctx.services.databank.attachToChat({ principal: ctx.auth, documentId: input.documentId, chatId: input.chatId })),

  detachFromChat: authedProcedure
    .output(z.void())
    .input(z.strictObject({ documentId: typeIdSchema(ID_PREFIX.document), chatId: typeIdSchema(ID_PREFIX.chat) }))
    .mutation(({ ctx, input }) => ctx.services.databank.detachFromChat({ principal: ctx.auth, documentId: input.documentId, chatId: input.chatId })),

  attachToCharacter: authedProcedure
    .output(z.void())
    .input(z.strictObject({ documentId: typeIdSchema(ID_PREFIX.document), characterId: typeIdSchema(ID_PREFIX.character) }))
    .mutation(({ ctx, input }) =>
      ctx.services.databank.attachToCharacter({ principal: ctx.auth, documentId: input.documentId, characterId: input.characterId }),
    ),

  detachFromCharacter: authedProcedure
    .output(z.void())
    .input(z.strictObject({ documentId: typeIdSchema(ID_PREFIX.document), characterId: typeIdSchema(ID_PREFIX.character) }))
    .mutation(({ ctx, input }) =>
      ctx.services.databank.detachFromCharacter({ principal: ctx.auth, documentId: input.documentId, characterId: input.characterId }),
    ),

  listAttachments: authedProcedure
    .output(documentAttachmentsViewSchema)
    .input(z.strictObject({ id: typeIdSchema(ID_PREFIX.document) }))
    .query(({ ctx, input, signal }) => ctx.services.databank.listAttachments({ principal: ctx.auth, signal: procedureSignal(signal), id: input.id })),

  listActiveForChat: authedProcedure
    .output(z.array(activeChatDocumentViewSchema))
    .input(z.strictObject({ chatId: typeIdSchema(ID_PREFIX.chat) }))
    .query(({ ctx, input, signal }) => ctx.services.databank.listActiveForChat({ principal: ctx.auth, signal: procedureSignal(signal), chatId: input.chatId })),
});
