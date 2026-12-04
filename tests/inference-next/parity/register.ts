// The divergence register: every defect this plan already suspects, together with the value the route SHOULD state.
// This is the stage's deliverable, not a footnote — a fixture that only compares old against new certifies a bug twice,
// and the register is how a faithful copy of a mistake is caught.
//
// `old` says what the old package does TODAY. Five of these were corrected in place during stage 0 (decision 13: the
// leaf-set fixes land before the port so it carries one definition), so for them the register's case is "both packages
// state this" and a rebuild that re-inherits the old behaviour fails. The two still open keep the original half — old
// differs, and the port must not inherit it.
export interface RegisterEntry {
  /** The work item that owns the defect. Landing the fix does not retire the entry: it changes what `old` says. */
  readonly item: number;
  /** The fixture's own name: what the case drives. */
  readonly fixture: string;
  /** The value the route should state. */
  readonly expected: string;
  /** The primary source that states it. An entry with no source does not belong in this register. */
  readonly source: string;
  readonly old: { readonly kind: "corrected-in-place"; readonly why: string } | { readonly kind: "still-differs"; readonly why: string };
}

export const DIVERGENCE_REGISTER: readonly RegisterEntry[] = [
  {
    item: 4660,
    fixture: "a json_object-only route asked for a schema",
    expected: "the route states the structured carriers it honours, and a json-object-only route is refused a schema patch list by name",
    source: "4660's carrier rule: `schema` and `tool-forced` can write a patch list, `json-object` and `prompted` cannot",
    old: { kind: "corrected-in-place", why: "stage 0: `output.structured` is the carriers, not one boolean" },
  },
  {
    item: 4663,
    fixture: "an image request carrying an aspect ratio and a seed",
    expected: "both reach the wire, or the route refuses the parameter it cannot honour by name",
    source: "the vendor's own image request fields (Google's `aspectRatio`, the images API's size channel)",
    old: { kind: "corrected-in-place", why: "stage 0: the image leaves reach the wire instead of arriving as undefined" },
  },
  {
    item: 4675,
    fixture: "a route that states 8 of the 33 sampler knobs",
    expected: "the other 25 are absent from the capability, never a wire name with no statement behind it",
    source: "the route's own advertised parameter list",
    old: { kind: "corrected-in-place", why: "stage 0: a stated set replaces the floor whole, so an unstated knob is not a name" },
  },
  {
    item: 4691,
    fixture: "an unmodelled SSE frame on any route but the DeepSeek dialect",
    expected: "the frame is mapped or the turn fails naming the frame and the route",
    source: "decision 18: no frame may be swallowed",
    old: { kind: "corrected-in-place", why: "stage 0: the stream fold refuses or maps; it no longer drops silently" },
  },
  {
    item: 4692,
    fixture: "a Google generation the vendor blocked",
    expected: "the vendor's own refusal is reported, not an empty answer",
    source: "the vendor's blocking metadata on the response",
    old: { kind: "corrected-in-place", why: "stage 0: refusal metadata is read and named" },
  },
  {
    item: 4688,
    fixture: "a tool carrying input examples on a compatible wire",
    expected: "the examples ride the tool (serialised into its description) or the turn refuses them by name",
    source: "the SDK's `addToolInputExamplesMiddleware`, which exists because the wire has no channel for them",
    old: { kind: "still-differs", why: "the tool goes out without examples and without a warning" },
  },
  {
    item: 4689,
    fixture: "the OpenAI row's chat route setting a cache key",
    expected: "the chat route carries the cache key its own /responses sibling already carries",
    source: "the vendor's chat model type, which declares `promptCacheKey` and its options",
    old: { kind: "still-differs", why: "the compatible factory models none of them, so the field is unreachable" },
  },
];
