const req = {
  api: "chat-completions",
  connection,
  signal,
  params: {},
  systemPrompt: { static: "", dynamic: "" },
  history: [],
};
const inline = { api: "responses", connection, systemPrompt, history };
const short = { signal, api, connection, systemPrompt, history };
