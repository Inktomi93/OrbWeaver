const route = { api: "responses", path: "/v1" };
const spread = { ...common, api: "anthropic-messages", ...hosted };
const promptOnly = { api: "agent-sdk", prompt: "no system prompt here" };
const shortRoute = { api, path };
