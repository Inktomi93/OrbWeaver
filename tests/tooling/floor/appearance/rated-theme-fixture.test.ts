import type { Server } from "node:http";
import { createServer } from "node:http";
import { expect, test } from "@orb/testkit/tooling";
import { afterEach, beforeEach } from "vitest";
import { z } from "zod";
import { provisionRatedStageThemes } from "../../../../tooling/src/floor/appearance/rated-theme-fixture.ts";
import { listeningAddress } from "../../_server-address.ts";

interface StoredTheme {
  readonly id: string;
  readonly name: string;
  readonly override: { readonly background: string };
  readonly css: string | null;
  readonly isSeed: false;
}

/** The request body the stub procedures read: a create names the theme, a removal names the id. */
const requestInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  override: z.object({ background: z.string().optional() }).optional(),
  css: z.string().optional(),
});

let server: Server;
let baseUrl = "";
let nextId = 1;
let mutations = 0;
let ignoreRemovals = false;
let failNextPostCreateList = false;
const themes = new Map<string, StoredTheme>();

function envelope(data: unknown): string {
  return JSON.stringify({ result: { data } });
}

beforeEach(async () => {
  nextId = 1;
  mutations = 0;
  ignoreRemovals = false;
  failNextPostCreateList = false;
  themes.clear();
  server = createServer((request, response) => {
    const procedure = request.url?.split("/").at(-1) ?? "";
    if (request.method === "GET" && procedure === "settings.listThemes") {
      if (failNextPostCreateList && mutations >= 2) {
        failNextPostCreateList = false;
        response.writeHead(500, { "content-type": "text/plain" });
        response.end("planted post-create list failure");
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(envelope([...themes.values()]));
      return;
    }
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      const input = requestInputSchema.parse(JSON.parse(body));
      mutations += 1;
      if (procedure === "settings.createTheme") {
        const id = `theme_fixture_${String(nextId).padStart(2, "0")}`;
        nextId += 1;
        const theme: StoredTheme = {
          id,
          name: input.name ?? "",
          override: { background: input.override?.background ?? "" },
          css: input.css ?? null,
          isSeed: false,
        };
        themes.set(id, theme);
        response.writeHead(200, { "content-type": "application/json" });
        response.end(envelope(theme));
        return;
      }
      if (procedure === "settings.removeTheme") {
        if (!ignoreRemovals && input.id !== undefined) {
          themes.delete(input.id);
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(envelope(null));
        return;
      }
      response.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${listeningAddress(server).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("shared-base mode never mutates an account", async () => {
  await expect(provisionRatedStageThemes(baseUrl, false)).resolves.toBeNull();
  expect(mutations).toBe(0);
});

test("an isolated stage provisions both rated custom polarities and removes the exact ids, leaving a foreign theme", async () => {
  const foreign: StoredTheme = { id: "theme_foreign_01", name: "Foreign", override: { background: "#123456" }, css: ".foreign {}", isSeed: false };
  themes.set(foreign.id, foreign);
  const fixture = await provisionRatedStageThemes(baseUrl, true);
  expect(fixture).not.toBeNull();
  expect(fixture?.entries.map((entry) => [entry.polarity, entry.hasCustomCss])).toEqual([
    ["light", true],
    ["dark", true],
  ]);
  expect(themes.size).toBe(3);

  await fixture?.cleanup();
  expect([...themes.values()]).toEqual([foreign]);
  expect(mutations).toBe(4);
});

test("cleanup fails loud when the server claims removal without deleting the rows", async () => {
  const fixture = await provisionRatedStageThemes(baseUrl, true);
  ignoreRemovals = true;
  await expect(fixture?.cleanup()).rejects.toThrow("INSTRUMENT ERROR: rated theme cleanup left");
  expect(themes.size).toBe(2);
});

test("a post-create catalog read failure removes both exact minted rows", async () => {
  failNextPostCreateList = true;

  await expect(provisionRatedStageThemes(baseUrl, true)).rejects.toThrow("settings.listThemes failed");
  expect(themes.size).toBe(0);
  expect(mutations).toBe(4);
});

test("a post-create failure preserves both the primary and cleanup failures", async () => {
  failNextPostCreateList = true;
  ignoreRemovals = true;

  await expect(provisionRatedStageThemes(baseUrl, true)).rejects.toMatchObject({
    message: "INSTRUMENT ERROR: rated theme provisioning and exact cleanup both failed",
    errors: [
      expect.objectContaining({ message: expect.stringContaining("settings.listThemes failed") }),
      expect.objectContaining({ message: expect.stringContaining("rated theme cleanup left") }),
    ],
  });
  expect(themes.size).toBe(2);
  expect(mutations).toBe(4);
});
