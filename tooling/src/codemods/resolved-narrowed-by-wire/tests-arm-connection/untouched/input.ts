import { transcriptConnection } from "@orb/testkit/node/helpers";

const done = { connection: transcriptConnection(connection), systemPrompt, history };
const embed = { connection, input: "x" };
const noSystem = { connection, history };
