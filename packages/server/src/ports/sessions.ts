import type { AssetId, Handle, PersonaId, UserId } from "@orb/kit/ids";

/** Resolves a human participant's display fields. */
export type ResolveUserPublicsOp = (
  userId: UserId,
  personaId: PersonaId | null,
) => Promise<{
  displayName: string | null;
  handle: Handle | null;
  avatarAssetId: AssetId | null;
} | null>;
