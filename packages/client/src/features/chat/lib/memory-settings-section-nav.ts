// The Memory settings-section nav entry (Phase B ①) — the ONE `ConfigSubcategory` shared by the
// contribution def (memory-settings-section.tsx in lib) and the section surface's `<Section>` anchor stamp;
// split out so neither has to import the other (the chat-behavior-nav precedent).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const MEMORY_SETTINGS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG["chat-behavior"], "memory");

/** What happens to a chat that already exists when Memory goes on: the build every reply runs covers its history. */
export const MEMORY_EXISTING_CHATS_NOTE = "A chat you already have builds its memory the next time it gets a reply.";

/** What an import does while Memory is on: it enqueues no memory build of its own (`createEnqueueImportIndex` in the
 *  server's portability runner); the import's report offers the build for exactly the chats it wrote, behind the
 *  model-run confirm. */
export const MEMORY_IMPORTED_CHATS_NOTE = "After an import, you can build memory for the imported chats right away, or let each build at its next reply.";
