import { CARD_EMBED_WINDOW_TOKENS } from "@orb/contracts/inference";

/**
 * An embedder whose input window is under this keeps less than half of a long card's embed text, so the card is
 * indexed from its opening only. Half the card window, so a hosted embedder one token under the card window
 * is not flagged.
 */
export const SMALL_EMBED_WINDOW_TOKENS = CARD_EMBED_WINDOW_TOKENS / 2;
