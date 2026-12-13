// The files and names the workflow and the transform share. Every path is relative to the target.

/** The reviewed table. */
export const DEFAULT_TABLE_FILE = "codemod-export-dispositions.json";
/** The `pnpm unwired graph-sites` report over the targets file. */
export const DEFAULT_SITES_FILE = "codemod-export-sites.json";
/** The `graph-sites` targets a `mode=targets` run writes, one `<path>#<Name>` per line. */
export const DEFAULT_TARGETS_FILE = "codemod-export-targets.txt";
/** Every row's outcome, which an applying run writes. */
export const DEFAULT_OUTCOMES_FILE = "codemod-export-outcomes.json";
/** The `--explained` file for `pnpm unwired graph-sites --reconcile`: one `<site key> <reason>` line per site no edit keys. */
export const DEFAULT_EXPLAINED_FILE = "codemod-export-explained.txt";

/** The transform's `pass` param for the edit pass; any other value surveys. */
export const EDIT_PASS = "edit";
/** The transform's `pass` param that runs the edit pass without writing, to check each order against the report. */
export const CHECK_PASS = "check";
/** The `mode` param that writes the targets file and edits nothing. */
export const TARGETS_MODE = "targets";
/** The `mode` param that writes the outcomes and explained files and edits nothing, since a dry run writes no file. */
export const EXPLAIN_MODE = "explain";
/** The data key a survey reports its rows under. */
export const SURVEY_KEY = "survey";
