// The lines a model list writes to the operator's log about the models it did not offer. Zero imports, so a test reads the
// same line production writes.

/** The models one list left off because a curated row says no task this app sends serves them, each with its reason. */
export function unlistedModelsLine(label: string, total: number, unlisted: readonly string[]): string {
  return `inference: ${label}: left ${unlisted.length} of ${total} models off the list, which no task this app sends serves — ${unlisted.join("; ")}`;
}
