// The ONE builder of a model-list dial and the ONE reader of a vendor's paged list: the same dial, the same cursor loop and the same refusal of a list that
// repeats a cursor, whichever vendor spells the cursor. A vendor supplies only its URL for a cursor and its envelope.
import type { Wire } from "@orb/contracts/inference";
import type { ZodType } from "zod";
import { fetchJson, resolvedScrubSet } from "#backends/http";
import type { ScrubbedText } from "#contract";
import { ownText } from "#contract";
import type { ModelsDial } from "#src/contract/diagnostics.ts";
import { ProviderError } from "#src/contract/errors.ts";
import type { ScrubSource } from "#src/contract/sanitize.ts";
import { listEnvelopeOf } from "./model-listing.ts";

/** A list dial for a key and the row's transport: the row's headers ride the list as they ride a chat request, and the
 *  scrub set holds every secret the key and the transport carry, so no caller builds either by hand. */
export function modelsDialOf(args: {
  readonly baseUrl: string | null;
  readonly secret: string | null;
  readonly transport: ScrubSource["transport"];
  readonly label: ScrubbedText;
  readonly dial: ModelsDial["dial"];
  readonly now: ModelsDial["now"];
  readonly warn?: ModelsDial["warn"];
}): ModelsDial {
  const { transport, ...rest } = args;
  return { ...rest, secrets: resolvedScrubSet({ credential: { secret: args.secret }, transport }), headers: transport?.headers };
}

/** The server a list dial names. A draft may name none yet; a list read needs one. */
export function listBaseUrl(dial: ModelsDial): string {
  if (dial.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${dial.label}: the connection carries no base URL` });
  }
  return dial.baseUrl;
}

/** The headers of a list read: the vendor's own key headers, then the row's own, so a header the row states wins, as it
 *  does on the chat model. */
export function listHeaders(dial: ModelsDial, vendor: Readonly<Record<string, string>>): Record<string, string> {
  return { ...vendor, ...dial.headers };
}

interface PagedListRead<Page> {
  readonly dial: ModelsDial;
  readonly wire: Wire;
  readonly headers: Readonly<Record<string, string>>;
  readonly envelope: ZodType<Page>;
  /** The page's URL: the first page for no cursor, else the page that cursor names. */
  readonly urlOf: (cursor: string | undefined) => string;
  readonly rowsOf: (page: Page) => readonly unknown[];
  /** The cursor of the next page, or nothing on the last. */
  readonly cursorOf: (page: Page) => string | undefined;
}

/** Every raw row of a paged list, across its pages. A list that names a cursor it already named is refused, never followed
 *  forever. */
export async function readPagedList<Page>(read: PagedListRead<Page>): Promise<unknown[]> {
  const { dial } = read;
  const listed: unknown[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const result = await fetchJson({
      fetch: dial.dial.fetch,
      now: dial.now,
      url: read.urlOf(cursor),
      headers: read.headers,
      secrets: dial.secrets,
      label: dial.label,
      wire: read.wire,
      signal: dial.dial.signal,
    });
    const page = listEnvelopeOf(read.envelope, result.json, dial.label, dial.secrets);
    listed.push(...read.rowsOf(page));
    cursor = read.cursorOf(page);
    if (cursor !== undefined) {
      if (cursors.has(cursor)) {
        throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${dial.label}: the list repeated a page cursor` });
      }
      cursors.add(cursor);
    }
  } while (cursor !== undefined);
  return listed;
}
