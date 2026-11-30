// What a host command answers the bash child, and the one shape a refusal takes: the refused command, why, and what
// the model does next, so it never retries a refusal it cannot fix. A refusal names a grant or a part of the request,
// never a value the request carried, so no path or secret the script wrote is echoed back.

import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import type { AgentAction, AgentRefusal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import type { WorkbenchAnswer } from "./contract/index.ts";

/** What a host command prints and the exit code it returns. */
export type HostResult = WorkbenchAnswer;

/** The exit code of a host command the host refused to run: a missing grant, or a malformed request. */
export const HOST_REFUSED_EXIT = 126;

/** The part of a host command request the host could not read. `args` is the script's to fix; `request` is a part an
 *  honest child always sends, so only a forged one lacks it. */
const MALFORMED_PARTS = ["args", "request"] as const;
export type MalformedPart = (typeof MALFORMED_PARTS)[number];

/** Why the host refused a host command. */
export type HostRefusal =
  | { readonly cause: "agent"; readonly refusal: AgentRefusal; readonly action: AgentAction }
  | { readonly cause: "not-loaded" }
  | { readonly cause: "host-fault" }
  | { readonly cause: "malformed"; readonly part: MalformedPart };

const MALFORMED_REASON: Record<MalformedPart, string> = {
  args: "its arguments do not fit its usage",
  request: "the request came without its script or files",
};

// What the model does next: only a grant is the user's to give, and a switch that is off is no step of the model's.
const AGENT_NEXT: Record<AgentRefusal, string> = {
  "not-granted": `ask your user for it with ${BUDDY_ASK_TOOL}`,
  "instance-off": "stop and tell your user",
  "owner-disabled": "stop and tell your user",
  "agent-disabled": "stop and tell your user",
};

function reasonAndNext(refusal: HostRefusal): readonly [reason: string, next: string] {
  switch (refusal.cause) {
    case "agent":
      return [agentRefusalLabel(refusal.refusal, refusal.action), AGENT_NEXT[refusal.refusal]];
    case "not-loaded":
      return ["not loaded yet", "your next run loads it"];
    case "host-fault":
      return ["the command failed on the host", "do not retry it; tell your user"];
    case "malformed":
      return [MALFORMED_REASON[refusal.part], "fix it and run it again"];
  }
}

/** The line a refused host command prints on stderr. */
export function hostRefusalText(command: string, refusal: HostRefusal): string {
  const [reason, next] = reasonAndNext(refusal);
  return `${command}: refused: ${reason}; ${next}\n`;
}

/** A refused host command's answer: nothing on stdout, the refusal line, and {@link HOST_REFUSED_EXIT}. */
export function refusedAnswer(command: string, refusal: HostRefusal): HostResult {
  return { stdout: "", stderr: hostRefusalText(command, refusal), exitCode: HOST_REFUSED_EXIT };
}
