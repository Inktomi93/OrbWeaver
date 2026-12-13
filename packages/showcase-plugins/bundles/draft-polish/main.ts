// Draft Polish offers an explicit composer replacement and viewer-local display typesetting.
// Neither path rewrites outgoing text invisibly; the human sends the visible draft.

const host = orb.host(1);
const ELLIPSIS_RE = /\.{3,}/g;
const RUN_OF_SPACES_RE = /[ \t]{2,}/g;
const SPACE_RUN_RE = / +/g;
const TAB_OR_SPACE_RUN_RE = /[ \t]+/g;
const PUNCT = ",.;:!?";
const LINE_TERMINATORS = "\n\r\u2028\u2029";
const DOUBLE_DASH_RE = /(\S) ?-- ?(?=\S)/g;
const APOSTROPHE_RE = /(\w)'\b/g;
// An opening position is the start of a line or a space or bracket, seen through any tag between it and the quote.
const OPEN_DQUOTE_RE = /(^|[\s([{])(\uFDD0*)"/gm;
const CLOSE_DQUOTE_RE = /"/g;

// Code is copied, never passed through prose rules, on both paths.
const CODE_SPAN = /```[\s\S]*?```|`[^`\n]*`/;
const CODE_SPAN_RE = new RegExp(`(${CODE_SPAN.source})`);

// Display also copies what the renderer reads as markup, so a quote or dash there is never rewritten: a `:::` fence line,
// the whole of a `<style>`, `<script>`, `<pre>` or `<textarea>` element, an HTML comment, and any HTML tag with its attributes
// (a value may hold a `>`, so a quoted value is consumed as a unit). The prose between them is typeset as one text: each
// copied span stands in it as one private character, so a quote's open or close and a dash's neighbours are judged on the
// surrounding prose. A tag is transparent to an opening quote (`<em>"Fine."</em>`); anything else copied reads as a word.
const TAG_STAND_IN = "\uFDD0";
const COPIED_STAND_IN = "\uFDD1";
const FENCE_LINE = /^:{3}[^\n]*$/;
const RAW_TEXT_ELEMENT = /<(style|script|pre|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/;
const COPIED_RE = new RegExp([CODE_SPAN, FENCE_LINE, RAW_TEXT_ELEMENT].map(({ source }) => source).join("|"), "gim");
const MARKUP_RE = /<!--[\s\S]*?-->|<\/?[A-Za-z](?:"[^"]*"|'[^']*'|[^>"'])*>/g;

// A space run is dropped whole when punctuation follows it (` +([,.;:!?])` kept the mark); matching the run
// itself, not the run plus its mark, keeps a long run of spaces linear.
function dropSpacesBeforePunct(text: string): string {
  return text.replaceAll(SPACE_RUN_RE, (spaces: string, offset: number) => {
    const next = text.charAt(offset + spaces.length);
    return next !== "" && PUNCT.includes(next) ? "" : spaces;
  });
}

function tidy(text: string): string {
  return dropSpacesBeforePunct(text.replaceAll(ELLIPSIS_RE, "…")).replaceAll(RUN_OF_SPACES_RE, " ");
}

function polish(draft: string): string {
  const segments = draft.split(CODE_SPAN_RE);
  return segments
    .map((segment, index) => {
      if (index % 2 === 1) {
        return segment;
      }
      const prose = tidy(segment);
      // A prose segment ending before code is not a line ending: keep the separator space.
      // A run of blanks is trailing when it ends the segment or sits before a line terminator.
      return prose.replaceAll(TAB_OR_SPACE_RUN_RE, (spaces: string, offset: number) => {
        const end = offset + spaces.length;
        if (end < prose.length && !LINE_TERMINATORS.includes(prose.charAt(end))) {
          return spaces;
        }
        return end === prose.length && index < segments.length - 1 ? spaces : "";
      });
    })
    .join("")
    .trim();
}

function typesetProse(text: string): string {
  return tidy(text).replaceAll(DOUBLE_DASH_RE, "$1—").replaceAll(APOSTROPHE_RE, "$1’").replaceAll(OPEN_DQUOTE_RE, "$1$2“").replaceAll(CLOSE_DQUOTE_RE, "”");
}

function typeset(text: string): string {
  // U+FDD0 and U+FDD1 are noncharacters; text that holds one cannot be restored in place, so it is shown as written.
  if (text.includes(TAG_STAND_IN) || text.includes(COPIED_STAND_IN)) {
    return text;
  }
  const copied: string[] = [];
  const tags: string[] = [];
  const masked = text
    .replaceAll(COPIED_RE, (span) => {
      copied.push(span);
      return COPIED_STAND_IN;
    })
    .replaceAll(MARKUP_RE, (span) => {
      tags.push(span);
      return TAG_STAND_IN;
    });
  const typed = typesetProse(masked);
  // A copied span may sit inside a tag, so the tags go back first.
  let nextTag = 0;
  let nextCopied = 0;
  return typed.replaceAll(TAG_STAND_IN, () => tags[nextTag++] ?? "").replaceAll(COPIED_STAND_IN, () => copied[nextCopied++] ?? "");
}

if (host.grants.includes("ui.surface")) {
  host.ui.registerCommand({
    name: "polish",
    describe: "Polish your visible draft before sending",
    composerDraft: true,
    placements: [{ target: "composer-action", label: "Polish", icon: "sparkles" }],
    onRun: (input) => polish(input.draft),
  });
}

if (host.grants.includes("chat.transform")) {
  host.transforms.registerDisplay({ name: "typeset", apply: (input) => Promise.resolve(typeset(input.text)) });
}

host.log.info("draft polish ready — explicit composer action and viewer-local typesetting; turn off in Settings → Plugins");
