// The scripted vLLM `/tokenize` answer: a toy tokenizer a case can predict by hand. Only the server edge is scripted;
// whoever asks, the resolver and the request shaping are the shipped ones.

// A space-led word is one token; a bare leading word longer than four characters is two, as Qwen splits "waving"
// into "w" + "aving" while " waving" is one token.
const BARE_WORD_SPLIT_LENGTH = 4;

export function toyPieces(text: string): readonly string[] {
  return text
    .split(/(?= )/u)
    .flatMap((piece, index) =>
      index === 0 && !piece.startsWith(" ") && piece.length > BARE_WORD_SPLIT_LENGTH ? [piece.slice(0, 1), piece.slice(1)] : [piece],
    );
}

function toyId(piece: string): number {
  return Array.from(piece).reduce((sum, char) => sum + (char.codePointAt(0) ?? 0), 0);
}

/** The ids the toy tokenizer gives a text: one per piece, the sum of the piece's code points. */
export function toyIds(text: string): number[] {
  return toyPieces(text).map(toyId);
}

/** What vLLM's `/tokenize` answers for `prompt`: the toy pieces and their ids, or `ids` where a case needs a split the
 *  toy tokenizer cannot make. */
export function vllmTokenizeResponse(prompt: string, ids?: readonly number[]): Response {
  return Response.json({ tokens: ids ?? toyIds(prompt), ["token_strs"]: toyPieces(prompt) });
}
