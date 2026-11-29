// The host's room switch for the model's image tool (`chat.setModelPictures`). It reads `ChatDetail.modelPictures`,
// which is off until the host turns it on, because every picture the model makes spends the host's image connection.

import type { ChatId } from "@orb/kit/ids";
import type { ReactElement } from "react";
import { SettingSwitchRow } from "#components";
import { roomRosterOptions, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { useSetModelPictures } from "../hooks/use-context-panel-mutations.ts";
import { MODEL_PICTURES_LABEL } from "../lib/chat-settings-names.ts";

export interface ModelPicturesControlProps {
  readonly chatId: ChatId;
}

/** The host-only "let the model make pictures" row. */
export function ModelPicturesControl({ chatId }: ModelPicturesControlProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: chat } = useSuspenseQuery(roomRosterOptions(trpc, { chatId }));
  const setEnabled = useSetModelPictures({ trpc, invalidation });
  return (
    <SettingSwitchRow
      label={MODEL_PICTURES_LABEL}
      description="The model can make a picture during its reply with your image connection, and you pay. On a member's turn it can make a portrait only while members can make pictures of your characters."
      checked={chat.modelPictures}
      onChange={(next): void => {
        setEnabled.mutate({ chatId, enabled: next });
      }}
    />
  );
}
