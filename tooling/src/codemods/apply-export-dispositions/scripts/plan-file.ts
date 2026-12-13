// The files and names the workflow and the transform share. Every path is relative to the target.

/** The reviewed table. */
export const DEFAULT_TABLE_FILE = "codemod-export-dispositions.json";
/** The `pnpm unwired graph-sites` report over the targets file. */
export const DEFAULT_SITES_FILE = "codemod-export-sites.json";
/** The `graph-sites` targets a `mode=targets` run writes, one `<path>#<Name>` per line. */
export const DEFAULT_TARGETS_FILE = "codemod-export-targets.txt";
/** Every row's outcome, which an applying run writes. */
export const DEFAULT_OUTCOMES_FILE = "codemod-export-outcomes.json";

/** The transform's `pass` param for the edit pass; any other value surveys. */
export const EDIT_PASS = "edit";
/** The `mode` param that writes the targets file and edits nothing. */
export const TARGETS_MODE = "targets";
/** The data key a survey reports its rows under. */
export const SURVEY_KEY = "survey";
