// character/ front door — the only entry into the character slice. The composition root enters through
// `makeCharactersSection`, which mounts the library anchor and browse surface in LIST and, in CONTENT,
// `CharacterEditorSurface` when a character is selected, else the library welcome.

export { characterCreateChrome, characterImportChrome } from "./lib/character-create-chrome.tsx";

export { characterSlashCommands } from "./lib/character-slash-commands.ts";
export { makeCharactersSection } from "./lib/characters-section.tsx";
export { CharacterEditorSurface } from "./surfaces/character-editor-surface.tsx";
