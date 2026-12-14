// domain/chat/codec — the chat codec door (D376): the orb chat bundle, the SillyTavern chat interchange and its Data
// Bank attachment grammar. Pure; another domain imports this file and nothing deeper.

export type {
  PortableChat,
  PortableChatInjection,
  PortableChatMessage,
  PortableChatVariant,
  PortableMemoryStrike,
  PortableRpgGame,
  PortableSeatCard,
} from "./bundle.ts";
export { buildChatBundleFile, CHAT_BUNDLE_EXT, parseChatBundleFile } from "./bundle.ts";
export { rpgCheckpointTriggerSchema, rpgGameModeSchema, rpgGameStatusSchema } from "./bundle-enums.ts";
export type { StAttachedFile, StAttachment } from "./st-attachments.ts";
export { readStAttachments, stAttachmentEntry, stAttachmentFile } from "./st-attachments.ts";
export type { ParsedChat, ParsedChatMessage, ParsedNotePlacement, ParsedScriptInject, ParsedVariant } from "./st-chat.ts";
export {
  buildChatJsonl,
  buildChatTxt,
  CHAT_SLICE_BUDGET,
  chatContentHash,
  classifyChat,
  parseChatJsonl,
  ST_WALL_CLOCK_ZONE,
} from "./st-chat.ts";
