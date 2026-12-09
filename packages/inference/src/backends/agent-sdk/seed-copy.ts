// The words an agent-sdk session seed gives a history row the runtime cannot take as a native block: the label a row
// without a native frame announces itself with, the marker a dropped part leaves, and the stand-ins a frame uses where the
// wire refuses an empty body. Zero imports, so a suite reads the same copy the seed writes.

/** The turn label a history row announces itself with when it rides as a `user` frame it did not author. */
export const AGENT_ROW_LABEL_COPY = { user: "User", assistant: "Assistant", system: "System", tool: "Tool result" } as const;

/** What a non-text part leaves behind in a seed frame's text, by part type; a file names its own media kind. */
export const DROPPED_PART_COPY = {
  // The subprocess has no reasoning-replay channel, so a replayed thinking part cannot ride; a silent drop would tell
  // the model the turn had no reasoning, which is false about the transcript.
  reasoning: "[reasoning omitted]",
  "reasoning-file": "[reasoning omitted]",
  custom: "[provider content omitted]",
  "tool-call": "[tool call omitted]",
  "tool-result": "[tool result omitted]",
  "tool-approval-response": "[tool approval omitted]",
} as const;

export const DROPPED_FILE_COPY = "[file omitted]";

export const DROPPED_MEDIA_COPY = {
  image: "[image omitted]",
  video: "[video omitted]",
  audio: "[audio omitted]",
  file: DROPPED_FILE_COPY,
} as const;

/** The body of a tool result that returned nothing: the wire rejects an empty one, and a fabricated result would lie. */
export const EMPTY_TOOL_RESULT_COPY = "[no output]";

/** A session starts user-first, so a history that opens on the assistant gets this line before it. Host words in the
 *  bracket style of the other stand-ins here, naming no scene, since buddy and side-generation turns seed through it too. */
export const GREETING_USER_COPY = "[conversation start]";
