// Shared owner data and injected operations; implementations and authority resolution stay in server domains.

import type { RegexScriptId, UserId } from "@orb/kit/ids";
import type { PortableFile } from "#portability";

/** One owned script as its portable file. A foreign or absent id answers `null`. */
export type ExportRegexScript = (args: { readonly ownerId: UserId; readonly scriptId: RegexScriptId }) => Promise<PortableFile | null>;
