// Finite raw model replies for the buddy builds the notification corpus sends; the buddy loop, its Worker, its limits
// and the notice each end raises stay production. A build's replies are spent in order, so the seeder sends its builds
// in the order below.

import { BUDDY_ASK_TOOL, BUDDY_TOOL_NAMES } from "@orb/contracts/buddy";
import { modelIdSchema } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { BUDDY_FAILED_CHECKS_MAX, LOOP_STEPS_MAX } from "../../../packages/server/src/domain/buddy/contract/loop.ts";
import type { CorpusProviderCompletion } from "./corpus-provider.ts";
import type { CorpusWireSpend } from "./corpus-wire-spend.ts";
import { refuseUnspentSteps } from "./corpus-wire-spend.ts";

export const CORPUS_BUDDY_MODEL = modelIdSchema.parse("corpus-buddy-v1");
export const CORPUS_BUDDY_LANDED_CUE = "Say hello to the orbital ledger.";
export const CORPUS_BUDDY_FAILED_CUE = "Count the ledger's witnesses.";
export const CORPUS_BUDDY_UNREACHABLE_CUE = "Weigh the ledger's coins.";
export const CORPUS_BUDDY_STEP_LIMIT_CUE = "Keep writing until the ledger ends.";
export const CORPUS_BUDDY_TRUNCATED_CUE = "Read the ledger until the ink runs out.";
export const CORPUS_BUDDY_CAPPED_CUE = "Echo the ledger's name.";
export const CORPUS_BUDDY_PROPOSAL_CUE = "Make me a ledger note.";
export const CORPUS_BUDDY_ASK_CUE = "Keep a note on the right ledger.";

const [BASH_TOOL, WRITE_TOOL] = BUDDY_TOOL_NAMES;
const USAGE = { promptTokens: 100, completionTokens: 10 } as const;

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const bash = (script: string): CorpusProviderCompletion => step([{ name: BASH_TOOL, args: { script } }]);
const writeFile = (path: string, content: string): CorpusProviderCompletion => step([{ name: WRITE_TOOL, args: { path, content } }]);
const reply = (text: string): CorpusProviderCompletion => step([], text);
const ask = (question: string): CorpusProviderCompletion => step([{ name: BUDDY_ASK_TOOL, args: { question } }]);
// The provider refusing the connection's credentials: a refusal no retry repeats, so the build spends one step on it.
const CREDENTIALS_REFUSED_STATUS = HTTP_STATUS.unauthorized;
const refused: CorpusProviderCompletion = { text: "", toolCalls: [], refusal: CREDENTIALS_REFUSED_STATUS };

// A plugin that asks for nothing, so approving it needs no consent beyond the plugin itself.
const LEDGER_NOTE_MANIFEST = JSON.stringify(
  pluginManifestSchema.parse({
    id: "ledger-note",
    name: "Ledger note",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Keeps a note beside the ledger.",
    capabilities: [],
  }),
);

interface BuildScript {
  readonly cue: string;
  readonly replies: readonly CorpusProviderCompletion[];
}

// The cap build spends no reply: the limit sits one token past what its session already spent, so the loop stops before
// its first step crosses it and no model call is made.
const BUILDS: readonly BuildScript[] = [
  { cue: CORPUS_BUDDY_LANDED_CUE, replies: [reply("Hello from the ledger.")] },
  {
    cue: CORPUS_BUDDY_FAILED_CUE,
    replies: [
      writeFile("main.ts", 'const witnesses: number = "three";\nexport { witnesses };\n'),
      ...Array.from({ length: BUDDY_FAILED_CHECKS_MAX }, () => bash("check")),
    ],
  },
  { cue: CORPUS_BUDDY_UNREACHABLE_CUE, replies: [refused] },
  {
    // The model never answers with a reply, so only the step ceiling ends this build.
    cue: CORPUS_BUDDY_STEP_LIMIT_CUE,
    replies: Array.from({ length: LOOP_STEPS_MAX }, () => writeFile("notes.md", "still going")),
  },
  {
    // No call and no text, and the terminal frame says the cap ran out: the step is a truncation, so the build ends on it.
    cue: CORPUS_BUDDY_TRUNCATED_CUE,
    replies: [{ text: "", toolCalls: [], finishReason: "length" }],
  },
  { cue: CORPUS_BUDDY_CAPPED_CUE, replies: [] },
  {
    cue: CORPUS_BUDDY_PROPOSAL_CUE,
    replies: [
      writeFile(PLUGIN_MANIFEST_ENTRY, LEDGER_NOTE_MANIFEST),
      writeFile(PLUGIN_MAIN_ENTRY, "// ledger note\n"),
      reply("I made a small ledger note. It asks for nothing."),
    ],
  },
  {
    cue: CORPUS_BUDDY_ASK_CUE,
    // The question holds its build open, so the seeder answers it and this is the step the answer resumes (D370).
    replies: [ask("Which ledger should the note keep?"), reply("The right ledger keeps it.")],
  },
];
const STEPS = BUILDS.flatMap(({ cue, replies }) => replies.map((completion) => ({ cue, completion })));

interface CorpusBuddyWire {
  readonly completion: (body: string) => CorpusProviderCompletion | undefined;
}

/** Finite replies for the corpus buddy builds. An `every-step` wire is owned with `using`. */
export function createCorpusBuddyWire(spend: "every-step"): CorpusBuddyWire & Disposable;
export function createCorpusBuddyWire(spend: "as-needed"): CorpusBuddyWire;
export function createCorpusBuddyWire(spend: CorpusWireSpend): CorpusBuddyWire & Disposable {
  let cursor = 0;
  return {
    [Symbol.dispose]: (): void => refuseUnspentSteps("buddy corpus wire", spend, STEPS.length - cursor),
    completion: (body): CorpusProviderCompletion | undefined => {
      if (!body.includes(`"model":${JSON.stringify(CORPUS_BUDDY_MODEL)}`)) {
        return undefined;
      }
      const next = STEPS[cursor];
      if (next === undefined || !body.includes(next.cue)) {
        throw new Error(`unscripted buddy corpus reply at physical step ${cursor}`);
      }
      cursor += 1;
      return next.completion;
    },
  };
}
