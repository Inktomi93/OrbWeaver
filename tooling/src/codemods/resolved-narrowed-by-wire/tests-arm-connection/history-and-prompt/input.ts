import { openAiServer } from "@orb/testkit/node/helpers";

await executor.runChatTurn({
  signal,
  connection,
  params: {},
  systemPrompt,
  history: [],
});
await executor.runChatTurn({ connection: await sdkConnection(root), systemPrompt, prompt: "hi" });
