---
paths:
  - ".claude/**"
  - "AGENTS.md"
  - "docs/**"
---

# Writing instruction files and docs

Rules for every instruction file (`AGENTS.md`, `.claude/rules`, agents, skills, memory) and for every
doc under `docs/**`. Code comments follow `.claude/rules/comments.md`.

Keep owner-voice sections in the owner's own words. Do not rewrite them into plain style.

## Writing

1. No history. No dates, incident stories, issue or PR numbers, `used to`, `retired`, `was believed`.
   Git holds history.
2. No counts. Do not write how many rules, files, tests, lessons, workers, gates, docs or documents exist. Point at the file
   that owns the value.
3. Lean. Plain, short sentences. Say it once. No all-caps emphasis, no stacked clauses, no self-praise.
   When in doubt, cut.
4. Banned words: `load-bearing`, and house slang (`belt`, `fence`, `arm`, `lens`, `receipt`, `rung`)
   unless the `AGENTS.md` glossary defines it. Write evidence, case, review, guard, step, control and
   boundary instead.
5. Say what to do. Keep a prohibition only when the failure is real and current, and give the reason
   in one clause.
6. Code speaks for itself. A comment exists only for a non-obvious reason (`.claude/rules/comments.md`).

`tests/tooling/doc/ops/check.int.test.ts` fails on a breach of rules 1, 2 and 4 in `docs/`, `AGENTS.md` and the `.claude` rules, skills and agents. Frontmatter, code spans, fenced blocks, link targets and owner-voice sections (between `<!-- owner-voice -->` and `<!-- /owner-voice -->`) are not prose, so quote a dated path, a command or a code sample. A decision id, a version or a port is not history.

## Writing standard (adapted from ASD-STE100)

- Instructions: one per sentence, imperative, 20 words or fewer. Descriptions: 25 words or fewer.
- Active voice. Simple tenses.
- One word for one thing, every time. No synonyms for variety. Use the project's terms exactly.
- No idioms, slang, or figures of speech. Prefer short common words: "use", "start", "show".
- Put the most important statement first. Numbered lists for steps, bullets for unordered items,
  tables to compare.
- Put a warning before the step it protects, and start it with the command.
- Quote code, commands, paths, and identifiers exactly. Code comments follow the codebase, not this
  style.

## Structure

7. One home per rule. Other files link to it and never restate it. Two copies that disagree are a bug.
8. Cite a file by its full repo path. Every cite follows the grammar in `.claude/rules/comments.md`, and
   `tests/tooling/doc/comment-path-citations.repo.int.test.ts` fails a law doc, rule or `AGENTS.md` that cites a
   missing or unrooted target.
9. Law states rulings, not build status. Track unbuilt work in a `docs/work` item and link the item.
10. State product and architecture rules clearly. Name enforcement only when a retained native tool or test provides it, and cite that checker (`.claude/rules/comments.md`, enforcement claims).
11. Keep a rule only when it solves a real problem and its reason is clear.
12. Add a rule only when a mistake repeats. A one-off gets fixed in code.
13. Edit in place. Deleting is normal. Never write a correction beside the original.
14. Always-on text stays small. `AGENTS.md` with its imports, plus any rule without `paths:`, stays
    under 200 lines. `AGENTS.md` lists every rule file with its `paths:` globs, for Qwen Code and OpenCode. Every rule uses list-form `paths:` frontmatter. Procedures are skills. Agent bodies stay short.

A path rule loads when the agent creates a matching file with Write and reads nothing first. It arrives with the Write result, so it guides the next edit and not the first write.

## Markdown

The reader sees raw bytes, not a rendered page. A construct earns its place by being searchable, checked
by a tool, or denser than prose.

- Tables are compact GFM pipe tables: one space around each cell, `| - |` delimiter rows, no alignment padding.
- Code blocks are fenced and carry a language tag.
- Headings are ATX and name the fact they hold.
- Use a GitHub alert (`> [!WARNING]`) only for a real warning, on one line.
- Use a task list (`- [ ]`) only in `docs/plans/` and `docs/work/`.
- Never use footnotes, definition lists, inline HTML other than the owner-voice markers, decorative rules, emoji headings, badges or ASCII art.
- Do not wrap lines for style. The formatter keeps line breaks as written.
- Use the repository Markdown formatter when available. Never format Markdown with Prettier. A backslash escape such as `F32\_BLOB` is expected.

## Decisions

- An ADR's Decision states the standing ruling, the constraint that protects it, and its homes.
- A superseded ruling's text moves into its successor. The history of the change stays out of the ADR.
- Write a planned design as "not yet built", never in the present tense.
- A list that grows with the code names its tuple or registry as the truth.

## Memory and reports

15. Memory holds only facts the code cannot show. Rule-shaped lessons become path-scoped rules.
    Roles get no memory.
16. Reports and commit messages lead with the outcome and stay short.
17. Skills hold procedure, never plan state or dated history. Plan order and dependencies live in `docs/plans/`.
18. A plan folder holds only `design.md` and `tasks.md`. Put findings and lane output in work items or reports.
19. A work item minted from a live session quotes the owner's words and names the session (`deja:<session-id>`) in its What. The session is the item's only source and no check can recover it.
