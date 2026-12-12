// The one home of what a card's fields are called, keyed by the card's own keys. The editor's facet rows, drill-in headings,
// field labels and Field tab read it, and so do the member card viewer and the macro diagnostics that name the field a
// problem sits in. The preset rack names the prompt slot a card field fills, which reads the field from outside the card,
// so its names are their own table here beside the field names; the member card viewer keeps its own heading for two
// fields in a third table, and the card's collections (lore, greetings, tags) have a fourth. A zero-import leaf, so a
// spec's node side reads it without loading the component graph.

/** Each card field's name, keyed by facet id or form key; `character-card-facets.ts` reads one per facet row. */
export const CHARACTER_FACET_LABELS = {
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
  exampleMessages: "Example messages",
  creatorNotes: "Creator notes",
  systemPrompt: "System prompt",
  postHistoryInstructions: "Post-history instructions",
  depthPrompt: "Note at depth",
  depthPromptText: "Note text",
  depthPromptDepth: "Depth",
  depthPromptRole: "Role",
  regexScripts: "Regex scripts",
  provenance: "Provenance",
  creator: "Creator",
  cardVersion: "Card version",
} as const;

type CardField = keyof typeof CHARACTER_FACET_LABELS;
/** The card fields that fill a prompt slot. */
type PromptSlotField = Extract<CardField, "description" | "personality" | "scenario" | "exampleMessages" | "postHistoryInstructions">;
/** The card fields the member card viewer heads apart from the editor. */
type MemberSectionField = Extract<CardField, "creatorNotes" | "depthPrompt">;

/** The preset rack's name for each prompt slot a card field fills, keyed by that field. */
export const CHARACTER_PROMPT_SLOT_LABELS = {
  description: "Character description",
  personality: "Character personality",
  scenario: "Scenario",
  exampleMessages: "Dialogue examples",
  postHistoryInstructions: "Post-history instructions",
} as const satisfies Record<PromptSlotField, string>;

/** The card's collections beside its text fields: the character book's lore, the greetings and the tags. */
export const CARD_COLLECTION_LABELS = {
  lore: "Lore",
  greeting: "Greeting",
  greetings: "Greetings",
  tags: "Tags",
} as const;

/** The member card viewer's section heading where it names a card field apart from the editor, keyed by that field. */
export const MEMBER_CARD_SECTION_LABELS = {
  creatorNotes: "Creator's notes",
  depthPrompt: "Author's note depth",
} as const satisfies Record<MemberSectionField, string>;
