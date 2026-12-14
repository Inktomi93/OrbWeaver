import type { Principal } from "@orb/contracts/identity";
import type { ImportPersonaOp } from "@orb/contracts/persona";
import type { PortableEntity } from "@orb/contracts/portability";
import type { UserId } from "@orb/kit/ids";
import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { ImportDocument } from "#src/ports/databank.ts";
import type { ImportRegexScript } from "#src/ports/regex.ts";
import type { TagLibraryImportResult } from "#src/ports/tag.ts";
import type { ImportContextWiring } from "./build-context.ts";
import type { ImportProfileDeps } from "./service.ts";

export interface OwnerImportDeps {
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
  readonly contextFor: (principal: Principal) => ImportContextWiring;
  readonly profile: Pick<
    ImportProfileDeps,
    | "now"
    | "bulkImportChats"
    | "bulkImportPersonas"
    | "enqueueImportIndex"
    | "findPersonaByName"
    | "attachChatTagByName"
    | "importRpgGame"
    | "importMemoryStrikes"
    | "findOwnedAssetIdsByHash"
    | "heldChatHashes"
    | "exportCurrentChats"
    | "ownedChatTitle"
    | "adoptDefaultPersona"
  >;
}
export interface PortableImportDeps extends OwnerImportDeps {
  readonly tags: (ownerId: UserId, bytes: Uint8Array) => Promise<TagLibraryImportResult>;
  readonly regex: ImportRegexScript;
  readonly document: ImportDocument;
  readonly persona: { readonly import: ImportPersonaOp };
}
export interface PortableImports {
  readonly tag: PortableEntity["importFile"];
  readonly regex: PortableEntity["importFile"];
  readonly databank: PortableEntity["importFile"];
  readonly persona: PortableEntity["importFile"];
  readonly character: PortableEntity["importFile"];
  readonly chat: PortableEntity["importFile"];
}
