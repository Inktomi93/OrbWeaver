// The names the Custom connection's sampler grid shows and a test locates its controls by.

export const SAMPLER_GRID_TITLE = "Samplers this server takes";
export const SAMPLER_GRID_GLOSS =
  "How this server takes each sampler: the field it reads, the values it accepts, and how it spells off. A preset's sliders follow what you state here.";

export const SAMPLER_GRID_COLUMNS = {
  sampler: "Sampler",
  takes: "Takes it",
  sentAs: "Sent as",
  range: "Accepts",
  suggested: "Slider span",
  off: "Off",
  wholeContext: "Whole context",
  format: "Format",
  scale: "Scale",
  edit: "Edit",
} as const;

export const SAMPLER_FIELD_LABELS = {
  takes: "This server takes it",
  sentAs: "Sent as",
  min: "Lowest accepted",
  max: "Highest accepted",
  suggestedMin: "Slider starts at",
  suggestedMax: "Slider ends at",
  hasOff: "Has an off value",
  off: "Off is sent as",
  defaultOff: "Runs off when not sent",
  hasWholeContext: "Can span the whole context",
  wholeContext: "Whole context is sent as",
  format: "Sent as a",
  scale: "Multiply by",
} as const;

export const SAMPLER_FORMAT_LABELS = { list: "List", "json-string": "JSON string" } as const;

/** The Takes cell, keyed by whether the server takes the sampler. */
export const SAMPLER_TAKES_TEXT = { true: "Yes", false: "No" } as const;

export function samplerRunsOffText(off: string): string {
  return `${off} (runs off when not sent)`;
}

/** The grid's reading of a cell the server states nothing for. */
export const SAMPLER_UNSTATED = "—";
/** The reading of a meaning the server has no value for. */
export const SAMPLER_NO_SPELLING = "none";

export function samplerEditName(label: string): string {
  return `Edit ${label}`;
}

export function samplerEditorTitle(label: string): string {
  return `${label} on this server`;
}

export const SAMPLER_SAVE_NAME = "Save";
export const SAMPLER_CANCEL_NAME = "Cancel";
