// The reply-failure line's fix for a turn the server refused for a fact about itself: the fact in plain words, then one
// action that saves the fix on the host's Chat connection, named by what it changes. The fix is the server verb's
// (`connection.applyServerFix`), which states it over what the connection reads now and only ever tightens it. Done,
// the action gives way to a line naming the connection it was saved on, and focus moves to Retry.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { ServerFactFix as Fix, UserRoleHandling } from "@orb/contracts/inference";
import { InlineAction } from "@orb/ui/inline-action";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { useInvalidation, useTRPC } from "#data";
import { useApplyServerFix } from "../hooks/use-server-fact-mutations.ts";
import { RETRY_REPLY_NAME } from "../lib/send-failure-copy.ts";
import {
  PARALLEL_CONTROL_REFUSED_LINE,
  ROLES_REFUSED_LINE,
  STOP_PARALLEL_CONTROL_NAME,
  STRICTER_ROLES_NAMES,
  samplerRefusedLine,
  serverFactSavedLine,
  stopSendingSamplerName,
} from "../lib/server-fact-copy.ts";

/** The name of each roles fix by the level it states; `none` is never a fix, because a fix only tightens. */
const ROLES_FIX_NAMES: Readonly<Record<UserRoleHandling, string | null>> = { none: null, ...STRICTER_ROLES_NAMES };

/** What the line says the server refused, and the fix's name; `null` when no fix applies. */
function wordsOf(fix: Fix): { readonly fact: string; readonly action: string } | null {
  switch (fix.kind) {
    case "sampler": {
      const label = ADJUSTED_KNOB_NAMES[fix.knob].label;
      return { fact: samplerRefusedLine(label), action: stopSendingSamplerName(label) };
    }
    case "parallel-control":
      return { fact: PARALLEL_CONTROL_REFUSED_LINE, action: STOP_PARALLEL_CONTROL_NAME };
    case "roles": {
      const action = ROLES_FIX_NAMES[fix.floor];
      return action === null ? null : { fact: ROLES_REFUSED_LINE, action };
    }
    default:
      return fix satisfies never;
  }
}

export function ServerFactFix({
  fix,
  onRetry,
  retryable,
}: {
  readonly fix: Fix;
  readonly onRetry: () => void;
  readonly retryable: boolean;
}): ReactElement | null {
  const trpc = useTRPC();
  const hostChat = useQuery(trpc.connection.resolveChatCapability.queryOptions());
  const connections = useQuery(trpc.connection.list.queryOptions());
  const apply = useApplyServerFix({ trpc, invalidation: useInvalidation(), failureShownInline: undefined });
  const [saved, setSaved] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (saved) {
      retryButton.current?.focus();
    }
  }, [saved]);
  const words = wordsOf(fix);
  const connectionId = hostChat.data?.connectionId;
  const connection = connections.data?.find((row) => row.id === connectionId);
  if (words === null || connectionId === undefined || connection === undefined) {
    return null;
  }
  return (
    <>
      {" "}
      <span data-slot="composer-reply-failure-fact">{words.fact}</span>{" "}
      {saved ? (
        <>
          <span data-slot="composer-reply-failure-fix-saved">{serverFactSavedLine(connection.label)}</span>
          {retryable ? (
            <>
              {" "}
              <InlineAction variant="link" onClick={onRetry} ref={retryButton} step="body" type="button">
                {RETRY_REPLY_NAME}
              </InlineAction>
            </>
          ) : null}
        </>
      ) : (
        <InlineAction
          variant="link"
          loading={apply.isPending}
          onClick={(): void => apply.mutate({ connectionId, fix }, { onSuccess: () => setSaved(true) })}
          step="body"
          type="button"
        >
          {words.action}
        </InlineAction>
      )}
    </>
  );
}
