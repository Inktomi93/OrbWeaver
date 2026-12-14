// transport/trpc/routers/assets — the owned-asset + gallery surface. authed; owner-scoped. Thin: validate with the
// `@orb/contracts/assets` wire schemas → `ctx.services.assets.<verb>`, or `ctx.services.gallery.<verb>` for the
// curation verbs (the route names stay `assets.*` on the wire), passing the resolved `Principal` as the actor. The
// upload/blob-serve paths are NOT here — they are the non-tRPC `entry/http` registrars (multipart + byte serve);
// this router is the JSON verb surface (list/curate).

import {
  adoptAsBackgroundParamsSchema,
  galleryAddParamsSchema,
  galleryItemIdSchema,
  galleryListParamsSchema,
  listOwnedParamsSchema,
} from "@orb/contracts/assets";
import { z } from "zod";
import { assetBlobRefSchema, assetListItemSchema, galleryItemViewSchema, resolveBlobRefsParamsSchema, resolveChatBlobRefsParamsSchema } from "#domain/assets";
import { authedProcedure, t } from "../trpc.ts";

export const assetsRouter = t.router({
  listOwned: authedProcedure
    .output(z.array(assetListItemSchema))
    .input(listOwnedParamsSchema)
    .query(({ ctx, input }) => ctx.services.assets.listOwned({ principal: ctx.auth, ...input })),

  adoptAsBackground: authedProcedure
    .output(assetBlobRefSchema)
    .input(adoptAsBackgroundParamsSchema)
    .mutation(({ ctx, input }) => ctx.services.assets.adoptAsBackground({ principal: ctx.auth, ...input })),

  addToGallery: authedProcedure
    .output(galleryItemViewSchema)
    .input(galleryAddParamsSchema)
    .mutation(({ ctx, input }) => ctx.services.gallery.addToGallery({ principal: ctx.auth, ...input })),

  removeFromGallery: authedProcedure
    .output(z.void())
    .input(z.strictObject({ galleryItemId: galleryItemIdSchema }))
    .mutation(({ ctx, input }) =>
      ctx.services.gallery.removeFromGallery({
        principal: ctx.auth,
        galleryItemId: input.galleryItemId,
      }),
    ),

  listGallery: authedProcedure
    .output(z.array(galleryItemViewSchema))
    .input(galleryListParamsSchema)
    .query(({ ctx, input }) => ctx.services.gallery.listGallery({ principal: ctx.auth, ...input })),

  // Resolve inline-message `asset:<id>` refs → `(assetId, hash)` for render. Owner scoped to the
  // SESSION principal (never a user-supplied owner); the client builds `blobUrl(hash)` from each pair.
  resolveBlobRefs: authedProcedure
    .output(z.array(assetBlobRefSchema).readonly())
    .input(resolveBlobRefsParamsSchema)
    .query(({ ctx, input }) => ctx.services.assets.resolveOwnedAssetRefs(ctx.auth.userId, input.assetIds)),

  // Co-participant render — the CHAT-SCOPED sibling: resolve `asset:<id>` refs a viewer sees in `chatId`,
  // including a PRESENT co-participant's attachments (not just the caller's own). The caller (session
  // principal) is passed as `callerId`; the gate is STRUCTURAL (`message_assets` reference in `chatId` +
  // owner present + caller present), so a non-participant caller or an asset not attached in this chat
  // resolves to nothing (leak-free — the same gate as the model render path).
  resolveChatBlobRefs: authedProcedure
    .output(z.array(assetBlobRefSchema).readonly())
    .input(resolveChatBlobRefsParamsSchema)
    .query(({ ctx, input }) => ctx.services.assets.resolveChatAssetRefs(ctx.auth.userId, input.chatId, input.assetIds)),
});
