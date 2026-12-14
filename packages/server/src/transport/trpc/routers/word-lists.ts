// transport/trpc/routers/word-lists — the Word lists library surface (D358). Authed and owner-scoped (ownership is the
// gate). Thin: validate, then `ctx.services.wordLists.<verb>`. Shapes come from `@orb/contracts/word-lists`.

import { portableTextFileSchema } from "@orb/contracts/portability";
import {
  importWordsInputSchema,
  importWordsPreviewSchema,
  importWordsResultSchema,
  wordListSummarySchema,
  wordListUsageSchema,
  wordListViewSchema,
  wordStatusResultSchema,
} from "@orb/contracts/word-lists";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import {
  createWordListInputSchema,
  moveWordsInputSchema,
  removeWordsInputSchema,
  renameWordListInputSchema,
  updateWordListInputSchema,
  wordListIdInputSchema,
  wordStatusInputSchema,
} from "#domain/word-lists";
import { authedProcedure, procedureSignal, t } from "../trpc.ts";

export const wordListsRouter = t.router({
  list: authedProcedure.output(z.array(wordListSummarySchema)).query(({ ctx }) => ctx.services.wordLists.list({ principal: ctx.auth })),
  // The Settings census: how many lists, never the rows.
  count: authedProcedure.output(z.int().nonnegative()).query(({ ctx }) => ctx.services.wordLists.count({ principal: ctx.auth })),

  get: authedProcedure
    .output(wordListViewSchema)
    .input(wordListIdInputSchema)
    .query(({ ctx, input }) => ctx.services.wordLists.get({ principal: ctx.auth, id: input.id })),

  usage: authedProcedure
    .output(wordListUsageSchema)
    .input(wordListIdInputSchema)
    .query(({ ctx, input }) => ctx.services.wordLists.usage({ principal: ctx.auth, id: input.id })),

  exportList: authedProcedure
    .output(portableTextFileSchema)
    .input(wordListIdInputSchema)
    .query(({ ctx, input }) => ctx.services.wordLists.exportList({ principal: ctx.auth, id: input.id })),

  create: authedProcedure
    .output(wordListViewSchema)
    .input(strictTwin(createWordListInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.create({ principal: ctx.auth, ...input })),

  update: authedProcedure
    .output(wordListViewSchema)
    .input(strictTwin(updateWordListInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.update({ principal: ctx.auth, ...input })),

  rename: authedProcedure
    .output(wordListViewSchema)
    .input(strictTwin(renameWordListInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.rename({ principal: ctx.auth, ...input })),

  remove: authedProcedure
    .output(z.void())
    .input(wordListIdInputSchema)
    .mutation(({ ctx, input }) => ctx.services.wordLists.remove({ principal: ctx.auth, id: input.id })),

  removeWords: authedProcedure
    .output(wordListViewSchema)
    .input(strictTwin(removeWordsInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.removeWords({ principal: ctx.auth, ...input })),

  moveWords: authedProcedure
    .output(z.strictObject({ from: wordListViewSchema, to: wordListViewSchema }))
    .input(strictTwin(moveWordsInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.moveWords({ principal: ctx.auth, ...input })),

  importWords: authedProcedure
    .output(importWordsResultSchema)
    .input(strictTwin(importWordsInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.importWords({ principal: ctx.auth, input })),

  previewImport: authedProcedure
    .output(importWordsPreviewSchema)
    .input(strictTwin(importWordsInputSchema))
    // A read: the client sends every query as POST (`methodOverride`), so the file text never rides a query string.
    .query(({ ctx, input }) => ctx.services.wordLists.previewImport({ principal: ctx.auth, input })),

  // What a turn on the caller's Chat connection does with each entry: the status pane reads the open list in pages.
  status: authedProcedure
    .output(wordStatusResultSchema)
    .input(strictTwin(wordStatusInputSchema))
    .query(({ ctx, input, signal }) => ctx.services.connection.wordStatus({ principal: ctx.auth, signal: procedureSignal(signal), entries: input.entries })),
});
