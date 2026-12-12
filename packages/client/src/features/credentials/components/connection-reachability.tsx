// Reachability + the inline "Admit `<host:port>`" affordance — the Diagnostics tier's last block (inference
// program §5.3a · the step-3b mock `editor.html` Board C).
//
// THE REFUSAL COPY IS §5.3a's, VERBATIM: "Can't reach `<host>` — the server may be down."
// (`endpoint-unreachable`, renamed from `engine-down` in the same tuple sweep that retired `engine-off`) — for a
// dial nothing answered. A server that answered with an HTTP status is up, so that arm states the status.
//
// NO "WAKE IT" BUTTON, and that is a CORRECTION to the mock rather than an omission. The mock draws one
// beside "Check again". There is no wake verb on the connection router, and there is not supposed to be:
// `EndpointFeatures.sleep` already means "a sleeping server reads AVAILABLE and is woken before the request"
// (`endpointFeaturesSchema` in `@orb/contracts/inference/features.ts`) — the runtime warms the endpoint itself. A button implying
// the user must wake the box by hand would teach a false model of a mechanism that is already automatic, so
// the block states the FACT instead and the sentence is what a reader needs.
//
// THE ADMIT AFFORDANCE IS DELIBERATELY NARROW, and `connection-editor-model.ts::endpointNamedInAllowlist` carries
// the reason: the admission RULE lives in `infra/network/egress.ts` (CIDR ranges, resolved addresses, a
// port-precedence rule), and a client-side copy of it would be a second truth that drifts. This asks only
// "is this exact authority written down?", offers to write it down when it is not, and never claims the reverse.
// The add dialog mounts the same block under a refused Server URL (`AdmitPrivateHost`), so one control, one
// gate. It mounts only for the box owner, because `AppSettings.privateEndpointAllowlist` is owner-gated at the
// verb (`APP_SETTINGS_OWNER_GATED_FIELDS` in `@orb/contracts/settings`) and its read is `adminProcedure` — a
// member who needs their LAN box admitted needs the admin, which is the honest multi-tenant posture.

import type { CredentialHealth } from "@orb/contracts/credentials";
import { userRoleSatisfies } from "@orb/contracts/identity";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { QueryBoundary } from "#components";
import type { Invalidation, Trpc } from "#data";
import { SkeletonRows, useSuspenseQuery } from "#data";
import { timeLib } from "#lib";
import { useAdmitPrivateEndpoint, useProbeConnection } from "../hooks/use-connections-mutations.ts";
import { endpointAuthorityOf, endpointHostOf, endpointNamedInAllowlist } from "../lib/connection-editor-model.ts";
import { CONNECTION_CHECK_AGAIN_NAME, connectionCheckedLabel } from "../lib/credentials-names.ts";

export interface ConnectionReachabilityProps {
  readonly connectionId: UserConnectionId;
  readonly baseUrl: string | null;
  /** The provider row states a sleep/wake pair, so a sleeping box is woken before the request rather than
   *  read as down. */
  readonly wakeable: boolean;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
}

export function ConnectionReachability({ connectionId, baseUrl, wakeable, trpc, invalidation }: ConnectionReachabilityProps): ReactElement {
  const probe = useProbeConnection({ trpc, invalidation });
  const host = endpointHostOf(baseUrl);
  const authority = endpointAuthorityOf(baseUrl);
  const [verdict, setVerdict] = useState<CredentialHealth | null>(null);

  return (
    <Stack data-slot="connection-reachability" gap="tight">
      <Text voice="label">Reachability</Text>
      <ReachabilityVerdict host={host} verdict={verdict} />
      {wakeable ? (
        <Text voice="gloss">
          This server reports sleeping through its own check path, so a sleeping box is woken before a request runs. You don't have to start it by hand.
        </Text>
      ) : null}
      <Row gap="field">
        <Button
          disabled={probe.isPending}
          variant="outline"
          onClick={(): void => probe.mutate({ connectionId }, { onSuccess: (health): void => setVerdict(health) })}
          size="sm"
        >
          {CONNECTION_CHECK_AGAIN_NAME}
        </Button>
      </Row>
      {authority === null ? null : <AdmitPrivateHost authority={authority} invalidation={invalidation} trpc={trpc} />}
    </Stack>
  );
}

export interface AdmitPrivateHostProps {
  readonly authority: string;
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
  /** Runs once the owner's admission is saved; the server enforces it on the next request. */
  readonly onAdmitted?: () => void;
}

/** The owner's "Admit `<host:port>`" block, shared by the editor's Diagnostics tier and the add dialog's refused
 *  Server URL. It renders nothing for anyone but the box owner. */
export function AdmitPrivateHost(props: AdmitPrivateHostProps): ReactElement {
  // Its own boundary, and no hand-rolled `renderError`: the read-error surface is the battery's
  // `QueryErrorState`. The settings read inside only ever runs for the box OWNER — the member arm returns
  // before mounting it — so this boundary is about a transient failure, not a 403.
  return (
    <QueryBoundary resetKeys={[]} fallback={<SkeletonRows count={3} shape="line" />}>
      <EndpointAdmission {...props} />
    </QueryBoundary>
  );
}

/** The verdict, then when its check went out. The stamp is an absolute time, not an age: it stays true while the panel
 *  stays open, and a `throttled` answer carries the time of the check that actually dialled, so it never reads as fresh. */
function ReachabilityVerdict({ verdict, host }: { readonly verdict: CredentialHealth | null; readonly host: string | null }): ReactElement {
  if (verdict === null) {
    return <Text voice="gloss">Nothing has been checked yet on this connection.</Text>;
  }
  return (
    <Stack gap="tight">
      <ReachabilityOutcome verdict={verdict} host={host} />
      <Text data-slot="connection-checked-at" voice="gloss">
        {connectionCheckedLabel(timeLib.formatDateTime(verdict.checkedAt))}
      </Text>
    </Stack>
  );
}

/** §5.3a's sentence, verbatim where the cause is a FAILED DIAL; the other refusal arms say what they are
 *  rather than borrowing it (a revoked key is not an unreachable box, which is the exact product lie the
 *  honest `unchecked` health arm exists to prevent). */
function ReachabilityOutcome({ verdict, host }: { readonly verdict: CredentialHealth; readonly host: string | null }): ReactElement {
  if (verdict.status === "ok") {
    return (
      <Text tone="success" data-slot="connection-reachable" voice="gloss">
        Reached it.
      </Text>
    );
  }
  if (verdict.status === "throttled") {
    return (
      <Text tone="warning" voice="gloss">
        The provider is rate-limiting us right now. Nothing is wrong with the connection.
      </Text>
    );
  }
  if (verdict.status === "unreachable" && verdict.httpStatus !== undefined) {
    // The server ANSWERED: "may be down" would be false, and the status is what tells a wrong path from a fault.
    return (
      <Stack data-slot="connection-unreachable" gap="tight">
        <Text tone="warning" voice="gloss">
          {`${host ?? "This server"} answered HTTP ${String(verdict.httpStatus)}, so it is running but refused this request.`}
        </Text>
        <Text voice="gloss">{verdict.reason}</Text>
      </Stack>
    );
  }
  return (
    <Text tone="warning" data-slot="connection-unreachable" voice="gloss">
      {verdict.status === "unreachable" ? `Can't reach ${host ?? "this server"}. The server may be down.` : verdict.reason}
    </Text>
  );
}

/** The admission read + write, mounted only where it can actually be answered. */
function EndpointAdmission(props: AdmitPrivateHostProps): ReactElement | null {
  const { data: me } = useSuspenseQuery(props.trpc.sessions.me.queryOptions());
  if (!userRoleSatisfies(me.globalRole, "owner")) {
    return null;
  }
  return <OwnerEndpointAdmission {...props} />;
}

function OwnerEndpointAdmission({ authority, trpc, invalidation, onAdmitted }: AdmitPrivateHostProps): ReactElement | null {
  const { data } = useSuspenseQuery(trpc.settings.getAppSettingsWithOverrides.queryOptions());
  const admit = useAdmitPrivateEndpoint({ trpc, invalidation });
  const entries = data.resolved.privateEndpointAllowlist;
  if (endpointNamedInAllowlist(authority, entries)) {
    return null;
  }
  return (
    <Stack data-slot="connection-admit-host" gap="tight">
      <Text voice="gloss">Allow requests to {authority} from this deployment. Other ports require their own admission.</Text>
      <Row gap="field">
        <Button
          disabled={admit.isPending}
          variant="outline"
          onClick={(): void =>
            admit.mutate({ partial: { privateEndpointAllowlist: [...entries, authority] } }, onAdmitted === undefined ? {} : { onSuccess: onAdmitted })
          }
          size="sm"
        >
          Admit {authority}
        </Button>
      </Row>
    </Stack>
  );
}
