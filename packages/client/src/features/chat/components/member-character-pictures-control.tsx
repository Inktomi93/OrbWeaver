// The host's room switch for members' pictures of the host's seated characters (`chat.setMemberCharacterPictures`).
// It reads `ChatDetail.memberCharacterPictures`, which is on unless the host turned it off. The member side of the
// switch is the /imagine dialog's line, where the picker would be.

import type { ChatId } from "@orb/kit/ids";
import type { ReactElement } from "react";
import { SettingSwitchRow } from "#components";
import { roomRosterOptions, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { useSetMemberCharacterPictures } from "../hooks/use-context-panel-mutations.ts";
import { MEMBER_CHARACTER_PICTURES_LABEL } from "../lib/chat-settings-names.ts";

export interface MemberCharacterPicturesControlProps {
  readonly chatId: ChatId;
}

/** The host-only "let members make pictures of my characters" row. */
export function MemberCharacterPicturesControl({ chatId }: MemberCharacterPicturesControlProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: chat } = useSuspenseQuery(roomRosterOptions(trpc, { chatId }));
  const setEnabled = useSetMemberCharacterPictures({ trpc, invalidation });
  return (
    <SettingSwitchRow
      label={MEMBER_CHARACTER_PICTURES_LABEL}
      description="Members can make portraits of the characters in this chat with your image connection, your characters' cards and avatars, and you pay. When off, members can still make scene, background and typed-prompt pictures, and those stay out of your characters' galleries."
      checked={chat.memberCharacterPictures}
      onChange={(next): void => {
        setEnabled.mutate({ chatId, enabled: next });
      }}
    />
  );
}
