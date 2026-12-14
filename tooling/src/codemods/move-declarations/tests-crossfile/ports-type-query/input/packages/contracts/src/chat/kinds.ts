export const CHAT_KINDS = ["solo", "group"] as const;

export type ChatKind = (typeof CHAT_KINDS)[number];
