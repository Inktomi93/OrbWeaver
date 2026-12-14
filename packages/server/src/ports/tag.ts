import type { AttachCardTagByNameOp, AttachCardTagByNameParams } from "@orb/contracts/tag";
import type { CharacterId, UserId } from "@orb/kit/ids";

/** The seed path's narrowed attach: ownership and name only, so a seeded card can never set the tag's source or status. */
export type AttachSeedCardTag = (params: Pick<AttachCardTagByNameParams, "ownerId" | "characterId" | "tagName">) => ReturnType<AttachCardTagByNameOp>;

/** `importTagLibrary` — the outcome of restoring a tag-library file. `created` is how many were NEWLY minted into the
 *  owner's namespace (the rest deduped against existing tags — the import merges, idempotently). */
export interface TagLibraryImportResult {
  readonly created: number;
}

/** Detaches a tag by name from one owned character; returns whether anything was detached (idempotent). */
export type DetachCardTagOp = (args: { readonly ownerId: UserId; readonly characterId: CharacterId; readonly tagName: string }) => Promise<boolean>;
