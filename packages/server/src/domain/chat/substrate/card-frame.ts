import {
  CARD_FRAME_CARRIED_AUTHORS_MAX,
  CARD_FRAME_ROUTE,
  MAX_CSS_CHARS,
  MAX_FONT_FAMILY_CHARS,
  MAX_HTML_CHARS,
  MAX_ROOT_ATTRIBUTE_NAME_CHARS,
  MAX_ROOT_ATTRIBUTE_VALUE_CHARS,
  MAX_ROOT_ATTRIBUTES,
  MAX_THEME_TOKENS,
  MAX_TOKEN_NAME_CHARS,
  MAX_TOKEN_VALUE_CHARS,
} from "@orb/contracts/chat";
import type { CardFrameStyleTokenName } from "@orb/kit/card-frame";
import { CARD_FRAME_STYLE_TOKEN } from "@orb/kit/card-frame";
import { ID_PREFIX } from "@orb/kit/ids";

/** Build the frame URL for a minted handle. One home so the client never re-spells the path. */
export function cardFrameUrl(id: string): string {
  return `${CARD_FRAME_ROUTE}/${id}`;
}

const STYLE_TOKEN_NAMES: readonly CardFrameStyleTokenName[] = Object.values(CARD_FRAME_STYLE_TOKEN);

// `JSON.stringify` needs at most six UTF-8 bytes per UTF-16 code unit (a lone surrogate/control escape).
// This is the largest wire body the strict schema can accept: all bounded strings at their maxima, every
// theme-token and style-token slot populated, the longest accepted TypeID selectors, and the exact JSON
// punctuation.
const JSON_MAX_BYTES_PER_CODE_UNIT = 6;
const TYPE_ID_SUFFIX_CHARS = 26;
const JSON_OBJECT_ENTRY_PUNCTUATION_BYTES = 5;
const MAX_CHAT_ID_CHARS = ID_PREFIX.chat.length + 1 + TYPE_ID_SUFFIX_CHARS;
const MAX_CHARACTER_ID_CHARS = ID_PREFIX.character.length + 1 + TYPE_ID_SUFFIX_CHARS;
const MAX_STRING_CODE_UNITS =
  MAX_CHAT_ID_CHARS +
  MAX_CHARACTER_ID_CHARS +
  MAX_HTML_CHARS +
  MAX_CSS_CHARS +
  MAX_FONT_FAMILY_CHARS +
  MAX_THEME_TOKENS * (MAX_TOKEN_NAME_CHARS + MAX_TOKEN_VALUE_CHARS) +
  STYLE_TOKEN_NAMES.reduce((sum, name) => sum + name.length + MAX_FONT_FAMILY_CHARS, 0) +
  MAX_ROOT_ATTRIBUTES * (MAX_ROOT_ATTRIBUTE_NAME_CHARS + MAX_ROOT_ATTRIBUTE_VALUE_CHARS) +
  CARD_FRAME_CARRIED_AUTHORS_MAX * MAX_CHARACTER_ID_CHARS;
const JSON_ENVELOPE_BYTES =
  '{"chatId":"","characterId":"","html":"","css":"","themeTokens":{},"styleTokens":{},"fontFamily":"","rootAttributes":{},"forming":true,"carriedFrom":[]}'
    .length;
// Two quotes around each array item, and a comma between items.
const ARRAY_ITEM_PUNCTUATION_BYTES = 3;
const entryPunctuationBytes = (entries: number): number => entries * JSON_OBJECT_ENTRY_PUNCTUATION_BYTES + (entries - 1);
/** Byte cap for the raw mint POST. Derived from the accepted schema so transport cannot reject a valid mint. */
export const CARD_FRAME_MINT_BODY_MAX_BYTES =
  MAX_STRING_CODE_UNITS * JSON_MAX_BYTES_PER_CODE_UNIT +
  JSON_ENVELOPE_BYTES +
  entryPunctuationBytes(MAX_THEME_TOKENS) +
  entryPunctuationBytes(STYLE_TOKEN_NAMES.length) +
  entryPunctuationBytes(MAX_ROOT_ATTRIBUTES) +
  CARD_FRAME_CARRIED_AUTHORS_MAX * ARRAY_ITEM_PUNCTUATION_BYTES;
