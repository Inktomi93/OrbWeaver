// The Den's LIST band, on the band anatomy Chats set: its title, how many sessions there are, a primary that starts a
// session under the same words as the content's own start, and Fork beside it as a ghost icon, a second way to a new
// session. Before the hatch, and while the familiar is off, the band carries no actions: the list teaches.

import { Button } from "@orb/ui/button";
import { GitFork, Icon, Plus } from "@orb/ui/icons";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@orb/ui/tooltip";
import { useQuery } from "@tanstack/react-query";
import { useInvalidation, useTRPC } from "#data";
import type { ListPaneHeaderView } from "#lib";
import { rethrowUnlessTrpcFailure } from "#lib";
import { selectBuddySession } from "#state";
import { DenFork } from "../components/den-fork.tsx";
import { DEN_NEW_SESSION_ACTION, DEN_SECTION_LABEL, newSessionName } from "../lib/buddy-copy.ts";
import { denForkRequests } from "../lib/den-fork-requests.ts";
import { DEN_FORK_ACTION } from "../lib/fork-copy.ts";
import { useStartBuddySession } from "./use-buddy-mutations.ts";

export function useDenListHeader(): ListPaneHeaderView {
  const trpc = useTRPC();
  const status = useQuery(trpc.buddy.status.queryOptions());
  const sessions = useQuery({ ...trpc.buddy.listSessions.queryOptions(), enabled: status.data?.hatched === true && status.data.on });
  const start = useStartBuddySession({ trpc, invalidation: useInvalidation() });
  const startSession = (): void => {
    // useStartBuddySession carries its errorToast.
    start
      .mutateAsync({ name: newSessionName(sessions.data?.length ?? 0) })
      .then((created) => selectBuddySession(created.id))
      .catch(rethrowUnlessTrpcFailure);
  };
  if (sessions.data === undefined) {
    return { title: DEN_SECTION_LABEL };
  }
  const newSession = { id: "den-start", label: DEN_NEW_SESSION_ACTION, icon: Plus, onSelect: startSession };
  return {
    title: DEN_SECTION_LABEL,
    count: sessions.data.length,
    actions: [
      {
        id: "den-fork",
        inline: (
          <Tooltip>
            <DenFork
              trigger={
                <TooltipTrigger
                  render={
                    <Button aria-label={DEN_FORK_ACTION} variant="ghost" size="sm" square={true}>
                      <Icon icon={GitFork} size="sm" />
                    </Button>
                  }
                />
              }
            />
            <TooltipPopup side="bottom">{DEN_FORK_ACTION}</TooltipPopup>
          </Tooltip>
        ),
        menu: [{ id: "den-fork", label: DEN_FORK_ACTION, icon: GitFork, onSelect: (): void => denForkRequests.request() }],
      },
      {
        id: "den-start",
        inline: (
          <Button loading={start.isPending} onClick={startSession} size="sm">
            <Icon icon={Plus} size="sm" />
            {DEN_NEW_SESSION_ACTION}
          </Button>
        ),
        menu: [newSession],
        compact: newSession,
      },
    ],
  };
}
