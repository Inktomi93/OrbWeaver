import type { ChatId } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { ids } from "./ids.ts";

// The checker counts the member call first: the bare call below is the scope's second call.
export const viaMember = ids.castId<ChatId>(chat.id);
export const bare = castId<ChatId>(row.id);
