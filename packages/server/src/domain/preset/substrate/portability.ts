import { PRESET_FILE_FORMATS } from "@orb/contracts/preset";

// Each format as the export a person picks it from. The record is exhaustive by type, so a format added above fails
// `tsc` until it is named here, and the refusal's list of accepted exports cannot drift from what the import reads.
const PRESET_FILE_EXPORT_NAMES: Readonly<Record<(typeof PRESET_FILE_FORMATS)[number], string>> = {
  orbweaver: "an orbweaver preset export",
  sillyTavern: "a SillyTavern Chat Completion preset",
};

/** The exports the single-file preset import reads, as one phrase a refusal can end on. */
export const PRESET_IMPORT_ACCEPTS = new Intl.ListFormat("en", { type: "disjunction" }).format(
  PRESET_FILE_FORMATS.map((format) => PRESET_FILE_EXPORT_NAMES[format]),
);
