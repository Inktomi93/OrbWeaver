// The Den's LIST band: its title, how many sessions there are, and the two ways to a new session, starting one and
// forking a plugin. Before the hatch, and while the familiar is off, the band carries no actions: the list teaches.

import { GlyphButton } from "@orb/ui/glyph-button";
import { GitFork, Icon, Plus } from "@orb/ui/icons";
import { useQuery } from "@tanstack/react-query";
import { useInvalidation, useTRPC } from "#data";
import type { ListPaneHeaderView } from "#lib";
import { rethrowUnlessTrpcFailure } from "#lib";
import { selectBuddySession } from "#state";
import { DenFork } from "../components/den-fork.tsx";
import { DEN_LIST_NAME, DEN_NEW_SESSION_ACTION, newSessionName } from "../lib/buddy-copy.ts";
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
    return { title: DEN_LIST_NAME };
  }
  return {
    title: DEN_LIST_NAME,
    count: sessions.data.length,
    actions: [
      {
        id: "den-start",
        inline: (
          <GlyphButton aria-label={DEN_NEW_SESSION_ACTION} aria-busy={start.isPending} variant="ghost" glyph="md" onClick={startSession}>
            <Icon icon={Plus} size="sm" />
          </GlyphButton>
        ),
        menu: [{ id: "den-start", label: DEN_NEW_SESSION_ACTION, icon: Plus, onSelect: startSession }],
      },
      {
        id: "den-fork",
        inline: (
          <DenFork
            trigger={
              <GlyphButton aria-label={DEN_FORK_ACTION} variant="ghost" glyph="md">
                <Icon icon={GitFork} size="sm" />
              </GlyphButton>
            }
          />
        ),
        menu: [{ id: "den-fork", label: DEN_FORK_ACTION, icon: GitFork, onSelect: (): void => denForkRequests.request() }],
      },
    ],
  };
}
