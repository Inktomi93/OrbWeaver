import MiniSearch from "minisearch";
import type { ChangeEvent, ComponentProps, KeyboardEvent, ReactElement, ReactNode } from "react";
import { useId, useRef, useState } from "react";
import type { VariantProps } from "tailwind-variants";
import { cn } from "#lib";
import { Textarea } from "#primitives/textarea";
import type { MacroTrigger } from "./macro-textarea-logic.ts";
import { computeMacroInsertion, detectTrigger } from "./macro-textarea-logic.ts";
import { MACRO_SUGGESTIONS_NAME } from "./macro-textarea-names.ts";
import { seatListbox } from "./macro-textarea-placement.ts";
import { macroTextareaBoxVariants, macroTextareaVariants } from "./variants.ts";

const slots = macroTextareaVariants();

const MAX_SUGGESTIONS = 8;
// Slack window for the non-mouse blur-close guard — not load-bearing for mouse clicks, which the
// mousedown preventDefault already fully handles.
const BLUR_CLOSE_DELAY_MS = 100;

/**
 * A macro-catalog entry — app-level data, passed in as a prop. `name` is the literal text inserted
 * inside `{{…}}`; a `:` in `name` marks it parameterized (e.g. `getvar::name`), whose template form
 * is `{{getvar::}}` with the caret left just inside the closing braces. `args` is display-only.
 */
export interface MacroSuggestion {
  name: string;
  category?: string;
  description?: string;
  args?: string[];
  /**
   * An explicit multi-part insertion, overriding the `name`-derived one — the shape a BLOCK macro needs
   * (`{{if::$0}}{{/if}}`), which no `{{name}}` spelling can express. `$0` (`MACRO_CARET_MARKER`) is
   * stripped on insert and is where the caret lands. `name` still owns the row label and the search index,
   * so a block entry reads as the macro it is.
   */
  insertTemplate?: string;
  /** Where the macro lives ("This preset", "Plugin: Oracle Deck"), shown at the row's trailing edge. Absent on a builtin. */
  source?: string;
}

export interface MacroTextareaProps extends Pick<ComponentProps<typeof Textarea>, "aria-describedby"> {
  readonly minHeight?: VariantProps<typeof macroTextareaBoxVariants>["minHeight"];
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  /**
   * The macro catalog to complete against. Filtered with `minisearch` (fuzzy, prefix) once chars
   * follow `{{`; the fuzzy index is memoized by the array's identity, so a stable registry
   * constant is what makes the memo pay off.
   */
  suggestions: readonly MacroSuggestion[];
  placeholder?: string;
  rows?: number;
  /**
   * The autosize CEILING in lines (see `TextareaProps.maxRows`) — past it the box scrolls instead of
   * growing. An editor whose field can hold a capped-but-long value (a prose override, a format string)
   * passes it so the counter/refusal under the box cannot be pushed off the fold by the value itself.
   */
  maxRows?: number;
  className?: string;
  id?: string;
  /** Forwarded as `disabled` on the underlying textarea. */
  disabled?: boolean;
  /**
   * Native character cap, forwarded to the textarea. The browser blocks typing and truncates a paste at
   * the limit; it deliberately does NOT truncate a value set programmatically, so a stored value that
   * already exceeds the cap renders in FULL — the caller shows it and refuses the save, rather than
   * silently eating the tail of text it did not author.
   */
  maxLength?: number;
  /** Optional inline helper line under the textarea. */
  helper?: ReactNode;
  /** Marks the textarea `aria-invalid`, for a helper that lists a problem in its text. A field inside a `<Field>` that is
   *  already invalid keeps that state when this is absent. */
  invalid?: boolean;
  /** Accessible name for the textarea when it isn't wrapped in a `<Field label>`. */
  "aria-label"?: string;
}

// Keyed by array identity: every field sharing the same registry reference shares one fuzzy index,
// and an unmounted feature's array is GC-able.
const indexCache = new WeakMap<readonly MacroSuggestion[], MiniSearch<MacroSuggestion>>();

function getMacroSearch(suggestions: readonly MacroSuggestion[]): MiniSearch<MacroSuggestion> {
  const cached = indexCache.get(suggestions);
  if (cached) {
    return cached;
  }
  const index = new MiniSearch<MacroSuggestion>({
    // A macro's name is already unique, so it is the document id.
    idField: "name",
    fields: ["name", "description"],
    // `insertTemplate` is stored (never indexed): the picked row is reconstructed from the STORED fields,
    // so a block macro reached through search must carry its insertion with it or it inserts a bare call.
    storeFields: ["name", "description", "category", "args", "insertTemplate", "source"],
    searchOptions: {
      prefix: true,
      fuzzy: 0.2,
      boost: { name: 4 },
    },
  });
  index.addAll(suggestions);
  indexCache.set(suggestions, index);
  return index;
}

/** One option row's content: the macro name and description, then the source at the trailing edge. */
function OptionContent({ suggestion }: { readonly suggestion: MacroSuggestion }): ReactElement {
  return (
    <>
      <span className={slots.itemMain()}>
        <span className={slots.itemName()}>{`{{${suggestion.name}}}`}</span>
        {suggestion.description !== undefined && suggestion.description !== "" ? (
          <span className={slots.itemDescription()}>{suggestion.description}</span>
        ) : null}
      </span>
      {suggestion.source === undefined ? null : (
        <span className={slots.itemSource()} data-slot="macro-textarea-option-source">
          {suggestion.source}
        </span>
      )}
    </>
  );
}

function revealOption(option: HTMLElement | null): void {
  option?.scrollIntoView({ block: "nearest" });
}

type SuggestionRow = { kind: "header"; label: string } | { kind: "item"; suggestion: MacroSuggestion; index: number };

/**
 * Gathers each category into one run. Groups keep the order their best-ranked entry first appeared in, and
 * entries keep their relevance order inside a group, so the list on screen and the highlight index agree.
 */
function groupByCategory(list: readonly MacroSuggestion[]): MacroSuggestion[] {
  const groups = new Map<string | undefined, MacroSuggestion[]>();
  for (const suggestion of list) {
    const group = groups.get(suggestion.category);
    if (group === undefined) {
      groups.set(suggestion.category, [suggestion]);
    } else {
      group.push(suggestion);
    }
  }
  return [...groups.values()].flat();
}

/** Puts a header before each run of one category; `list` is already grouped. */
function toRows(list: readonly MacroSuggestion[]): SuggestionRow[] {
  const rows: SuggestionRow[] = [];
  let lastCategory: string | undefined;
  list.forEach((suggestion, index) => {
    if (suggestion.category !== undefined && suggestion.category !== lastCategory) {
      rows.push({ kind: "header", label: suggestion.category });
    }
    lastCategory = suggestion.category;
    rows.push({ kind: "item", suggestion, index });
  });
  return rows;
}

/** The visible suggestion slice for the caret's trigger: no trigger ⇒ nothing; a bare `{{` ⇒ the head of the
 *  full list; a partial ⇒ the fuzzy hits. Grouped by category, so index order is the order on screen. Pure +
 *  module-scope (the React Compiler caches the call site). */
function resolveSuggestions(trigger: MacroTrigger | null, suggestions: readonly MacroSuggestion[]): MacroSuggestion[] {
  if (trigger === null) {
    return [];
  }
  const q = trigger.partial.trim();
  if (q.length === 0) {
    return groupByCategory(suggestions.slice(0, MAX_SUGGESTIONS));
  }
  const hits = getMacroSearch(suggestions).search(q, { combineWith: "AND" });
  // Explicit projection rather than a blanket cast — MiniSearch hits also carry score/terms/match.
  return groupByCategory(
    hits.slice(0, MAX_SUGGESTIONS).map(
      (h): MacroSuggestion => ({
        name: h["name"] as string,
        ...(h["description"] !== undefined ? { description: h["description"] as string } : {}),
        ...(h["category"] !== undefined ? { category: h["category"] as string } : {}),
        ...(Array.isArray(h["args"]) ? { args: h["args"].filter((arg): arg is string => typeof arg === "string") } : {}),
        ...(h["insertTemplate"] !== undefined ? { insertTemplate: h["insertTemplate"] as string } : {}),
        ...(h["source"] !== undefined ? { source: h["source"] as string } : {}),
      }),
    ),
  );
}

/**
 * A textarea that watches for `{{…` at the caret and pops a fuzzy-matching macro autocomplete
 * anchored to it: below by default, above when the visual viewport leaves too little room below. Selecting a macro inserts the full `{{name}}` form; parameterized macros
 * insert the `{{base::}}` template with the caret left inside the closing braces plus an inline
 * `::`-arg hint; an entry carrying `insertTemplate` inserts that text verbatim (the block forms'
 * `{{if::}}{{/if}}` pair), caret at its `$0`. Hand-rolled combobox on the same textarea (not Base UI Autocomplete/cmdk, which
 * can't anchor mid-text or would force a two-input state sync). Controlled to fit TanStack Form's
 * Field idiom.
 *
 * ARIA — A MULTILINE TEXTBOX THAT SOMETIMES OWNS A LISTBOX, never a combobox (side-eye F-3, 2026-08-03).
 * The field used to carry `role="combobox"` unconditionally, and that is three defects in one attribute:
 *   1. `combobox` OVERRIDES the native `textbox` role, and `combobox` does not support `aria-multiline` —
 *      so a 4-row prompt editor announced as a single-line pick-one control.
 *   2. The W3C accname algorithm falls through to the control's VALUE for a combobox, so the field's
 *      accessible name became the entire 60-word template it holds (announced TWICE: once as the name,
 *      once as the value). A screen-reader user heard a whole prompt template before they could type.
 *   3. `aria-expanded`/`aria-haspopup` are not supported on `textbox`, and a combobox that is collapsed
 *      99% of its life is claiming a popup relationship that does not exist.
 * The shape here is the mid-text inline-autocomplete one (the \@-mention pattern): the textarea keeps its
 * NATIVE `textbox` role (and with it the implicit `aria-multiline="true"`), its name stays the `<Field>`
 * label / `aria-label`, and the popup is exposed ONLY while it is open — `aria-controls` +
 * `aria-activedescendant` point at the live listbox, and an `aria-live` status line announces the match
 * count so a non-sighted user learns the popup appeared at all (which is the affordance `aria-expanded`
 * was pretending to carry). The textarea remains the one tab stop; the highlight moves with Arrow keys.
 *
 * ACCESSIBLE-NAME SOURCE, Field-wrapped vs Field-LESS (#1645). Wrapped in a real `<Field label>`
 * (`macro-field.tsx`'s `<MacroField>`), Base UI's `Field.Control` wires `aria-labelledby`, which OUTRANKS
 * whatever this component sets on the control itself — so a regression at the `aria-label` prop is
 * invisible from a Field-wrapped mount (measured: a pin on the control's own name stays green under a planted `aria-label={placeholder}` fall-through). TWO real
 * consumers mount this component WITHOUT a `<Field>` — `template-drill-in.tsx`'s `ProseTemplateBody` and
 * `section-body.tsx`'s `TemplatedMarkerBody`, both passing `aria-label` directly because a `<Field label>`
 * here would repeat a heading the surrounding drill-in already renders (side-eye F-32). For THOSE mounts
 * the `aria-label` prop forwarded onto the control below is the ONLY name source — there is no Field to
 * fall back to — so the prop must reach the control.
 */
export function MacroTextarea({
  value,
  onChange,
  onBlur,
  suggestions,
  placeholder,
  rows = 6,
  maxRows,
  minHeight,
  className,
  id,
  disabled,
  maxLength,
  helper,
  invalid,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: MacroTextareaProps): ReactElement {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [trigger, setTrigger] = useState<MacroTrigger | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [argHint, setArgHint] = useState<MacroSuggestion | null>(null);
  const listboxId = useId();
  const helperId = useId();
  const describedBy = [ariaDescribedBy, helper === undefined ? undefined : helperId].filter(Boolean).join(" ");

  const suggestionsList = resolveSuggestions(trigger, suggestions);

  const rowsList = toRows(suggestionsList);
  const open = trigger !== null && suggestionsList.length > 0;
  const optionId = (index: number): string => `${listboxId}-option-${index}`;

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>): void => {
    const next = e.target.value;
    onChange(next);
    if (argHint !== null) {
      setArgHint(null);
    }
    const t = detectTrigger(next, e.target.selectionStart);
    setTrigger(t);
    if (t !== null) {
      setHighlight(0);
    }
  };

  const insertMacro = (macro: MacroSuggestion): void => {
    if (trigger === null) {
      return;
    }
    const ta = textareaRef.current;
    if (!ta) {
      return;
    }
    const { next, caret } = computeMacroInsertion(value, trigger, macro.name, macro.insertTemplate);
    onChange(next);
    setTrigger(null);
    setArgHint(macro.args !== undefined && macro.args.length > 0 ? macro : null);
    // Restore caret after React applies the value (next microtask).
    queueMicrotask((): void => {
      const el = textareaRef.current;
      if (!el) {
        return;
      }
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!open) {
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((i) => (i + 1) % suggestionsList.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((i) => (i - 1 + suggestionsList.length) % suggestionsList.length);
      return;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      const pick = suggestionsList[highlight];
      if (pick) {
        e.preventDefault();
        insertMacro(pick);
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setTrigger(null);
    }
  };

  const argHintText = argHint === null ? null : `Args for {{${argHint.name.split(":")[0]}}}: ${(argHint.args ?? []).join(", ")}`;

  return (
    <div className={cn(slots.root(), macroTextareaBoxVariants({ minHeight, className }))} data-slot="macro-textarea">
      <Textarea
        aria-activedescendant={open ? optionId(highlight) : undefined}
        // `aria-autocomplete="list"` IS supported on `textbox` and is the honest declaration: typing can
        // surface a list of completions. It stays; `aria-expanded`/`aria-haspopup`/`role=combobox` do not.
        aria-autocomplete="list"
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        {...(describedBy === "" ? {} : { "aria-describedby": describedBy })}
        // Spread only when set: an explicit `aria-invalid={undefined}` would override the Field's own invalid state.
        {...(invalid === true ? { "aria-invalid": true } : {})}
        data-slot="macro-textarea-control"
        disabled={disabled}
        // mergeProps treats an explicit key as an override even when undefined — a bare id={id}
        // would erase Field.Control's auto-generated id when the caller doesn't pass one.
        {...(id === undefined ? {} : { id })}
        // Same conditional-spread rule as `id` above: Field.Control merges props, so an explicit
        // `maxLength={undefined}` is an OVERRIDE that would erase a cap the field context supplied.
        {...(maxLength === undefined ? {} : { maxLength })}
        onBlur={(): void => {
          // Mouse picks are handled by the popover's own mousedown preventDefault (below); this
          // deferred close covers non-mouse blur (tab-away, programmatic) after a short settle delay.
          setTimeout(() => setTrigger(null), BLUR_CLOSE_DELAY_MS);
          onBlur?.();
        }}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        // Same conditional-spread rule as `id`/`maxLength`: an explicit `maxRows={undefined}` would be an
        // override, and the prop is genuinely absent-or-number under exactOptionalPropertyTypes.
        {...(maxRows === undefined ? {} : { maxRows })}
        placeholder={placeholder}
        ref={textareaRef}
        rows={rows}
        value={value}
        className={slots.textarea()}
      />
      {open ? (
        <div aria-label={MACRO_SUGGESTIONS_NAME} className={slots.listbox()} data-slot="macro-textarea-listbox" id={listboxId} ref={seatListbox} role="listbox">
          {rowsList.map((row) =>
            row.kind === "header" ? (
              <div className={slots.groupLabel()} data-slot="macro-textarea-group-header" key={`header-${row.label}`} role="presentation">
                {row.label}
              </div>
            ) : (
              <button
                aria-selected={row.index === highlight}
                className={slots.item()}
                data-highlighted={row.index === highlight ? "" : undefined}
                data-slot="macro-textarea-option"
                id={optionId(row.index)}
                key={row.suggestion.name}
                // The list can be clamped to the room the viewport leaves, so the highlight must stay inside it.
                ref={row.index === highlight ? revealOption : undefined}
                // tabIndex=-1 keeps option rows out of the tab sequence (the textarea is the one
                // tab stop; highlight moves via ArrowUp/Down) without affecting pointer activation.
                tabIndex={-1}
                onMouseDown={(e): void => {
                  // preventDefault stops the textarea from blurring at all, so the popover can't
                  // unmount out from under the click.
                  e.preventDefault();
                  insertMacro(row.suggestion);
                }}
                onMouseEnter={(): void => setHighlight(row.index)}
                role="option"
                type="button"
              >
                <OptionContent suggestion={row.suggestion} />
              </button>
            ),
          )}
        </div>
      ) : null}
      {/* The popup's APPEARANCE, announced. With `aria-expanded` gone (see the ARIA note above) nothing
          else tells a non-sighted user that typing `{{` surfaced completions — `aria-controls` alone is a
          relationship, not an event. A polite count is the whole affordance in one clause. */}
      <span aria-live="polite" className="sr-only" data-slot="macro-textarea-status">
        {open ? `${String(suggestionsList.length)} macro suggestions` : ""}
      </span>
      {argHintText !== null ? (
        // aria-live: the hint appears after the popover closes, so it needs to be announced.
        <p aria-live="polite" className={slots.argHint()} data-slot="macro-textarea-arg-hint">
          {argHintText}
        </p>
      ) : null}
      {helper === undefined ? null : (
        <p className={slots.helper()} data-slot="macro-textarea-helper" id={helperId}>
          {helper}
        </p>
      )}
    </div>
  );
}
