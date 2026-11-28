// The Setup tab's stage-mode pickers: each row's name, and the words an option carries. The label tables are keyed on the
// contract tuples, so a new mode fails `tsc` until it has a word.
import type { RefineryAnalyzeMode, RefineryRewriteMode, RefineryScoreMode } from "@orb/contracts/refinery";
import { REFINERY_ANALYZE_MODES, REFINERY_REWRITE_MODES } from "@orb/contracts/refinery";
import type { SelectItems } from "@orb/ui/select";

export const SETUP_MODE_ROWS = { score: "Score mode", rewrite: "Rewrite mode", analyze: "Analyze mode" } as const;

/** What a mode row says while its stage runs a saved schema, which carries no mode. */
export const SETUP_CUSTOM_SCHEMA_TEXT = "Not used: this stage runs your own schema";

/** The score row's readout, in the words the other mode rows carry. */
export const SCORE_MODE_LABELS: Record<RefineryScoreMode, string> = { full: "Full", quick: "Quick" };

const REWRITE_MODE_WORDS: Record<RefineryRewriteMode, { readonly label: string; readonly description: string }> = {
  conservative: { label: "Conservative", description: "Minimal, surgical changes only" },
  balanced: { label: "Balanced", description: "The default" },
  expansive: { label: "Expansive", description: "Adds depth and richness" },
};

const ANALYZE_MODE_WORDS: Record<RefineryAnalyzeMode, { readonly label: string; readonly description: string }> = {
  full: { label: "Full", description: "The complete drift comparison (the default)" },
  iteration: { label: "Iteration", description: "A progress check against the last round" },
  quick: { label: "Quick", description: "A four-point comparison" },
};

export const REWRITE_MODE_ITEMS: SelectItems<RefineryRewriteMode> = REFINERY_REWRITE_MODES.map((value) => ({ value, ...REWRITE_MODE_WORDS[value] }));
export const ANALYZE_MODE_ITEMS: SelectItems<RefineryAnalyzeMode> = REFINERY_ANALYZE_MODES.map((value) => ({ value, ...ANALYZE_MODE_WORDS[value] }));
