import type { ChatId, RegexScriptId } from "@orb/kit/ids";
import type { ResolveRegexScriptRoomsOp } from "#src/ports/regex.ts";

export interface RegexRoomReach {
  readonly script: (scriptId: RegexScriptId) => Promise<ChatId[]>;
  readonly scripts: ResolveRegexScriptRoomsOp;
}
