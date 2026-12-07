// The endpoint inspector beside Request & response shaping (inference program §5.3a, Diagnostics tier): the
// request a turn would send with this row's shaping applied, and what the server answered. The server
// redacts the key and every key-shaped header before the request reaches this view.

import type { ProviderRoute } from "@orb/contracts/inference";
import { inspectsOnRoutes } from "@orb/contracts/inference";
import type { EndpointInspection } from "@orb/contracts/providers";
import { HTTP_STATUS_CLASS } from "@orb/kit/http-status";
import type { UserConnectionId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import type { Invalidation, Trpc } from "#data";
import { useInspectEndpoint } from "../hooks/use-connections-mutations.ts";

export interface ConnectionInspectorProps {
  readonly connectionId: UserConnectionId;
  /** The routes the connection answers on: the test request runs on the first whose wire implements it, so a connection
   *  with none is offered no control. */
  readonly routes: readonly Pick<ProviderRoute, "wire" | "apis">[];
  readonly trpc: Trpc;
  readonly invalidation: Invalidation;
}

export function ConnectionInspector({ connectionId, routes, trpc, invalidation }: ConnectionInspectorProps): ReactElement | null {
  const inspect = useInspectEndpoint({ trpc, invalidation });
  const [inspection, setInspection] = useState<EndpointInspection | null>(null);
  if (!inspectsOnRoutes(routes)) {
    return null;
  }
  return (
    <Stack data-slot="connection-inspector" gap="tight">
      <Row gap="field">
        <Button
          disabled={inspect.isPending}
          variant="outline"
          onClick={(): void => inspect.mutate({ connectionId }, { onSuccess: (result): void => setInspection(result) })}
          size="sm"
        >
          Send a test request
        </Button>
      </Row>
      {inspection === null ? null : <InspectionResult inspection={inspection} />}
    </Stack>
  );
}

/** Which of the four outcomes the inspection was, stamped as `data-verdict` so tests assert the branch, not its copy. */
const VERDICT_KINDS = ["unreachable", "rejected", "unreadable", "ok"] as const;
type VerdictKind = (typeof VERDICT_KINDS)[number];

function verdictOf({ response, error }: EndpointInspection): { readonly kind: VerdictKind; readonly text: string } {
  if (response === null) {
    return { kind: "unreachable", text: `The request never got an answer: ${error ?? "no reason was given"}.` };
  }
  const status = `${String(response.status)} ${response.statusText}`;
  if (response.status < HTTP_STATUS_CLASS.success || response.status >= HTTP_STATUS_CLASS.redirection) {
    // The status is named once; the response body below says the rest. Blaming the reply's shape here would
    // send the reader to response mapping when the Server URL, its path or the model id is what was refused.
    return { kind: "rejected", text: `The server refused the request with ${status}. Check the Server URL, its path and the model id.` };
  }
  return error === undefined
    ? { kind: "ok", text: `The server answered ${status}.` }
    : { kind: "unreadable", text: `The server answered ${status}, but a chat turn could not use the reply: ${error}.` };
}

function InspectionResult({ inspection }: { readonly inspection: EndpointInspection }): ReactElement {
  const { request, response } = inspection;
  const headerLines = Object.entries(request.headers).map(([name, value]) => `${name}: ${value}`);
  const verdict = verdictOf(inspection);
  return (
    <Stack data-ok={inspection.ok} data-slot="connection-inspection" gap="tight">
      <Text tone={inspection.ok ? "success" : "warning"} data-slot="connection-inspection-verdict" data-verdict={verdict.kind} voice="label">
        {verdict.text}
      </Text>
      <Text voice="label">Request</Text>
      <Text as="div" wrap="all" whitespace="preWrap" voice="code">
        {[`POST ${request.url}`, ...headerLines, "", request.body].join("\n")}
      </Text>
      {response === null ? null : (
        <>
          <Text voice="label">Response</Text>
          <Text as="div" wrap="all" whitespace="preWrap" data-slot="connection-inspection-response" voice="code">
            {response.bodyPreview === "" ? "(an empty body)" : response.bodyPreview}
          </Text>
        </>
      )}
    </Stack>
  );
}
