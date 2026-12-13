import { readFileSync } from "node:fs";
import { readdir, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import type { AgentSdkSessionId } from "@orb/inference";
import { z } from "zod";

export { readSdkProcessInput } from "./sdk-process.ts";

// Each record keeps the fields the native Query wrote beyond the ones read here, because a stand-in mirrors a user record
// into its transcript whole.
const sdkUserInputSchema = z.looseObject({
  type: z.literal("user"),
  message: z.looseObject({ content: z.union([z.string(), z.array(z.looseObject({ type: z.string(), text: z.string().optional() }))]) }),
});
const sdkControlRequestSchema = z.looseObject({
  type: z.literal("control_request"),
  ["request_id"]: z.string(),
  request: z.looseObject({ subtype: z.string() }),
});
const sdkControlResponseSchema = z.looseObject({ type: z.literal("control_response") });
const sdkStdinMessageSchema = z.discriminatedUnion("type", [sdkUserInputSchema, sdkControlRequestSchema, sdkControlResponseSchema]);

/** The user record the native Query writes to the physical executable's stdin. */
export type SdkUserInput = z.infer<typeof sdkUserInputSchema>;

/** A record the native Query writes to the physical executable's stdin. */
export type SdkStdinMessage = z.infer<typeof sdkStdinMessageSchema>;

/** A scripted stdout record; the native Query owns decoding it. */
export type SdkOutputFrame = Readonly<Record<string, unknown>> & { readonly type: string };

/** Decode one stdin line from the native Query; a record of a kind no stand-in answers is refused here. */
export function parseSdkStdinMessage(line: string): SdkStdinMessage {
  return sdkStdinMessageSchema.parse(JSON.parse(line));
}

/** The prompt text of a user record; a non-text block contributes an empty line part. */
export function sdkUserPromptText(message: SdkUserInput): string {
  const content = message.message.content;
  return typeof content === "string" ? content : content.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("\n");
}

/** Inspect only the actual query-owned materialized resume; no fixture chooses a project key or seed identity. */
export async function readSdkResumeTranscript(runtime: unknown, sessionId: AgentSdkSessionId): Promise<{ file: string; frames: unknown[] }> {
  if (typeof runtime !== "string") {
    throw new Error("native history inspection received no captured runtime");
  }
  const canonicalRuntime = await realpath(runtime);
  if (dirname(canonicalRuntime) !== (await realpath(tmpdir())) || !basename(canonicalRuntime).startsWith("claude-resume-")) {
    throw new Error("native history inspection refuses a runtime outside its query-owned resume temporary directory");
  }
  const projectsPath = join(canonicalRuntime, "projects");
  const projects = (await readdir(projectsPath, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  const [project] = projects;
  if (projects.length !== 1 || project === undefined) {
    throw new Error("the actual native seed import did not materialize exactly one project");
  }
  const projectPath = await realpath(join(projectsPath, project.name));
  const transcriptPath = await realpath(join(projectPath, `${sessionId}.jsonl`));
  if (dirname(projectPath) !== projectsPath || dirname(transcriptPath) !== projectPath) {
    throw new Error("native history inspection refuses a transcript outside the imported project");
  }
  const frames = (await readFile(transcriptPath, "utf8"))
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
  return { file: transcriptPath, frames };
}

// The plugins this fake runtime has loaded, as the real one lists them: each `--plugin-dir=<path>` it was started with
// whose manifest it can read. A directory deleted before the start loads nothing.
const PLUGIN_DIR_ARG = "--plugin-dir=";

function loadedPlugins(): { readonly name: string; readonly path: string }[] {
  return process.argv.flatMap((argument) => {
    if (!argument.startsWith(PLUGIN_DIR_ARG)) {
      return [];
    }
    const path = argument.slice(PLUGIN_DIR_ARG.length);
    try {
      const manifest: unknown = JSON.parse(readFileSync(join(path, ".claude-plugin", "plugin.json"), "utf8"));
      return typeof manifest === "object" && manifest !== null && "name" in manifest && typeof manifest.name === "string"
        ? [{ name: manifest.name, path }]
        : [];
    } catch {
      return [];
    }
  });
}

/** The runtime's answer to a `reload_plugins` control request: the plugins this process was started with that it could read. */
export function reloadPluginsResponse(): Record<string, unknown> {
  return { commands: [], agents: [], plugins: loadedPlugins(), mcpServers: [], ["error_count"]: 0 };
}

/** Answer only the native control requests used by controlled physical subprocess scripts. */
export function writeSdkControlReply(message: SdkStdinMessage): boolean {
  if (message.type !== "control_request") {
    return false;
  }
  let response: Record<string, unknown>;
  switch (message.request.subtype) {
    case "initialize":
      response = { commands: [], agents: [], ["output_style"]: "default", ["available_output_styles"]: [], models: [], account: {}, ["hooks_applied"]: true };
      break;
    case "interrupt":
      response = {};
      break;
    case "reload_plugins":
      response = reloadPluginsResponse();
      break;
    case "get_context_usage":
      response = {
        categories: [],
        totalTokens: 2,
        maxTokens: 8192,
        rawMaxTokens: 8192,
        percentage: (2 / 8192) * 100,
        gridRows: [],
        model: "sdk-lifetime-model",
        memoryFiles: [],
        mcpTools: [],
        agents: [],
        isAutoCompactEnabled: false,
      };
      break;
    default:
      return false;
  }
  process.stdout.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", ["request_id"]: message.request_id, response } })}\n`);
  return true;
}
