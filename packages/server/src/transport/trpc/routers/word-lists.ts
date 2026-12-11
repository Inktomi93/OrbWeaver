// transport/trpc/routers/word-lists — the Word lists library surface (D358). Authed and owner-scoped (ownership is the
// gate). Thin: validate, then `ctx.services.wordLists.<verb>`. Shapes come from `@orb/contracts/word-lists`.

import {
  createWordListInputSchema,
  importWordsInputSchema,
  importWordsResultSchema,
  moveWordsInputSchema,
  removeWordsInputSchema,
  updateWordListInputSchema,
  wordListIdInputSchema,
  wordListSummarySchema,
  wordListViewSchema,
} from "@orb/contracts/word-lists";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import { authedProcedure, t } from "../trpc.ts";

export const wordListsRouter = t.router({
  list: authedProcedure.output(z.array(wordListSummarySchema)).query(({ ctx }) => ctx.services.wordLists.list({ principal: ctx.auth })),

  get: authedProcedure
    .output(wordListViewSchema)
    .input(wordListIdInputSchema)
    .query(({ ctx, input }) => ctx.services.wordLists.get({ principal: ctx.auth, id: input.id })),

  create: authedProcedure
    .output(wordListViewSchema)
    .input(strictTwin(createWordListInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.create({ principal: ctx.auth, ...input })),

  update: authedProcedure
    .output(wordListViewSchema)
    .input(strictTwin(updateWordListInputSchema))
    .mutation(({ ctx, input }) => ctx.services.wordLists.update({ principal: ctx.auth, ...input })),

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
});
