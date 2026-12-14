import type { NextTurnVoice } from "@orb/contracts/chat";

/** A read outside a turn: the next turn's names as the room's preview assembles them. */
export const NEXT_TURN_PREVIEW: NextTurnVoice = { kind: "preview" };
