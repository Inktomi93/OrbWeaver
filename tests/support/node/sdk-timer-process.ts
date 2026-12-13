// Native Query reads these external process bytes; this script owns no SDK session or decoder.
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { CLAUDE_OAUTH_TOKEN_ENV } from "@orb/contracts/preset";
import type { SdkOutputFrame } from "./sdk-process-control.ts";
import { parseSdkStdinMessage, readSdkProcessInput, sdkUserPromptText, writeSdkControlReply } from "./sdk-process-control.ts";

if (process.argv[2] === "late-diagnostic") {
  process.stderr.write("sdk-late-diagnostic: café complete\n", () => process.exit(0));
  await once(process, "exit");
}

if (process.argv[2] === "owned-descendant") {
  const work = setInterval(() => {
    // Simulate owned physical work until the controlling process releases this descendant.
  }, 1000);
  const release = once(process, "SIGUSR1");
  process.stderr.write(`sdk-owned:descendant:${process.pid}\n`);
  await release;
  clearInterval(work);
  process.exit(0);
}

let descendant: ChildProcess | undefined;
let descendantClosed: Promise<void> | undefined;
let observeNativeGrace = false;
process.on("SIGTERM", () => {
  if (descendant === undefined) {
    process.exit(0);
  } else if (observeNativeGrace) {
    process.stderr.write("sdk-owned:native-grace\n");
  }
});
// biome-ignore lint/style/noProcessEnv: this external executable consumes the actual prepared subprocess credential to prove split raw/JSON stderr scrubbing, not app configuration.
const token = process.env[CLAUDE_OAUTH_TOKEN_ENV];
if (token === undefined) {
  throw new Error("SDK timer fixture requires its actual prepared credential");
}
const { sdkSessionId: sessionId, frameId, lines } = await readSdkProcessInput();
function write(value: SdkOutputFrame): void {
  process.stdout.write(`${JSON.stringify({ ...value, uuid: frameId(value.type === "system" ? String(value["subtype"]) : value.type) })}\n`);
}

for await (const line of lines) {
  const message = parseSdkStdinMessage(line);
  if (writeSdkControlReply(message)) {
    continue;
  }
  if (message.type === "control_request") {
    throw new Error(`unscripted SDK control ${message.request.subtype}`);
  }
  if (message.type !== "user") {
    throw new Error(`unscripted SDK input ${message.type}`);
  }
  const prompt = sdkUserPromptText(message);
  if (prompt.includes("SDK_PRIVATE_STDOUT_PREFIX_EOF")) {
    await new Promise((resolve) => process.stdout.write(`private-stdout-prefix-safe-context: ${token.slice(0, 64)}`, resolve));
    process.exit(7);
  }
  if (prompt.includes("SDK_PRIVATE_STDOUT")) {
    if (!prompt.includes(token)) {
      throw new Error("private diagnostic projection changed the raw SDK user input");
    }
    await new Promise((resolve) => process.stdout.write(`private-stdout-safe-context: ${token} ${JSON.stringify(token).slice(1, -1)}\n`, resolve));
    process.exit(7);
  }
  if (prompt.includes("SDK_PREFIX_EOF")) {
    await new Promise((resolve) => process.stderr.write(`sdk-prefix-eof: ${token.slice(0, 64)}`, resolve));
    process.exit(7);
  }
  if (prompt.includes("SDK_SHAPED_DIAGNOSTIC:")) {
    const split = prompt.endsWith(":split");
    if (split) {
      const release = once(process, "SIGUSR2");
      process.stderr.write(`sdk-shaped-diagnostic:split: ${token.slice(0, 32)}`);
      await release;
      await new Promise((resolve) => process.stderr.write(`${token.slice(32)} complete\n`, resolve));
    } else {
      await new Promise((resolve) => process.stderr.write(`sdk-shaped-diagnostic:intact: ${token} complete\n`, resolve));
    }
    process.exit(7);
  }
  if (prompt.includes("SDK_ESCAPED_DIAGNOSTIC")) {
    // The key echoed with its first character as a JSON `\u` escape, the stream cut inside the escaped spelling.
    const escaped = `${String.fromCodePoint(0x5c)}u${(token.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}${token.slice(1)}`;
    const release = once(process, "SIGUSR2");
    process.stderr.write(`sdk-escaped-diagnostic: ${escaped.slice(0, 4)}`);
    await release;
    await new Promise((resolve) => process.stderr.write(`${escaped.slice(4)} complete\n`, resolve));
    process.exit(7);
  }
  if (prompt.includes("SDK_OVERLAP_DIAGNOSTIC")) {
    const release = once(process, "SIGUSR2");
    process.stderr.write(`sdk-overlap-diagnostic: ${token.repeat(63)}${token.slice(0, 8)}`);
    await release;
    await new Promise((resolve) => process.stderr.write(`${token.slice(8)} complete\n`, resolve));
    process.exit(7);
  }
  if (prompt.includes("SDK_LATE_DIAGNOSTIC")) {
    spawn(process.execPath, [fileURLToPath(import.meta.url), "late-diagnostic"], { stdio: ["ignore", "ignore", "inherit"] });
    process.exit(7);
  }
  observeNativeGrace = prompt.includes("SDK_DEFAULT_GRACE");
  if (prompt.includes("SDK_PRIVATE_GENERIC")) {
    await new Promise((resolve) => process.stderr.write(`sdk-diagnostic: café ${token} ${JSON.stringify(token).slice(1, -1)} complete\n`, resolve));
  }
  if (prompt.includes("SDK_OWNED_DESCENDANT")) {
    descendant = spawn(process.execPath, [fileURLToPath(import.meta.url), "owned-descendant"], { stdio: ["ignore", "ignore", "inherit"] });
    const owned = descendant;
    descendantClosed = new Promise<void>((resolve) =>
      owned.once("close", () => {
        process.stderr.write(`sdk-owned:descendant-exit:${owned.pid}\n`);
        resolve();
      }),
    );
  }
  if (prompt.includes("SDK_DIAGNOSTIC_CRASH")) {
    const escaped = JSON.stringify(token).slice(1, -1);
    process.stderr.write("x".repeat(6000));
    const heading = Buffer.from("sdk-diagnostic: café ");
    const split = heading.indexOf(Buffer.from("é")) + 1;
    process.stderr.write(heading.subarray(0, split));
    await setImmediate();
    process.stderr.write(heading.subarray(split));
    process.stderr.write(token.slice(0, 12));
    await setImmediate();
    process.stderr.write(`${token.slice(12)} ${escaped.slice(0, 12)}`);
    await setImmediate();
    await new Promise((resolve) => process.stderr.write(`${escaped.slice(12)} complete\n`, resolve));
    process.exit(7);
  }
  if (prompt.includes("SDK_HOLD_UNTIL_CANCEL")) {
    process.stderr.write("sdk-owned:holding\n");
    continue;
  }
  if (prompt.includes("SDK_NO_RESULT_FRAME")) {
    await new Promise((resolve) => process.stderr.write("sdk-no-result-tail: controlled stderr\n", resolve));
    // Stdout ends and the child exits without a result frame: the turn is truncated, and its stderr is the diagnosis.
    process.stdout.end();
    process.exit(0);
  }
  const common = { ["session_id"]: sessionId };
  write({
    ...common,
    type: "system",
    subtype: "init",
    apiKeySource: "none",
    ["claude_code_version"]: "controlled-physical-edge",
    cwd: process.cwd(),
    tools: [],
    ["mcp_servers"]: [],
    model: "sdk-lifetime-model",
    permissionMode: "default",
    ["slash_commands"]: [],
    ["output_style"]: "default",
    skills: [],
    plugins: [],
  });
  if (prompt.includes("SDK_CONCURRENT_CALLER_FAILURE")) {
    write({ ...common, type: "system", subtype: "status", status: "compacting" });
  }
  write({
    ...common,
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "settled native SDK reply" }], ["stop_reason"]: "end_turn" },
  });
  write({
    ...common,
    type: "result",
    subtype: "success",
    ["duration_ms"]: 1,
    ["duration_api_ms"]: 1,
    ["is_error"]: prompt.includes("SDK_PRIVATE_GENERIC"),
    ["num_turns"]: 1,
    result: prompt.includes("SDK_PRIVATE_GENERIC") ? `private-result-safe-context ${token}` : "settled native SDK reply",
    ["stop_reason"]: "end_turn",
    ["total_cost_usd"]: 0,
    usage: { ["input_tokens"]: 1, ["output_tokens"]: 1, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 },
    modelUsage: {},
    ["permission_denials"]: [],
  });
  if (prompt.includes("SDK_CONCURRENT_CALLER_FAILURE") || prompt.includes("SDK_PRIVATE_GENERIC")) {
    await new Promise((resolve) => process.stdout.write("", resolve));
    process.exit(7);
  }
}

process.stderr.write("sdk-owned:stdin-eof\n");
await descendantClosed;
