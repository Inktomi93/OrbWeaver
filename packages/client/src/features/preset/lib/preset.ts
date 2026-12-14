import type { PromptPipelineStep } from "@orb/contracts/preset";
import { ASSEMBLE_POST_PROCESS_ORDER, RECEIVE_POST_PROCESS_ORDER } from "@orb/contracts/preset";

/** A step's STABLE identity — the key a total label map is keyed by and the token an order pin compares.
 *  Never a rendered string (the copy is the client's), and never an index (the index IS the drift). */
export function pipelineStepKey(step: PromptPipelineStep): string {
  if (step.kind === "regex") {
    return `regex:${step.pass}:${step.targets.join("+")}`;
  }
  if (step.kind === "post-process") {
    return `post-process:${step.flag}`;
  }
  return step.kind;
}

/** THE PROMPT-SIDE LANE. The save pass rewrites the draft before it is persisted, the prompt pass rewrites each
 *  world-info entry as it is rendered, the ASSEMBLE collapse runs on the joined system halves at the end of BUILD,
 *  and only then does the prompt pass rewrite the assembled transcript on its way to the wire, the stage whose
 *  output never becomes canon. */
export const PROMPT_LANE_STEPS: readonly PromptPipelineStep[] = [
  { kind: "regex", pass: "save", targets: ["USER_INPUT"] },
  { kind: "regex", pass: "prompt", targets: ["WORLD_INFO"] },
  ...ASSEMBLE_POST_PROCESS_ORDER.map((flag): PromptPipelineStep => ({ kind: "post-process", flag })),
  { kind: "regex", pass: "prompt", targets: ["USER_INPUT", "AI_OUTPUT"] },
];

/** THE REPLY-SIDE LANE, in the order `applyReceiveTransforms` runs it: the inline-reasoning demux, the save
 *  pass over the content, the post-process block, then the save pass over the demuxed reasoning, and last,
 *  client-side, the display pass, which changes what you read and never touches the wire. */
export const REPLY_LANE_STEPS: readonly PromptPipelineStep[] = [
  { kind: "native-reasoning" },
  { kind: "reasoning-parse" },
  { kind: "regex", pass: "save", targets: ["AI_OUTPUT"] },
  ...RECEIVE_POST_PROCESS_ORDER.map((flag): PromptPipelineStep => ({ kind: "post-process", flag })),
  { kind: "regex", pass: "save", targets: ["REASONING"] },
  { kind: "regex", pass: "display", targets: ["USER_INPUT", "AI_OUTPUT", "REASONING"] },
];
