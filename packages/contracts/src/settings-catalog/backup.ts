import type { CatalogGroup } from "./types.ts";

export const BACKUP_CATALOG = {
  ["export"]: {
    label: "Export",
    keywords: ["backup", "download", "save", "zip", "portability", "migrate", "leave"],
    teach: {
      summary: "Download a portable backup of your data: characters, chats, settings, personas and world-info books in one archive.",
      affects: ["nothing live; produces a downloadable archive"],
    },
  },
  ["import"]: {
    label: "Import",
    keywords: ["restore", "upload", "sillytavern", "st", "migrate", "bundle", "zip", "card"],
    teach: {
      summary: "Restore from a backup or import SillyTavern data: upload a zip, a character card or a bundle and merge it into the library.",
      affects: ["the library, chat history and settings, depending on what the archive contains"],
    },
  },
} as const satisfies CatalogGroup;
