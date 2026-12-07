// The lines a model list writes to the operator's log about the rows it did not offer, and the reasons a draft list gives for
// listing nothing, read as written. Zero imports, so a test reads the same sentence production writes.

/** How many row reasons one warning names; a list broken whole still states its count. */
export const SKIP_REASONS_SHOWN = 3;

/** The rows one warn line names: the first few, then how many more it left unnamed. */
export function namedItems(items: readonly string[]): string {
  const shown = items.slice(0, SKIP_REASONS_SHOWN);
  const hidden = items.length - shown.length;
  return `${shown.join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`;
}

/** Between two unlisted models: a cite holds `;` itself, so the entries join on `|`. */
export const UNLISTED_ENTRY_JOINER = " | ";

/** The words of {@link unlistedModelsLine} before its first entry. */
export function unlistedModelsHead(label: string, total: number, count: number): string {
  return `inference: ${label}: left ${count} of ${total} models off the list, which no task this app sends serves — `;
}

/** The models one list left off because a curated row says no task this app sends serves them, each with its reason and
 *  the cite that row gives. */
export function unlistedModelsLine(label: string, total: number, unlisted: readonly string[]): string {
  return `${unlistedModelsHead(label, total, unlisted.length)}${unlisted.join(UNLISTED_ENTRY_JOINER)}`;
}

/** The rows one list's schema could not read, `detail` being {@link namedItems} of each row and its reason. */
export function skippedRowsLine(label: string, skipped: number, total: number, detail: string): string {
  return `inference: ${label}: skipped ${skipped} of ${total} rows the schema cannot read — ${detail}`;
}

/** The rows that state a modality word the app does not know; `detail` is {@link namedItems} of `row: words`. */
export function unknownModalitiesLine(label: string, rows: number, detail: string): string {
  return `inference: ${label}: ${rows} rows state a modality the app does not know and ignores — ${detail}`;
}

/** The rows that state the router's negative no-price marker; `detail` is {@link namedItems} of the rows. */
export function noPriceMarkersLine(label: string, rows: number, detail: string): string {
  return `inference: ${label}: ${rows} rows state a negative price, the router's no-price marker, so they read as unpriced — ${detail}`;
}

/** The rows whose price overrides are neither a prompt-length step nor a time window; `detail` is {@link namedItems} of `row: count`. */
export function unreadPriceOverridesLine(label: string, rows: number, detail: string): string {
  return `inference: ${label}: ${rows} rows state a price override that is neither a prompt-length step nor a time window, so the price reads without it — ${detail}`;
}

/** The rows served on no route the provider dials; `detail` is {@link namedItems} of the rows. */
export function unservedRowsLine(label: string, rows: number, detail: string): string {
  return `inference: ${label}: left out ${rows} rows served on no route this provider dials — ${detail}`;
}

/** The stated limits read as assumed; `detail` is {@link namedItems} of `row: field`. */
export function refusedLimitsLine(label: string, limits: number, detail: string): string {
  return `inference: ${label}: ${limits} stated limits are not a positive whole number within the window, so each reads as assumed — ${detail}`;
}

/** An Ollama model whose Modelfile pins `num_ctx 0`, which is no window. */
export function unpinnedWindowLine(model: string): string {
  return `${model}: Modelfile num_ctx 0 is not a window; read as unpinned`;
}

/** Why a provider whose list authenticates only through a saved credential lists nothing for a typed key. */
export function savedCredentialOnlyReason(label: string): string {
  return `${label} lists its models only under a saved credential`;
}

/** Why a keyless provider that names no server lists nothing. */
export function needsServerUrlReason(label: string): string {
  return `${label} needs a server URL to list its models`;
}

/** Why an agent-sdk provider lists nothing on a host that has no bundled Claude runtime. */
export function runtimeAbsentReason(label: string): string {
  return `${label} needs the bundled Claude runtime, which this server does not have`;
}
