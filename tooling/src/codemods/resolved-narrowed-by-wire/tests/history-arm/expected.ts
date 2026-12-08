const req = {
  connection,
  signal,
  params: {},
  systemPrompt: { static: "", dynamic: "" },
  history: [],
};
const inline = { connection, systemPrompt, history };
const short = { signal, connection, systemPrompt, history };
