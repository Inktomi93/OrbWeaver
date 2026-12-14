import type { DeploymentRenderPolicy } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import type { ResolveCharacterTagsOp, ResolveSeatDecoOp, ResolveSeatDecosOp } from "#src/ports/chat.needs.ts";
import type { CharacterService, LoadSeatCards } from "./service.ts";

export interface CharacterRoomProjectionDeps {
  readonly get: CharacterService["get"];
  readonly loadSeatCards: LoadSeatCards;
  readonly principalForUser: (userId: UserId) => Principal;
  readonly readRenderPolicy: () => DeploymentRenderPolicy;
}
export interface CharacterRoomProjections {
  readonly resolveCharacterTags: ResolveCharacterTagsOp;
  readonly resolveSeatDeco: ResolveSeatDecoOp;
  readonly resolveSeatDecos: ResolveSeatDecosOp;
}
