// The familiar's line history (D362): the switch that lets it say a line when something happens (`buddy.reactions`),
// and the lines it said, newest first, folded under a toggle so the Den stays short. The newest line also shows in the
// perch's bubble. A line is host copy or its own model's cleaned line, so it renders as inert text.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { EmptyState } from "@orb/ui/empty-state";
import { Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { MutedLine, SettingSwitchRow } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, stampWhen, timeLib } from "#lib";
import { configSettingLabel, configSubcategory } from "#state";
import { useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";
import { REACTIONS_EMPTY_DESCRIPTION, REACTIONS_EMPTY_TITLE, REACTIONS_LIST_NAME, REACTIONS_ON_DESCRIPTION, reactionsHistoryLabel } from "../lib/buddy-copy.ts";

const REACTIONS = configSubcategory(CONFIG_CATALOG.buddy, "reactions");
const REACTIONS_KEY = "buddy.reactions";

export function DenReactions(): ReactElement {
  const trpc = useTRPC();
  const update = useUpdateBuddySettings({ trpc, invalidation: useInvalidation() });
  const { data: settings } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  const { reactions } = companion;
  // The flip shows at once; the stored value takes over when the settings bus brings it back, or returns on a failed save.
  const [pending, setPending] = useState<boolean | null>(null);
  const stored = settings.config.buddy.reactions;
  if (pending !== null && pending === stored) {
    setPending(null);
  }
  return (
    <Section level={2} kicker={REACTIONS.label} data-slot="den-reactions">
      <Stack gap="block">
        <SettingSwitchRow
          label={configSettingLabel(REACTIONS, REACTIONS_KEY)}
          description={REACTIONS_ON_DESCRIPTION}
          checked={pending ?? stored}
          disabled={update.isPending}
          onChange={(on): void => {
            setPending(on);
            // useUpdateBuddySettings carries its errorToast.
            update.mutateAsync({ section: "buddy", patch: { reactions: on } }).catch((error: unknown) => {
              setPending(null);
              rethrowUnlessTrpcFailure(error);
            });
          }}
        />
        {reactions.length === 0 ? (
          <EmptyState title={REACTIONS_EMPTY_TITLE} description={REACTIONS_EMPTY_DESCRIPTION} action={null} />
        ) : (
          <Collapsible>
            <CollapsibleTrigger>{reactionsHistoryLabel(reactions.length)}</CollapsibleTrigger>
            <CollapsiblePanel offset="row">
              <Stack role="list" aria-label={REACTIONS_LIST_NAME} gap="row">
                {reactions.map((reaction, index) => (
                  // The history has no ids; it only grows at its head, so a line's place and instant name it.
                  <Stack key={`${String(reaction.at)}:${String(index)}`} role="listitem" gap="tight">
                    <Text>{reaction.line}</Text>
                    <MutedLine>{stampWhen(timeLib, reaction.at)}</MutedLine>
                  </Stack>
                ))}
              </Stack>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </Stack>
    </Section>
  );
}
