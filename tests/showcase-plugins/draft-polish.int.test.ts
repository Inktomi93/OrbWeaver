// Draft Polish's display typesetting runs as the real author-built guest, so a quote it curls where the renderer needs the
// straight one shows here as a changed byte, not as a broken card in the browser.
import { expect, test } from "@orb/testkit/node";
import { bootShowcase } from "@orb/testkit/node/composed";

// The VM helper receives the guest function directly, before the real host replaces it with a handler ref; the guest reads only `text`.
interface GuestDisplayTransform {
  readonly name: string;
  readonly apply: (input: { text: string }) => Promise<string>;
}

async function typesetterOf(): Promise<(text: string) => Promise<string>> {
  let registered: GuestDisplayTransform | undefined;
  const started = Promise.withResolvers<void>();
  await bootShowcase(
    "draft-polish",
    {
      grants: ["chat.transform"],
      // The guest's last startup effect; the display transform is registered before it.
      log: { info: (): void => started.resolve() },
      transforms: {
        registerDisplay: (registration: GuestDisplayTransform): void => {
          registered = registration;
        },
      },
    },
    started.promise,
  );
  const transform = registered;
  if (transform === undefined) {
    throw new Error("draft polish registered no display transform");
  }
  return (text) => transform.apply({ text });
}

test("prose quotes, apostrophes and dashes are typeset", async () => {
  const typeset = await typesetterOf();

  expect(await typeset(`She said "go" -- fast, and it's done`)).toBe("She said “go”—fast, and it’s done");
});

test("a card's fence lines, tags and attributes keep their straight quotes while the prose between the tags curls", async () => {
  const typeset = await typesetterOf();
  const card = [
    ':::card title="Maintenance Terminal"',
    `<div class="panel" data-note='a "b" c' title="a > b">He said "hi"</div>`,
    '<img alt="x" src="/a.png"/>',
    ":::",
  ].join("\n");

  expect(await typeset(card)).toBe(
    [
      ':::card title="Maintenance Terminal"',
      `<div class="panel" data-note='a "b" c' title="a > b">He said “hi”</div>`,
      '<img alt="x" src="/a.png"/>',
      ":::",
    ].join("\n"),
  );
});

test("a style or script body keeps its straight quotes, and the prose after it still curls", async () => {
  const typeset = await typesetterOf();
  const rule = '<style>.a::before { content: "x"; }</style>';

  expect(await typeset(`${rule}\n"after"`)).toBe(`${rule}\n“after”`);
});

test("a lone angle bracket in prose is not a tag, so the quote after it curls", async () => {
  const typeset = await typesetterOf();

  expect(await typeset(`2 < 3 and "yes" > "no"`)).toBe("2 < 3 and “yes” > “no”");
});

test("a quote opens or closes by the prose around the tags, not by the tag boundary", async () => {
  const typeset = await typesetterOf();

  expect(await typeset('"<i>Really</i>"')).toBe("“<i>Really</i>”");
  expect(await typeset('He said "hello, <b>world</b>"')).toBe("He said “hello, <b>world</b>”");
  expect(await typeset('<em>"Fine."</em>')).toBe("<em>“Fine.”</em>");
  expect(await typeset('"`code`"')).toBe("“`code`”");
});

test("a double hyphen right after or before a tag becomes a dash", async () => {
  const typeset = await typesetterOf();

  expect(await typeset("<b>Wait</b>--no")).toBe("<b>Wait</b>—no");
  expect(await typeset("Wait--<i>no</i>")).toBe("Wait—<i>no</i>");
  expect(await typeset("<br> -- then")).toBe("<br>—then");
});

test("pre and textarea bodies and HTML comments keep their quotes and double hyphens, and the prose around them is typeset", async () => {
  const typeset = await typesetterOf();
  const verbatim = ['<pre>a -- "b"</pre>', '<textarea name="t">"x" -- y</textarea>', '<!-- a -- b "c" -->', '<!-- `x` -- "y" -->'];

  for (const element of verbatim) {
    expect(await typeset(`"in" ${element} "out"`)).toBe(`“in” ${element} “out”`);
  }
});
