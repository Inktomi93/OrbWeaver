// The hatch prompt (D362): the one thing of the buddy a user sees without asking. An anchor the app root mounts beside the
// shell, so it owns its Dialog. It asks a user who has not hatched, on an instance whose switch is on, once per visit.
//
// "Not now" (and Escape, and the backdrop) counts one answer in `buddy.hatchPrompt`, so the prompt asks again on a later
// visit until it reaches `BUDDY_HATCH_PROMPT_ASKS_MAX`. "Don't ask again" writes `never`. Neither touches the Den's rail
// entry. "Hatch my buddy" opens the Den, whose hatch is the one opt-in; the prompt writes nothing of the buddy itself.
//
// It waits while the viewer is in a chat room, so it never lands in the middle of a turn, and stays away from the Den, whose
// hatch form is what it would otherwise cover.

import { BUDDY_HATCH_PROMPT_ASKS_MAX, BUDDY_HATCH_PROMPT_NEVER } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { Button } from "@orb/ui/button";
import { DialogDescription } from "@orb/ui/dialog";
import { BulletList, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useState } from "react";
import { FlowDialog } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { setActiveSection, useActiveChatId, useActiveSection } from "#state";
import { useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";
import { HATCH_PROMPT_HATCH, HATCH_PROMPT_LEAD, HATCH_PROMPT_NEVER, HATCH_PROMPT_NOT_NOW } from "../lib/buddy-copy.ts";

const MEET = CONFIG_CATALOG.buddy.meet;

/** Renders nothing until the viewer is one the prompt asks; mounted by the app root once the viewer can speak. */
export function BuddyHatchPrompt(): ReactElement | null {
  const trpc = useTRPC();
  const update = useUpdateBuddySettings({ trpc, invalidation: useInvalidation() });
  const status = useQuery(trpc.buddy.status.queryOptions()).data;
  const answer = useQuery(trpc.settings.getUserSettings.queryOptions()).data?.config.buddy.hatchPrompt;
  const section = useActiveSection();
  const chatId = useActiveChatId();
  const inChatRoom = section === "chats" && chatId !== null;
  // The Den shows the hatch itself, so a prompt over it would ask what the screen under it already offers.
  const inDen = section === "den";
  // Answered this visit: the stored count moves with the answer, and this keeps the refetched value from reopening it.
  const [answered, setAnswered] = useState(false);

  const asks =
    status?.enabled === true && !status.hatched && answer !== undefined && answer !== BUDDY_HATCH_PROMPT_NEVER && answer < BUDDY_HATCH_PROMPT_ASKS_MAX;
  if (answered || !asks || inChatRoom || inDen) {
    return null;
  }

  const close = (hatchPrompt: number | typeof BUDDY_HATCH_PROMPT_NEVER): void => {
    setAnswered(true);
    update.mutate({ section: "buddy", patch: { hatchPrompt } });
  };
  return (
    <FlowDialog
      title={MEET.label}
      open={true}
      onOpenChange={(next): void => {
        if (!next) {
          close(answer + 1);
        }
      }}
      dismiss={{ at: "footer", label: HATCH_PROMPT_NOT_NOW }}
      footer={
        <>
          <Button variant="ghost" onClick={(): void => close(BUDDY_HATCH_PROMPT_NEVER)}>
            {HATCH_PROMPT_NEVER}
          </Button>
          <Button
            onClick={(): void => {
              setAnswered(true);
              setActiveSection("den");
            }}
          >
            {HATCH_PROMPT_HATCH}
          </Button>
        </>
      }
    >
      <DialogDescription>{MEET.teach.summary}</DialogDescription>
      <Stack gap="tight">
        <Text as="span" voice="kicker">
          {HATCH_PROMPT_LEAD}
        </Text>
        <BulletList>
          {MEET.teach.affects.map((line) => (
            <li key={line}>
              <Text as="span" voice="label">
                {line}
              </Text>
            </li>
          ))}
        </BulletList>
      </Stack>
    </FlowDialog>
  );
}
