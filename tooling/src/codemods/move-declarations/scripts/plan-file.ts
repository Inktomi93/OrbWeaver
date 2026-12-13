// The files, passes and data keys the workflow and the transform share. Every path is relative to the target.

/** The plan: `{ "moves": [{ "row": "<path>:<Name>", "to": "<path>" }] }`. */
export const DEFAULT_PLAN_FILE = "codemod-declaration-moves.json";
/** Every row's outcome, which a real run writes. */
export const DEFAULT_OUTCOMES_FILE = "codemod-declaration-outcomes.json";

/** The transform's passes: survey the source files, scan every file's imports and exports, key the sites, edit. */
export const PASSES = ["survey", "scan", "key", "edit"] as const;
export type Pass = (typeof PASSES)[number];

/** The data key a survey reports its rows under, and the one a scan reports its module statements under. */
export const SURVEY_KEY = "survey";
export const SCAN_KEY = "scan";
/** The travelling suites' moves, old test path to mirror path, in the plan shape `move-module-files` reads. */
export const SUITE_MOVES_FILE = "codemod-module-moves.json";
