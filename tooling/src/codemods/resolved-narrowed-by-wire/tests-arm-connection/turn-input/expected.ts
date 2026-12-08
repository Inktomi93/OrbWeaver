import { transcriptConnection } from "@orb/testkit/node/helpers";

const turn = await executor.runChatTurn(toChatRequest({ connection, systemPrompt, history }));
const wrapped = chatRequest({ connection, systemPrompt, history });
const forced = toForcedToolRoundRequest({ connection: await resolve(root), systemPrompt, history });
const input: ChatTurnInput = { connection, systemPrompt, history };
