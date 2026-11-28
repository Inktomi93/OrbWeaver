// The attribute and class names a sealed library stamps on its own DOM. It loads no compiler, so the TypeScript 7.1
// graph reads it without the lint rule's parser (D357).

/** cmdk's `cmdk-*` attributes, Base UI's `data-base-ui-*` hooks and `base-ui-*` ids, Radix's `data-radix-*`. */
export const SEALED_ATTRIBUTE = String.raw`cmdk-[a-z]|data-base-ui-|base-ui-[a-z]|data-radix-`;
/** CodeMirror's `.cm-*` classes. */
export const SEALED_CLASS = "cm-[a-z]";

/** A bare attribute or class name a sealed library stamps: the library's own hook, never ours to write or read. */
export const SEALED_NAME = new RegExp(`^(?:${SEALED_ATTRIBUTE}|${SEALED_CLASS})`, "u");
