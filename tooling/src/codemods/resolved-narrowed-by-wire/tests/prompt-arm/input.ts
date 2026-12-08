await executor.runChatTurn({
  connection,
  systemPrompt,
  api: "agent-sdk",
  prompt: "hi",
});
