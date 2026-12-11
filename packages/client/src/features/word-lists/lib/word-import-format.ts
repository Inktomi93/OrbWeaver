// The import dialog's first guess at a file's format, from its name and its opening characters. It is only a guess the
// dialog shows on one line with "Change": the server reads the format the user confirms, and refuses a file that is not it.

import type { WordImportFormat } from "@orb/contracts/word-lists";

/** Each format in the words the dialog prints. Total over the formats, so a new one fails `tsc` until it has a name. */
export const WORD_IMPORT_FORMAT_NAMES = {
  text: "Plain text, one phrase per line",
  json: "JSON, a list of phrases or an exported list",
  antislop: "Antislop list",
  sillytavern: "SillyTavern logit bias",
} as const satisfies Record<WordImportFormat, string>;

// An antislop list is rows of `[text, weight, boundary]`; a SillyTavern bias list is rows of `{ text, value }`.
const ANTISLOP_OPENING = /^\[\s*\[/u;
const SILLYTAVERN_OPENING = /^\[\s*\{[^}]*"value"/u;

export function guessWordImportFormat(fileName: string, text: string): WordImportFormat {
  const opening = text.trimStart();
  if (ANTISLOP_OPENING.test(opening)) {
    return "antislop";
  }
  if (SILLYTAVERN_OPENING.test(opening)) {
    return "sillytavern";
  }
  if (fileName.toLowerCase().endsWith(".json") || opening.startsWith("[") || opening.startsWith("{")) {
    return "json";
  }
  return "text";
}

/** A new list's first name: the file's name without its extension. */
export function listNameFromFile(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return (dot > 0 ? fileName.slice(0, dot) : fileName).trim();
}
