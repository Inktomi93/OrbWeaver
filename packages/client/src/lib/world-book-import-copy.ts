// What the world-book import says when its file spelled an entry field in a way the import cannot read, so the field was
// left out and the rest of the book landed. A leaf with no imports, so a spec's node side reads the sentences without
// loading the component graph. The notes are the server's own lines, one per field, each naming where the field sits in the file.

/** The toast's description for a book that landed without some of its file's entry fields, one note per field. */
export function worldBookFieldsLeftOutLine(notes: readonly string[]): string {
  const fields = notes.length === 1 ? "1 field" : `${String(notes.length)} fields`;
  return `The file spells ${fields} in a way Orbweaver can't read, so ${notes.length === 1 ? "it was" : "they were"} left out: ${notes.join("; ")}.`;
}
