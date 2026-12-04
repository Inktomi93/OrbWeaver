// @subject packages/inference-next/src/backends/agent-sdk/turn-input.ts
// @subject packages/inference-next/src/backends/agent-sdk/terminal-tools.ts
// A tool's `inputExamples` reach the model on the agent-sdk wire. The wire mounts its tools as in-process MCP servers,
// which have no examples slot, so the examples ride the tool's description: the executable tools the caller offers and the
// terminal tools the runner declares alike.
import { expect, test } from "@orb/testkit/node";
import { mountedDescriptions, OFFERED, OFFERED_EXAMPLE, TERMINAL_EXAMPLE, TERMINAL_PLAIN, TERMINAL_WITH_EXAMPLES } from "./tool-input-examples.fixtures.ts";

test("an offered tool and a terminal tool both carry their input examples in the description the model reads", async () => {
  const described = await mountedDescriptions();
  expect(described.get(OFFERED.name), "the executable tool keeps its own words and carries the example").toMatch(
    new RegExp(`^${OFFERED.description}\\n\\nInput Examples:\\n.*${OFFERED_EXAMPLE}`, "u"),
  );
  expect(described.get(TERMINAL_WITH_EXAMPLES.name), "the terminal tool carries the example").toMatch(
    new RegExp(`^${TERMINAL_WITH_EXAMPLES.description}\\n\\nInput Examples:\\n.*${TERMINAL_EXAMPLE}`, "u"),
  );
  // Positive control: the probe really lists the mounted tools, and a tool that states no examples is left as written.
  expect(described.get(TERMINAL_PLAIN.name)).toBe(TERMINAL_PLAIN.description);
});
