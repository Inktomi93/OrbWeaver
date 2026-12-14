import type { CARD_REFUSAL_CODES } from "@orb/contracts/import";
import type { MemberMap } from "@orb/kit/strings";

/** Each card refusal code by name. */
export const CARD_REFUSAL_CODE = { cardUnreadable: "card_unreadable", cardInvalid: "card_invalid" } as const satisfies MemberMap<
  (typeof CARD_REFUSAL_CODES)[number]
>;
