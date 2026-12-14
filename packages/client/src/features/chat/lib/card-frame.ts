import { MAX_HTML_CHARS } from "@orb/contracts/chat";

/** The longest markup one mint takes. A framed reply's carried stylesheets sit inside it, so the client bounds them
 *  below it (`REPLY_FRAME_CARRY_BUDGET_CHARS`). */
export const CARD_FRAME_HTML_MAX_CHARS = MAX_HTML_CHARS;
