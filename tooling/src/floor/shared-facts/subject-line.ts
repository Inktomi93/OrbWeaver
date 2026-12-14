// A suite's `@subject <file>` header line, which names the production file it tests. It imports nothing, so the
// mutation run and the declaration mover's codemod isolate read the same grammar.

/** One `@subject` header line in a line or block comment; `path` holds the file it names. Global: use with `matchAll`. */
export const SUBJECT_LINE = /^[ \t]*(?:\/\/|\*)[ \t]*@subject[ \t]+(?<path>\S+)[ \t]*$/gmu;
