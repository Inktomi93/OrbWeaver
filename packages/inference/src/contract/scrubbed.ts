// The text and the causes a reader may see of what a server said. A provider failure's message, its free-text fields and
// its cause, a warning's text, a diagnostic's display fields and every log field's text take only these brands or an
// own part, so provider text that skips the scrubber fails `tsc`.
//
// SECURITY: the brand is minted in the contract tier alone, so every tier that words a failure reaches a mint, and split
// by what a mint takes. The scrubber `sanitize.ts` beside this file (`scrubbedText`, `scrubbedError`, the task seam's
// re-mint) is the only one that takes a raw string or a thrown value. `ownText` below takes a sentence the compiler proves
// is the app's own: each part it holds is text the scrubber already minted, a number, a literal or closed union, or a
// brand parsed at its own seam, never a widened `string`. A cast to either brand anywhere else is refused by
// `orb/no-unsafe-cast`.

import type { CredentialHealth } from "@orb/contracts/credentials";
import type { ModelListing, ResolvedWarning } from "@orb/contracts/inference";
import type { EndpointInspection, VerifyAuthResult } from "@orb/contracts/providers";
import type { Branded, SessionToken } from "@orb/kit/ids";
import type { IsLiteral } from "@orb/kit/strings";

declare const scrubbedTextBrand: unique symbol;

/** Text a reader may see: provider text the scrubber cleaned of the connection's secrets and of credential shapes, or a
 *  sentence of the app's own words. Its only mints are {@link ownText} here and the scrubber in `sanitize.ts`. */
export type ScrubbedText = string & { readonly [scrubbedTextBrand]: true };

declare const scrubbedErrorBrand: unique symbol;

/** A thrown value the scrubber rebuilt: its class, its system code and its scrubbed messages down the cause chain, and
 *  nothing a log serializer could print besides. */
export type ScrubbedError = Error & { readonly [scrubbedErrorBrand]: true };

/**
 * A part an own sentence, a log line's message or a log field may hold: text the scrubber minted, a number or a flag, a
 * brand parsed at its own seam, or a string type every value of which the code names. A widened `string` may be anything
 * a server said, so it is `never`.
 *
 * @remarks SECURITY: `any` (an abort reason, a worker's message data) distributes over every arm below and would pass as
 * its own part, and no lint rule reads a tagged template's holes. `unknown extends Part` holds only for the top types,
 * `any` and `unknown`, and refuses both before the arms run.
 *
 * A {@link SessionToken} is a credential, never a part: a log's redaction censors one top-level key name, not the value.
 * Every other parsed brand is a part, `ModelId`, `ToolCallId`, `ProviderGenerationId` and `ResponsesItemId` included,
 * although a reply can carry each: the brand proves the seam parsed the value, not that the app chose it. The type cannot
 * tell the two apart, so a site that logs an id it parsed from a reply quotes it through the scrubber instead.
 */
export type OwnPart<Part> = unknown extends Part
  ? never
  : Part extends ScrubbedText | number | bigint | boolean
    ? Part
    : Part extends SessionToken
      ? never
      : Part extends Branded<string>
        ? Part
        : Part extends string
          ? IsLiteral<Part> extends true
            ? Part
            : never
          : never;

/**
 * A sentence of the app's own words as {@link ScrubbedText}: `tsc` refuses a part that is a widened `string`, `undefined`
 * or an object, so provider text reaches the sentence only through the scrubber.
 *
 * @example
 * ```ts
 * ownText`${label}: the reply body ran past ${limit} characters`;
 * ```
 */
export function ownText<const Parts extends readonly unknown[]>(
  words: TemplateStringsArray,
  ...parts: Parts & { readonly [K in keyof Parts]: OwnPart<Parts[K]> }
): ScrubbedText {
  const sentence = words.reduce((text, word, index) => `${text}${String(parts[index - 1])}${word}`);
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the brand's own-words mint; the parts' type admits no provider text (UNSAFE_CAST_HOMES)
  return sentence as ScrubbedText;
}

/** Scrubbed texts joined by a separator the code names: every piece is already minted, so the list reads as one. */
export function joinedText<const Separator extends string>(pieces: readonly ScrubbedText[], separator: Separator & OwnPart<Separator>): ScrubbedText {
  const joined = pieces.join(separator);
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: minted pieces and a literal separator admit no provider text (UNSAFE_CAST_HOMES)
  return joined as ScrubbedText;
}

/** Every plain-string field of `T`, at any depth, as {@link ScrubbedText}. A closed field (a literal union, a brand, a
 *  number) admits no provider text and stays as it is. */
export type Scrubbed<T> = T extends string
  ? string extends T
    ? ScrubbedText
    : T
  : T extends readonly (infer Item)[]
    ? readonly Scrubbed<Item>[]
    : T extends object
      ? { readonly [K in keyof T]: Scrubbed<T[K]> }
      : T;

/** A warning as the inference package raises it: its message and every free-text detail scrubbed. It is a
 *  `ResolvedWarning`, so it crosses the package boundary unchanged. */
export type ScrubbedWarning = ResolvedWarning extends infer Warning ? (Warning extends unknown ? Scrubbed<Warning> : never) : never;

/** The endpoint inspector's result with every display field scrubbed: the request it shows, the response preview and the
 *  error. */
export type ScrubbedInspection = Scrubbed<EndpointInspection>;

/** A key check's verdict with its reason scrubbed: the reason quotes the server's refusal. */
export type ScrubbedHealth = Scrubbed<CredentialHealth>;

/** The Claude runtime's sign-in check with its display fields scrubbed: the probe's reply and the account it names. */
export type ScrubbedVerifyAuth = Scrubbed<VerifyAuthResult>;

/** A model list as a diagnostic answers it: a refused list's reason scrubbed. A listed answer's rows are the catalog's
 *  parsed entries, read through their own schemas. */
export type ScrubbedListing = Extract<ModelListing, { readonly listed: true }> | Scrubbed<Extract<ModelListing, { readonly listed: false }>>;

/** A usage or a ledger observation as a backend reports it. The served model is the server's own word, stored on the
 *  generation and shown on its stamp, so it carries scrubbed text. Distributes over a union usage, keeping each arm. */
export type ReportedServedModel<Usage extends { readonly servedModel: string | null }> = Usage extends unknown
  ? Omit<Usage, "servedModel"> & { readonly servedModel: ScrubbedText | null }
  : never;
