import type { GetCharacterCardOp } from "@orb/contracts/character";
import type { CallerInChatOp, ResolveRoomRunAsOp } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { RoleClientsWithSignal } from "@orb/inference";
import type { AdmittedFunder, CharacterId, ChatId, ConsentingHostId, UserId } from "@orb/kit/ids";
import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { ResolveViewerVisibility } from "#src/ports/search.needs.ts";
import type { ExtractQuiet, ExtractQuietDeps, ExtractQuietParams } from "./context.ts";

export interface ImageryRoomAccessDeps {
  readonly resolveViewerVisibility: ResolveViewerVisibility;
  /** The present host when it is also in the room's consent set (present and enabled), else null. */
  readonly resolveConsentingHostUserId: (chatId: ChatId) => Promise<ConsentingHostId | null>;
  readonly isCharacterSeated: (chatId: ChatId, characterId: CharacterId) => Promise<boolean>;
  /** The host's member-pictures switch (`ChatMetadata.memberCharacterPictures`, absent ⇒ on). */
  readonly membersPictureCharacters: (chatId: ChatId) => Promise<boolean>;
  /** When the user's present seat last joined the room, in epoch ms; `null` when they hold no present seat. */
  readonly loadPresentJoinedAt: (chatId: ChatId, userId: UserId) => Promise<number | null>;
  /** Loads the run-as host. It takes only the consent read's proof, so a picture runs on a host's account only after
   *  that host consents (Spine-Identity-and-Auth §2c). */
  readonly resolveHostPrincipal: (hostUserId: ConsentingHostId) => Promise<Principal>;
}

export interface ImageryRoomAccess {
  readonly callerInChat: CallerInChatOp;
  readonly resolveRoomRunAs: ResolveRoomRunAsOp;
}

export interface VisibleExtractQuietParams
  extends Pick<ExtractQuietParams, "chatId" | "funderUserId" | "instruction" | "subjectCharacterId" | "timeZone" | "signal"> {
  readonly caller: Principal;
}

export type VisibleExtractQuiet = (params: VisibleExtractQuietParams) => ReturnType<ExtractQuiet>;

export interface VisibleExtractQuietDeps extends Pick<ExtractQuietDeps, "db" | "now" | "resolveUtilityPresetParams" | "resolveUserMacroDefs"> {
  readonly roleClientsFor: (funder: AdmittedFunder) => Promise<Pick<RoleClientsWithSignal, "summarize">>;
  readonly getCard: GetCharacterCardOp;
  readonly resolveHostPrincipal: ResolveHostPrincipalOp;
  readonly resolveViewerVisibility: ResolveViewerVisibility;
}

export interface VisibleExtractQuietGateDeps {
  readonly extractQuiet: ExtractQuiet;
  readonly resolveViewerVisibility: ResolveViewerVisibility;
}
