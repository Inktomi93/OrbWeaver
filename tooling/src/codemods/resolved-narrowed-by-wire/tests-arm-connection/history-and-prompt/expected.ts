import { openAiServer, transcriptConnection, sessionConnection } from "@orb/testkit/node/helpers";

await executor.runChatTurn({
  signal,
  connection: transcriptConnection(connection),
  params: {},
  systemPrompt,
  history: [],
});
await executor.runChatTurn({ connection: sessionConnection(await sdkConnection(root)), systemPrompt, prompt: "hi" });
