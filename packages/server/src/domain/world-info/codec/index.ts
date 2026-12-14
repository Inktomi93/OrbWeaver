// domain/world-info/codec — the world-info codec door (D376): the standalone book file, its content identity, and the
// lore entry mapper a card's embedded book shares. Pure; another domain imports this file and nothing deeper.

export type { DedupBook, DedupCandidateBook, DedupLoreEntry } from "./book.ts";
export { bookContentKey, buildStWorldFile, buildWorldBookFile, findDuplicateBook, parseWorldBookFile } from "./book.ts";
export type { ExportWorldEntry, LoreEntryColumns } from "./lore-entry.ts";
export { exportBookEntry, loreEntryIdentity, loreEntryMetadata, readLoreEntry } from "./lore-entry.ts";
