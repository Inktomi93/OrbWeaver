// orb-board's server part: the doc CLI's board as tool calls and as the pane's data source. Every read and write is
// one `node tooling/src/doc/cli.ts` run in the calling session's checkout, and the CLI's refusal reaches the model as
// the call's error, word for word.
//
// Lanes never change the board: a write tool's call from a child session is refused at execution. OpenCode's session
// `tools` snapshot for a request does not carry plugin-registered tools, so there is nothing to delete there; the
// refusal is the enforcement, and the model reads it and continues.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Plugin } from "@opencode/plugin";
import type { Doc, Ran } from "./core.ts";
import { paneData, serve } from "./core.ts";
import type { BoardToolInputs, BoardToolName, PaneData } from "./inputs.ts";
import { Board } from "./rpc.ts";
import { effectiveName, TOOLS, WRITE_NAMES } from "./specs.ts";

const CLI = "tooling/src/doc/cli.ts";
// A landing runs git and the docs check over the whole tree.
const CLI_TIMEOUT_MS = 180_000;
const CLI_MAX_BUFFER = 16_777_216; // 16 MiB: a search --json carries the whole board.
const WORK = "docs/work";
const LANE_REFUSAL = "orb-board: lanes do not change the board. Put the item text or the transition in your report; the orchestrator writes it.";

interface Executed {
  code: number;
  stdout: string;
  stderr: string;
}

interface RunOptions {
  cwd: string;
  signal?: AbortSignal;
  stdin?: string;
}

function run(file: string, args: readonly string[], options: RunOptions): Promise<Executed> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      [...args],
      {
        cwd: options.cwd,
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: CLI_MAX_BUFFER,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (err, stdout, stderr) => {
        const code = (err as { code?: unknown } | null)?.code;
        if (err !== null && typeof code !== "number") {
          reject(new Error(`${file} ${args[0] ?? ""}: ${err.message}`));
          return;
        }
        resolve({ code: typeof code === "number" ? code : 0, stdout, stderr });
      },
    );
    if (options.stdin !== undefined) {
      child.stdin?.end(options.stdin);
    }
  });
}

interface SessionInfoLike {
  location: { directory: string };
  parentID?: string;
}

interface SessionApi {
  session: { get: (input: { sessionID: string }) => Promise<SessionInfoLike> };
}

/** The checkout the session works in: the board a `pnpm doc` typed there would read and write. */
async function checkout(ctx: SessionApi, sessionID: string): Promise<string> {
  const session = await ctx.session.get({ sessionID });
  const cwd = session.location.directory;
  const top = await run("git", ["rev-parse", "--show-toplevel"], { cwd });
  if (top.code !== 0) {
    throw new Error(`${cwd} is not inside a git checkout: ${top.stderr.trim()}`);
  }
  return top.stdout.trim();
}

function docAt(root: string, signal?: AbortSignal): Doc {
  return {
    async run(argv, stdin): Promise<Ran> {
      const out = await run("node", [join(root, CLI), ...argv], { cwd: root, signal, stdin });
      const text = [out.stdout, out.stderr]
        .map((part) => part.trimEnd())
        .filter((part) => part !== "")
        .join("\n");
      return { ok: out.code === 0, text: text === "" ? `pnpm doc ${argv[0] ?? ""} exited ${out.code} and printed nothing` : text };
    },
    read: (path) => readFile(join(root, path), "utf8"),
    async signature(): Promise<string> {
      const names = await readdir(join(root, WORK));
      const entries = await Promise.all(
        names.map(async (name) => {
          const info = await stat(join(root, WORK, name));
          return `${name}:${info.mtimeMs}`;
        }),
      );
      // A digest, not the listing: the pane carries this in every poll, and the listing is tens of kilobytes.
      const hash = createHash("sha1");
      for (const entry of entries.sort()) {
        hash.update(entry).update("\n");
      }
      return hash.digest("hex");
    },
  };
}

/** A session with a parent is a lane's child; the orchestrator keeps the board. */
async function isLane(ctx: SessionApi, sessionID: string): Promise<boolean> {
  const session = await ctx.session.get({ sessionID });
  return session.parentID !== undefined;
}

export default Plugin.define({
  id: "orb-board",
  async setup(ctx) {
    const help = await docAt(ctx.location.directory)
      .run(["help"])
      .catch((err: Error): Ran => ({ ok: false, text: err.message }));
    const usage = help.ok
      ? `\n\nThe doc CLI's usage (pnpm doc help); the tool maps its fields onto these flags:\n${help.text}`
      : `\n\n(pnpm doc help failed: ${help.text})`;

    await ctx.tool.transform((editor) => {
      editor.namespace({ name: "board", description: "The orbweaver work board: items, views, stats and landings." });
      editor.namespace({ name: "plan", description: "Plan designs under docs/plans/: mint, edit and move one." });
      editor.namespace({ name: "doc", description: "The rest of the docs system: usage, due reviews, indexing, formatting, removal and new ADR/law docs." });
      for (const spec of TOOLS) {
        const name = effectiveName(spec);
        editor.add({
          name: spec.name,
          description: spec.write ? `${spec.description}${usage}` : spec.description,
          input: spec.input,
          options: { namespace: spec.namespace, codemode: true },
          execute: async (input, context) => {
            const root = await checkout(ctx, context.sessionID);
            const result = await serve(docAt(root, context.signal), name as BoardToolName, input as BoardToolInputs[BoardToolName]);
            if ("deny" in result) {
              throw new Error(result.deny);
            }
            return { content: result.result, metadata: { tool: name } };
          },
        });
      }
    });

    await ctx.tool.hook("execute.before", async (event) => {
      if (WRITE_NAMES.has(event.tool) && (await isLane(ctx, event.sessionID))) {
        throw new Error(LANE_REFUSAL);
      }
    });

    await ctx.rpc.register(Board, {
      pane: async (input, call): Promise<PaneData> => {
        const request = input as {
          sessionID: string;
          plan: string | null;
          status: string | null;
          lane: string | null;
          view: "board" | "stats" | "next";
          knownSignature: string | null;
        };
        const root = await checkout(ctx, request.sessionID);
        return paneData(docAt(root, call.signal), request, request.knownSignature);
      },
    });
  },
});
