// SillyTavern's Data Bank attachment entries (`{ url, name, size, created }`), which name a file by its
// `/user/files/<file>` URL. A chat header and the settings lists both hold them, so the chat codec owns the grammar and
// a profile import pairs files by one rule (D376).

import { isPlainObject } from "@orb/kit/guards";

/** One SillyTavern Data Bank attachment: the file it names inside `user/files/`, and the name SillyTavern shows. */
export interface StAttachment {
  readonly file: string;
  readonly name: string;
}

// SillyTavern writes an attachment URL relative to the user's data root, with a leading slash.
const ST_ATTACHMENT_URL_PREFIX = "user/files/";
const URL_SEPARATORS = /[\\/]/u;

/** The `user/files/` file one SillyTavern attachment URL names, or null when it names no single file there. The
 *  switched-off list (`extension_settings.disabled_attachments`) holds bare URLs, so it reads them through this too. */
export function stAttachmentFile(url: unknown): string | null {
  if (typeof url !== "string") {
    return null;
  }
  const relative = url.startsWith("/") ? url.slice(1) : url;
  const file = relative.startsWith(ST_ATTACHMENT_URL_PREFIX) ? relative.slice(ST_ATTACHMENT_URL_PREFIX.length) : "";
  // A name with a separator is no single file of the plane, so it can never select one.
  return file.length === 0 || URL_SEPARATORS.test(file) ? null : file;
}

function stAttachment(raw: unknown): StAttachment | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const { url, name } = raw;
  const file = stAttachmentFile(url);
  if (file === null) {
    return null;
  }
  const shown = typeof name === "string" ? name.trim() : "";
  return { file, name: shown.length > 0 ? shown : file };
}

/** A Data Bank file as a SillyTavern attachment entry carries it: the file, the name shown, its byte size and when it
 *  was made (epoch ms). */
export interface StAttachedFile extends StAttachment {
  readonly size: number;
  readonly created: number;
}

/** SillyTavern's attachment entry for one `user/files/` file (`uploadFileAttachmentToServer`, public/scripts/chats.js
 *  in SillyTavern), the shape both the settings lists and a chat header hold. */
export function stAttachmentEntry(file: StAttachedFile): Readonly<Record<string, unknown>> {
  return { url: `/${ST_ATTACHMENT_URL_PREFIX}${file.file}`, size: file.size, name: file.name, created: file.created };
}

/** The entries of one SillyTavern attachment list that name a single `user/files/` file. Anything else is no
 *  attachment, so a list that is not an array reads as empty. */
export function readStAttachments(raw: unknown): StAttachment[] {
  return Array.isArray(raw) ? raw.flatMap((entry) => stAttachment(entry) ?? []) : [];
}
