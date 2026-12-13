// The `patches/eslint-plugin-react-you-might-not-need-an-effect@1.4.0.patch` contract. A setter reached only through a
// callback handed to a global scheduler or a promise method is not called while the effect runs, so it is neither an
// initialization nor a store subscription; a callback handed to any other function still counts. A method called on a
// ref object's `current` is an imperative call, not a parent callback. A context method the effect calls and its cleanup
// calls again is a registration, not live state passed up; a prop callback, or a call with no withdrawing cleanup,
// still is.

import { expect, test } from "@orb/testkit/tooling";
import { Linter } from "eslint";
import reactNoEffect from "eslint-plugin-react-you-might-not-need-an-effect";

const RULES = {
  initialize: "react-you-might-not-need-an-effect/no-initialize-state",
  subscription: "react-you-might-not-need-an-effect/no-external-store-subscription",
  liveState: "react-you-might-not-need-an-effect/no-pass-live-state-to-parent",
} as const;
type RuleKey = keyof typeof RULES;

const HEAD = 'import { createContext, useContext, useEffect, useState } from "react";\nconst Registry = createContext(null);\n';

function findings(source: string, rule: RuleKey): readonly string[] {
  const messages = new Linter().verify(`${HEAD}${source}\n`, {
    plugins: { "react-you-might-not-need-an-effect": reactNoEffect },
    languageOptions: { ecmaVersion: "latest", sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { [RULES[rule]]: "error" },
  });
  return messages.map((message) => message.ruleId ?? `FATAL ${message.message}`);
}

const hook = (body: string): string => `export function useProbe({ items, ms, viewportRef, onChange }) {\n${body}\n}`;

test.for([
  [
    "a promise callback",
    "initialize",
    "const [value, setValue] = useState(null);\nconst load = () => {\n  fetchValue().then((next) => setValue(next));\n};\nuseEffect(() => {\n  load();\n}, []);\nreturn value;",
  ],
  [
    "a microtask",
    "initialize",
    "const [value, setValue] = useState(null);\nconst load = () => {\n  queueMicrotask(() => setValue(1));\n};\nuseEffect(() => {\n  load();\n}, []);\nreturn value;",
  ],
  [
    "a timer loop",
    "subscription",
    "const [frame, setFrame] = useState(0);\nuseEffect(() => {\n  let timer;\n  const advance = () => {\n    timer = setTimeout(() => {\n      setFrame((current) => current + 1);\n      advance();\n    }, ms);\n  };\n  advance();\n  return () => clearTimeout(timer);\n}, [ms]);\nreturn frame;",
  ],
  [
    "a method on a ref's current",
    "liveState",
    'const [active, setActive] = useState(0);\nuseEffect(() => {\n  const viewport = viewportRef.current;\n  viewport.querySelector("[data-index=\\"" + active + "\\"]")?.focus();\n  viewport.addEventListener("keydown", () => setActive(active + 1));\n}, [active, viewportRef]);\nreturn active;',
  ],
  [
    "a context registration its cleanup withdraws",
    "liveState",
    "const scope = useContext(Registry);\nconst [value] = useState(items);\nuseEffect(() => {\n  scope.report(ms, value);\n  return () => {\n    scope.report(ms, undefined);\n  };\n}, [scope, value]);",
  ],
] as const satisfies readonly (readonly [string, RuleKey, string])[])("a setter or call reached through %s is not reported", ([, rule, body]) => {
  expect(findings(hook(body), rule)).toEqual([]);
});

test.for([
  [
    "a synchronous helper",
    "initialize",
    "const [value, setValue] = useState(null);\nconst load = () => {\n  setValue(compute());\n};\nuseEffect(() => {\n  load();\n}, []);\nreturn value;",
  ],
  [
    "a callback handed to an array method",
    "initialize",
    "const [value, setValue] = useState(null);\nconst load = () => {\n  items.forEach((item) => setValue(item));\n};\nuseEffect(() => {\n  load();\n}, []);\nreturn value;",
  ],
  [
    "a listener the effect also calls itself",
    "subscription",
    'const [online, setOnline] = useState(true);\nuseEffect(() => {\n  const update = () => setOnline(navigator.onLine);\n  update();\n  window.addEventListener("online", update);\n  return () => window.removeEventListener("online", update);\n}, []);\nreturn online;',
  ],
  [
    "a prop callback",
    "liveState",
    "const [active, setActive] = useState(0);\nuseEffect(() => {\n  onChange(active);\n}, [active, onChange]);\nreturn setActive;",
  ],
  [
    "a prop callback its cleanup calls again",
    "liveState",
    "const [active, setActive] = useState(0);\nuseEffect(() => {\n  onChange(active);\n  return () => onChange(undefined);\n}, [active, onChange]);\nreturn setActive;",
  ],
  [
    "a context call no cleanup withdraws",
    "liveState",
    "const scope = useContext(Registry);\nconst [value] = useState(items);\nuseEffect(() => {\n  scope.report(ms, value);\n}, [scope, value]);",
  ],
] as const satisfies readonly (readonly [string, RuleKey, string])[])("a setter or call reached through %s is reported", ([, rule, body]) => {
  expect(findings(hook(body), rule)).toEqual([RULES[rule]]);
});
