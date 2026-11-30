// What a host command answers the bash child, and the one shape a refusal takes: the refused command, why, and what
// the model does next, so it never retries a refusal it cannot fix. A refusal names a grant or a part of the request,
// never a value the request carried, so no path or secret the script wrote is echoed back. The line itself and the
// malformed parts live in `refusal-line.ts`, which the bash child loads too.

import type { AgentAction, AgentRefusal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import type { WorkbenchAnswer } from "./contract/index.ts";
import type { MalformedPart } from "./refusal-line.ts";
import { HOST_REFUSED_EXIT, malformedLine, refusalLine } from "./refusal-line.ts";

/** What a host command prints and the exit code it returns. */
export type HostResult = WorkbenchAnswer;

/** Why the host refused a host command. */
export type HostRefusal =
  | { readonly cause: "agent"; readonly refusal: AgentRefusal; readonly action: AgentAction }
  | { readonly cause: "not-loaded" }
  | { readonly cause: "host-fault" }
  | { readonly cause: "malformed"; readonly part: MalformedPart };

// What the model does next: only a grant is the user's to give, and a switch that is off is no step of the model's. The
// user gives a grant in the Den's Settings, never by a reply to a question, so the model names the missing grant and
// stops; asking would leave it refused again after the answer.
const AGENT_NEXT: Record<AgentRefusal, string> = {
  "not-granted": "stop and tell your user which grant is missing; they give it in the Den's Settings, and a reply to a question does not give it",
  "instance-off": "stop and tell your user",
  "owner-disabled": "stop and tell your user",
  "agent-disabled": "stop and tell your user",
};

/** The line a refused host command prints on stderr. */
export function hostRefusalText(command: string, refusal: HostRefusal): string {
  switch (refusal.cause) {
    case "agent":
      return refusalLine(command, agentRefusalLabel(refusal.refusal, refusal.action), AGENT_NEXT[refusal.refusal]);
    case "not-loaded":
      return refusalLine(command, "not loaded yet", "your next run loads it");
    case "host-fault":
      return refusalLine(command, "the command failed on the host", "do not retry it; tell your user");
    case "malformed":
      return malformedLine(command, refusal.part);
  }
}

/** A refused host command's answer: nothing on stdout, the refusal line, and {@link HOST_REFUSED_EXIT}. */
export function refusedAnswer(command: string, refusal: HostRefusal): HostResult {
  return { stdout: "", stderr: hostRefusalText(command, refusal), exitCode: HOST_REFUSED_EXIT };
}
