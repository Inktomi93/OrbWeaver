// The one table of what a card's text fields are called, keyed by the card's own keys. The editor's facet rows and drill-in
// headings read it, and so do the macro diagnostics that name the field a problem sits in. A zero-import leaf, so a spec's
// node side reads it without loading the component graph.

/** Each card facet's row and drill-in heading, keyed by facet id; `character-card-facets.ts` reads one per row. */
export const CHARACTER_FACET_LABELS = {
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
  exampleMessages: "Example messages",
  creatorNotes: "Creator notes",
  systemPrompt: "System prompt",
  postHistoryInstructions: "Post-history instructions",
  depthPrompt: "Note at depth",
  regexScripts: "Regex scripts",
  provenance: "Provenance",
} as const;
