// The lines a model list writes to the operator's log about the models it did not offer. Zero imports, so a test reads the
// same line production writes.

/** How many of how many rows one list could not read, the first `shownMax` with their reasons, then how many more were left unshown. */
export function skippedRowsLine(label: string, total: number, skipped: readonly string[], shownMax: number): string {
  const shown = skipped.slice(0, shownMax);
  const hidden = skipped.length - shown.length;
  return `inference: ${label}: skipped ${skipped.length} of ${total} rows the schema cannot read — ${shown.join("; ")}${hidden === 0 ? "" : ` (+${hidden} more)`}`;
}

/** The models one list left off because a curated row says no task this app sends serves them, each with its reason. */
export function unlistedModelsLine(label: string, total: number, unlisted: readonly string[]): string {
  return `inference: ${label}: left ${unlisted.length} of ${total} models off the list, which no task this app sends serves — ${unlisted.join("; ")}`;
}
