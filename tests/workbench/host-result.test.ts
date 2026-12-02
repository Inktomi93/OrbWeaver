// @subject packages/workbench/src/host-result.ts
// @subject packages/workbench/src/refusal-line.ts
// Every host refusal the model can meet gives a reason and a next step, and no two causes give the same reason, read
// off the rendered line by its own separators. The table is typed over the whole refusal union, so a new cause, grant
// refusal or malformed part fails `tsc` here until it has a case.
import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import type { AgentRefusal } from "@orb/contracts/identity";
import { expect, test } from "@orb/testkit/node";
import { HOST_COMMAND_ACTION } from "#workbench/commands.ts";
import type { HostRefusal } from "#workbench/host-result.ts";
import { hostRefusalText, refusedAnswer } from "#workbench/host-result.ts";
import type { MalformedPart } from "#workbench/refusal-line.ts";
import { HOST_REFUSAL_FIELD_SEPARATOR, HOST_REFUSAL_MARK, HOST_REFUSAL_NEXT_SEPARATOR, HOST_REFUSED_EXIT } from "#workbench/refusal-line.ts";

const AGENT_REFUSALS = {
  "not-granted": "not-granted",
  "instance-off": "instance-off",
  "owner-disabled": "owner-disabled",
  "agent-disabled": "agent-disabled",
} as const satisfies { readonly [Refusal in AgentRefusal]: Refusal };

const MALFORMED_PARTS = { args: "args", request: "request", size: "size" } as const satisfies { readonly [Part in MalformedPart]: Part };

const CASES = {
  agent: Object.values(AGENT_REFUSALS).map((refusal) => ({ cause: "agent", refusal, action: HOST_COMMAND_ACTION.logs }) as const),
  "not-loaded": [{ cause: "not-loaded" }],
  "host-fault": [{ cause: "host-fault" }],
  malformed: Object.values(MALFORMED_PARTS).map((part) => ({ cause: "malformed", part }) as const),
} as const satisfies { readonly [Cause in HostRefusal["cause"]]: readonly Extract<HostRefusal, { readonly cause: Cause }>[] };

const COMMAND = "logs";

// The line's two parts after the command and the mark; the reason ends at the first next separator.
function partsOf(line: string): { readonly reason: string; readonly next: string } {
  const head = `${COMMAND}${HOST_REFUSAL_FIELD_SEPARATOR}${HOST_REFUSAL_MARK}${HOST_REFUSAL_FIELD_SEPARATOR}`;
  expect(line.startsWith(head)).toBe(true);
  expect(line.endsWith("\n")).toBe(true);
  const body = line.slice(head.length, -1);
  const cut = body.indexOf(HOST_REFUSAL_NEXT_SEPARATOR);
  expect(cut).toBeGreaterThanOrEqual(0);
  return { reason: body.slice(0, cut), next: body.slice(cut + HOST_REFUSAL_NEXT_SEPARATOR.length) };
}

test("every host refusal gives a reason and a next step, and no two give the same reason", () => {
  const refusals = Object.values(CASES).flat();
  const reasons = refusals.map((refusal) => {
    const { reason, next } = partsOf(hostRefusalText(COMMAND, refusal));
    expect(reason, JSON.stringify(refusal)).not.toBe("");
    expect(next, JSON.stringify(refusal)).not.toBe("");
    return reason;
  });
  expect(new Set(reasons).size).toBe(refusals.length);
});

test("a missing grant never sends the model to the ask tool, because a reply to a question gives no grant", () => {
  const { next } = partsOf(hostRefusalText(COMMAND, { cause: "agent", refusal: AGENT_REFUSALS["not-granted"], action: HOST_COMMAND_ACTION.logs }));
  expect(next).not.toContain(BUDDY_ASK_TOOL);
  // Positive control: the next step still says what to do.
  expect(next).not.toBe("");
});

test("a refused answer prints nothing on stdout and ends at the refusal exit", () => {
  const refusal = { cause: "host-fault" } as const;
  expect(refusedAnswer(COMMAND, refusal)).toStrictEqual({
    stdout: "",
    stderr: hostRefusalText(COMMAND, refusal),
    exitCode: HOST_REFUSED_EXIT,
  });
});
