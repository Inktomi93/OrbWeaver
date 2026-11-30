// A credential this box was never told is scrubbed by its shape before the text is stored, while the identifiers a code
// session is full of survive. The canaries are assembled from pieces so no literal in this file reads as a live key to
// a repository secret scanner.
// @subject packages/kit/src/secret-redaction/index.ts
import { redactSecretShapes, SECRET_SHAPE_MARKER } from "@orb/kit/secret-redaction";
import { expect, test } from "@orb/testkit/node";

const piece = (...parts: readonly string[]): string => parts.join("");
const MIXED = "Ab3x9QzK";
const mixedRun = (length: number): string => MIXED.repeat(Math.ceil(length / MIXED.length)).slice(0, length);

const PEM = piece("-----BEGIN ", "RSA PRIVATE KEY-----\n", `${mixedRun(64)}\n`, `${mixedRun(20)}==\n`, "-----END ", "RSA PRIVATE KEY-----");
const JWT = piece("eyJ", "hbGciOiJIUzI1NiJ9", ".eyJ", "zdWIiOiIxMjM0NTY3ODkwIn0", ".", "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV");

// One canary per shape, each replaced whole.
const CANARIES: Readonly<Record<string, string>> = {
  "an OpenAI key": piece("sk", "-proj-", mixedRun(48)),
  "an Anthropic key": piece("sk", "-ant-", "api03-", mixedRun(40)),
  "an OpenRouter key": piece("sk", "-or-", "v1-", "0123456789abcdef".repeat(4)),
  "an AWS access key": piece("AK", "IA", "Q3X7Z2MPL9WK4TRB"),
  "an AWS session key": piece("AS", "IA", "Q3X7Z2MPL9WK4TRB"),
  "a GitHub personal token": piece("gh", "p_", mixedRun(36)),
  "a GitHub OAuth token": piece("gh", "o_", mixedRun(36)),
  "a GitHub server token": piece("gh", "s_", mixedRun(36)),
  "a GitHub fine-grained token": piece("github", "_pat_", mixedRun(22), "_", mixedRun(59)),
  "a Slack token": piece("xo", "xb-", "1234567890-", "0987654321-", mixedRun(24)),
  "a Google key": piece("AI", "za", "Sy", mixedRun(33)),
  "a GitLab token": piece("gl", "pat-", mixedRun(20)),
  "a Hugging Face token": piece("hf", "_", mixedRun(34)),
  "a private-key block": PEM,
  "a JWT": JWT,
  "a bare long mixed token": mixedRun(40),
};

test.each(Object.entries(CANARIES))("%s is replaced by the marker", (_shape, canary) => {
  expect(redactSecretShapes(`before ${canary} after`)).toBe(`before ${SECRET_SHAPE_MARKER} after`);
});

test("a labelled value and a Bearer value lose the value and keep the label", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["password=hunter2", `password=${SECRET_SHAPE_MARKER}`],
    ["PASSWORD: correct-horse", `PASSWORD: ${SECRET_SHAPE_MARKER}`],
    ["secret = s3cretvalue", `secret = ${SECRET_SHAPE_MARKER}`],
    ["token: abcdefgh12", `token: ${SECRET_SHAPE_MARKER}`],
    ["api_key=deadbeefcafe", `api_key=${SECRET_SHAPE_MARKER}`],
    ['{"client_secret": "shortish99"}', `{"client_secret": "${SECRET_SHAPE_MARKER}"}`],
    ["x-api-key: livevalue01", `x-api-key: ${SECRET_SHAPE_MARKER}`],
    ["Authorization: Bearer abc.def-123456", `Authorization: Bearer ${SECRET_SHAPE_MARKER}`],
    [`Bearer ${JWT}`, `Bearer ${SECRET_SHAPE_MARKER}`],
  ];
  for (const [input, scrubbed] of cases) {
    expect(redactSecretShapes(input)).toBe(scrubbed);
  }
});

test("a private-key block with no END line is removed to the end of the text", () => {
  const cut = PEM.slice(0, PEM.indexOf("-----END"));
  expect(redactSecretShapes(`key:\n${cut}`)).toBe(`key:\n${SECRET_SHAPE_MARKER}`);
});

test("prose, identifiers and hashes survive unchanged", () => {
  const survivors = [
    "The secretary keeps the tokenizer config; a bearer of news reads it.",
    "max_tokens=4096 and token_limit: 50000 and token: 4096",
    "pip install sk-learn-is-not-the-package-name-here",
    "Pneumonoultramicroscopicsilicovolcanoconiosis is a word of forty-five letters",
    // A UUID is an id: its hyphens cut it into runs too short to read as a key.
    "row 123e4567-e89b-12d3-a456-426614174000 and 123E4567-E89B-12D3-A456-426614174000",
    // A commit or content hash is an identifier, in either letter case.
    "commit 3f786850e387550fdab836ed7e6dc881de23001b, sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "DIGEST E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855",
    "buddybranch_01h455vb4pex5vsknk084sn02q",
  ];
  for (const text of survivors) {
    expect(redactSecretShapes(text)).toBe(text);
  }
  // Control: the same length as the hex run but holding letters past `f` is a key.
  expect(redactSecretShapes("e3b0c44298fc1c149afbf4c8996fb924zzzz41e4")).toBe(SECRET_SHAPE_MARKER);
});

test("a second pass leaves scrubbed text as it is", () => {
  const once = redactSecretShapes(`password=hunter2 token: ${mixedRun(20)} ${Object.values(CANARIES).join(" ")}`);
  expect(once).not.toContain("hunter2");
  expect(redactSecretShapes(once)).toBe(once);
});

// The bound is the case timeout: every input is long enough that a pattern which rescans a run from each of its
// characters would run for minutes, while a linear scan takes milliseconds.
const ADVERSARIAL_LENGTH = 200_000;
const adversarial = (unit: string): string => unit.repeat(Math.ceil(ADVERSARIAL_LENGTH / unit.length));

test("an adversarial input finishes in linear time", { timeout: 5000 }, () => {
  const letters = adversarial("a");
  expect(redactSecretShapes(letters)).toBe(letters);
  // `eyJ-` and `eyJ_` hold the separators the bare-token shape stops at, so only the JWT shape can read their runs.
  for (const unit of [
    "eyJ",
    "eyJ-",
    "eyJ_",
    "eyJa.",
    "sk-",
    "password=",
    "token: ",
    "Bearer ",
    "-----BEGIN RSA PRIVATE KEY-----\n",
    "AKIA",
    "gh",
    "a1",
    "a-",
  ]) {
    // The length check reads the result so the scan cannot be skipped.
    expect(redactSecretShapes(adversarial(unit)).length).toBeGreaterThan(0);
  }
  expect(redactSecretShapes(`password=${" ".repeat(ADVERSARIAL_LENGTH)}`)).toBe(`password=${" ".repeat(ADVERSARIAL_LENGTH)}`);
});
