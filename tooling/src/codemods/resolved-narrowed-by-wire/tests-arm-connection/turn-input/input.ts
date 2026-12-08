import { transcriptConnection } from "@orb/testkit/node/helpers";

const turn = await executor.runChatTurn(toChatRequest({ connection, systemPrompt, history }));
const wrapped = chatRequest({ connection: transcriptConnection(connection), systemPrompt, history });
const forced = toForcedToolRoundRequest({ connection: transcriptConnection(await resolve(root)), systemPrompt, history });
const input: ChatTurnInput = { connection: transcriptConnection(connection), systemPrompt, history };
