import { visibleRoomRefSchema } from "@orb/contracts/chat";
import type { ActiveChatDocumentView, DocumentAttachmentsView, DocumentCharacterRef, DocumentDestination } from "@orb/contracts/databank";
import { DOCUMENT_SCOPE_SOURCES, documentViewSchema } from "@orb/contracts/databank";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** An explicit ingestion consent. Omitted by legacy/internal producers means private, never global. */
export const documentDestinationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("global") }),
  z.strictObject({ kind: z.literal("character"), characterId: typeIdSchema(ID_PREFIX.character) }),
  z.strictObject({ kind: z.literal("chat"), chatId: typeIdSchema(ID_PREFIX.chat) }),
]) satisfies z.ZodType<DocumentDestination>;

const documentCharacterRefSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
}) satisfies z.ZodType<DocumentCharacterRef>;

export const documentAttachmentsViewSchema = z.strictObject({
  global: z.boolean(),
  chats: z.array(visibleRoomRefSchema).readonly(),
  characters: z.array(documentCharacterRefSchema).readonly(),
}) satisfies z.ZodType<DocumentAttachmentsView>;

export const activeChatDocumentViewSchema = documentViewSchema.extend({
  hidden: z.boolean(),
  sources: z.array(z.enum(DOCUMENT_SCOPE_SOURCES)).readonly(),
}) satisfies z.ZodType<ActiveChatDocumentView>;
