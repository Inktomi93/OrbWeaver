import type { EmbeddingCapability, EmbedSpaceScope, LeafSpaceRole } from "@orb/contracts/inference";
import { EMBED_LEAF_DEFINES_SPACE } from "@orb/contracts/inference";

const LEAF_SPACE_ROLES: ReadonlyMap<string, LeafSpaceRole> = new Map(Object.entries(EMBED_LEAF_DEFINES_SPACE));

function leafDefinesSpace(role: LeafSpaceRole | undefined, scope: EmbedSpaceScope): boolean {
  if (role === undefined) {
    return false;
  }
  if (role.via === "every-task") {
    return true;
  }
  const { via, imageEmbedApi } = scope;
  return via !== undefined && role.via.includes(via) && (role.imageRoute === undefined || imageEmbedApi === role.imageRoute);
}

/** The embedding leaves that define the vector space of `scope`'s generations, with their values; every other leaf is dropped.
 *  Without `via`, only the leaves that define every task's space. */
export function embedSpaceFactsOf(embedding: EmbeddingCapability, scope: EmbedSpaceScope = {}): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(embedding).filter(([leaf]) => leafDefinesSpace(LEAF_SPACE_ROLES.get(leaf), scope)));
}
