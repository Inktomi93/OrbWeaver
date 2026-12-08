// An agent's connection draft carries no field a key can ride in: every create-door field the draft leaves out is
// refused by name, a key nested anywhere is refused by the deep-strict parse, and a drafted base URL holds no user
// name, password, query, fragment or look-alike host. The fields the draft does carry parse as the door parses them.
import type { ConnectionDraft } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, connectionDraftSchema, connectionFieldsSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { z } from "zod";

const CANARY_KEY = "key-draft-canary-0f3c";

// Every create-door field the draft leaves out, each with a value the door itself accepts. A new door field fails tsc
// here until it is either draftable or listed.
const DOOR_ONLY_VALUES = {
  credentialId: null,
  transport: { headers: { authorization: `Bearer ${CANARY_KEY}` } },
  modelCheck: "listed",
  allowBackground: true,
  promptCache: null,
} as const satisfies Record<Exclude<keyof z.infer<typeof connectionFieldsSchema>, keyof ConnectionDraft>, unknown>;

const DRAFT = {
  label: "Home vLLM",
  providerId: CUSTOM_OPENAI_PROVIDER_ID,
  baseUrl: "http://127.0.0.1:8000/v1",
  model: "qwen3.8-27b",
  api: "auto",
  declared: { kind: "generation", server: { detectServer: false } },
} as const;

test("a draft parses its own fields, and the door's other fields are refused by name", () => {
  expect(connectionDraftSchema.parse(DRAFT)).toEqual(DRAFT);
  for (const [field, value] of Object.entries(DOOR_ONLY_VALUES)) {
    // The door takes the field, so the draft's refusal is the draft's own rule.
    expect(connectionFieldsSchema.safeParse({ ...DRAFT, credentialId: null, [field]: value }).success, `door takes ${field}`).toBe(true);
    const refused = connectionDraftSchema.safeParse({ ...DRAFT, [field]: value });
    expect(refused.success, field).toBe(false);
    expect(JSON.stringify(refused.error?.issues), field).not.toContain(CANARY_KEY);
  }
});

test("a key in a field the draft does not name is refused, at the top and nested", () => {
  const cases = [
    { ...DRAFT, apiKey: CANARY_KEY },
    { ...DRAFT, declared: { ...DRAFT.declared, apiKey: CANARY_KEY } },
    // A route's body fields and body pair are the door's alone: a draft that names them is refused, not stripped.
    {
      ...DRAFT,
      declared: { ...DRAFT.declared, routes: [{ route: { wire: "openai-compat", api: "chat-completions", path: null }, extras: { ["api_key"]: CANARY_KEY } }] },
    },
    {
      ...DRAFT,
      declared: {
        ...DRAFT.declared,
        routes: [{ route: { wire: "openai-compat", api: "chat-completions", path: null }, transport: { includeBody: { ["api_key"]: CANARY_KEY } } }],
      },
    },
    {
      ...DRAFT,
      declared: {
        ...DRAFT.declared,
        server: { detectServer: false },
        routes: [
          { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { authorization: CANARY_KEY } },
          { route: { wire: "openai-compat", api: null, path: null }, features: { authorization: CANARY_KEY } },
        ],
      },
    },
  ];
  for (const draft of cases) {
    const parsed = connectionDraftSchema.safeParse(draft);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).not.toContain(CANARY_KEY);
  }
});

test("a drafted base URL is a plain ASCII http(s) URL with no place for a key", () => {
  const admitted = ["http://127.0.0.1:8000/v1", "https://gpu.example.net/openai/v1", "https://xn--pi-7ld.example.net/v1"];
  for (const baseUrl of admitted) {
    expect(connectionDraftSchema.safeParse({ ...DRAFT, baseUrl }).success, baseUrl).toBe(true);
  }
  const refused = [
    `https://user:${CANARY_KEY}@gpu.example.net/v1`,
    `https://${CANARY_KEY}@gpu.example.net/v1`,
    `https://:${CANARY_KEY}@gpu.example.net/v1`,
    `https://gpu.example.net/v1?key=${CANARY_KEY}`,
    `https://gpu.example.net/v1#${CANARY_KEY}`,
    // U+0430, the Cyrillic small a, in place of the Latin "a": the card would show a host that reads as another.
    `https://${String.fromCodePoint(0x4_30)}pi.example.net/v1`,
    "https://gpu.example.net/v1 ",
    "ftp://gpu.example.net/v1",
    "gpu.example.net/v1",
  ];
  for (const baseUrl of refused) {
    const parsed = connectionDraftSchema.safeParse({ ...DRAFT, baseUrl });
    expect(parsed.success, baseUrl).toBe(false);
    expect(
      parsed.error?.issues.map((issue) => issue.path.join(".")),
      baseUrl,
    ).toEqual(["baseUrl"]);
  }
  // The door itself takes such a URL, so the refusal is the draft's.
  expect(connectionFieldsSchema.safeParse({ ...DRAFT, credentialId: null, baseUrl: refused[0] }).success).toBe(true);
});
