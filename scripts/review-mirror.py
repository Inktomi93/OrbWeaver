#!/usr/bin/env python3
"""Comment-stripped mirror of the tracked codebase, for review reading.

Successor to tooling/src/review-mirror (deleted in 821e8f8dff under D333): the same
git-truth inventory, the same drop lists, the same directive preservation, without
ts-morph, the Verify framework or the evidence JSON. A hand-rolled scanner replaces
the TS parser, so it is a reading mirror, not an evidence artifact: JSX text holding
a bare `//` or an unpaired apostrophe can mis-scan its line, and a dirty tree is
reported rather than refused.

Per the aa88e80658 ruling, ONLY JS/TS narration is stripped. Everything else is
copied verbatim because its "comments" are structure, not narration: SQL migrations
(`--> statement-breakpoint` is a migrator directive), configs (a reviewer needs the
real commented config), JSON/yaml/css/html. Even inside stripped files, suppression
and gate-escape markers (biome-ignore, @ts-expect-error, @orb-*, terse-ok, SAFE:)
survive, along with every comment form a tool READS: {@link} references (tsc counts
them as uses), triple-slash directives, and the visibility tags (@internal, @public,
@server-only/@client-only). The mirror is then biome-formatted with the repo's own
config so the stripping holes read cleanly — which means line numbers no longer match
the source.

Reviewers write under the target's notes/ dir; the fresh-target rule makes a second
generation into the same directory refuse, protecting the round's findings. Knip and
dependency-cruiser want a VCS context and the agent-scaffold folders, both deliberately
absent from the copy — those gates run on the checkout; install and typecheck are the
mirror-native gauntlet (verified equal to main's own error set, 2026-12-10).

Usage: scripts/review-mirror.py [target-dir]
The default target is /tmp/orbweaver-mirror-<UTC timestamp>; it must be absent or empty.
"""

import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

# Same inventory shape as the old generate.ts, minus its tracked-only rule: the ls-files
# call below adds untracked-not-ignored files, because a dirty tree's modified sources
# import their new siblings (an uncommitted index.ts importing ./turn-finish.ts broke
# tc6's install and typecheck) and the mirror must build against what is ON DISK.
# Minus these prefixes and extensions, minus symlinks and NUL-bearing files (copied
# verbatim instead). Prose,
# data corpora and archives drop; media, fonts and wasm STAY — knip counts them as package
# entry files, and dropping the avatars reddened it with 21 "entry file not found" hints.
# The vendored devtools tree joins the drops on biome.json's own precedent (it excludes
# exactly this path): minified blobs exceed the reviewer's whole context window in a
# SINGLE file (478K tokens measured), and tokei's line view hides them — minification packs
# the mass into few lines, so only the tokenizer sees the weight. vendor/ does NOT drop
# despite the same exclusion: pnpm-workspace.yaml pins three catalog deps at file:vendor/,
# so the loader outranks the linter there. Patches stay too — hand-written diffs, ~0.9% of
# the corpus, and the context for what they patch.
# Drizzle's meta/ snapshot dirs drop too: generated per-step JSON diff bookkeeping
# (22.4MB across both chains — ~6.3M tokens, 97% of packages/db) no reviewer reads.
# The .sql chains STAY: 584KiB total, the only SQLite DDL in the corpus, and the chain
# reads top-to-bottom as current-state history. Nothing imports them in typespace —
# runMigrations takes the folder as a runtime string — so typecheck is unaffected.
DROP_PREFIX = (
    "docs/",
    "reports/",
    "scripts/probes/",
    "tooling/src/snap/lib/devtools-frontend/",
    "packages/db/src/migrations/meta/",
    "packages/db/src/buddy/migrations/meta/",
)
DROP_EXT = {
    ".md",
    ".pdf",
    ".zip",
    ".gz",
    ".keep",
    ".jsonl",
}
CODE_EXT_RE = re.compile(r"\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$", re.IGNORECASE)
# The only files whose comments are narration: JS/TS code minus configs and migrations
# (VERBATIM_PATH_RE, aa88e80658). Every other extension — sql, json, yaml, css, html,
# sh, toml — is copied whole.
STRIP_EXT = {".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"}
VERBATIM_PATH_RE = re.compile(
    r"(^|/)migrations/"
    r"|(^|/)[^/]*\.config\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$"
)

# Load-bearing comments survive: lint/type suppressions, this repo's gate-escape grammar
# (@orb-*, @instrument-*, terse-ok, SAFE: ...), {@link X} doc references (tsc counts a
# doc-link mention as a use — stripping one turned eight valid imports into TS6196
# errors), the visibility tags the resolvers read (@internal/@public knip doors,
# @server-only/@client-only seams), and triple-slash compiler directives (/// <reference>
# loads sibling d.ts and vite/client ambients — eating one evaporated every plugin-sdk
# global and reddened three programs). Comments narrate; these references carry meaning.
DIRECTIVE_RE = re.compile(
    r"\A///"
    r"|\b(biome-ignore|eslint-(?:disable|enable)|prettier-ignore|v8 ignore|c8 ignore"
    r"|istanbul ignore|knip)\b"
    r"|@(?:ts-expect-error|ts-ignore|ts-nocheck|public|alias|internal|deprecated|dsCard)\b"
    r"|@(?:server|client)-only\b"
    r"|[\w-]+-(?:ok|exempt|allow)\b"
    r"|@ds-[\w-]+|@orb-[\w-]+|@instrument-[\w-]+"
    r"|@link\b"
    r"|\bSAFE:",
    re.IGNORECASE,
)

# Words after which a `/` opens a regex literal rather than a division.
_KEYWORD_BEFORE_REGEX = re.compile(
    r"(?:return|typeof|instanceof|case|do|else|yield|await|throw|new|delete|void|in|of)\s*$"
)
_SPECIAL = re.compile(r"/\*|//|['\"`/]")


def _scan_quoted(text, i):
    """End of a ' or " string. JS strings cannot span a raw newline, so an unpaired
    quote (JSX prose like don't) terminates at the line break instead of eating code."""
    n = len(text)
    j = i + 1
    while j < n:
        c = text[j]
        if c == "\\":
            j += 2
            continue
        if c == text[i] or c == "\n":
            return j if c == "\n" else j + 1
        j += 1
    return n


def _scan_brace_expr(text, i):
    """Index past the `}` of a `${...}` template expression, respecting nested
    strings, templates, comments and brace depth."""
    n = len(text)
    depth = 0
    j = i
    while j < n:
        c = text[j]
        if c == "\\":
            j += 2
            continue
        if c == "{":
            depth += 1
            j += 1
            continue
        if c == "}":
            depth -= 1
            j += 1
            if depth == 0:
                return j
            continue
        if c in "\"'":
            j = _scan_quoted(text, j)
            continue
        if c == "`":
            j = _scan_template(text, j)
            continue
        if text[j + 1 : j + 2] == "/":
            if c == "/":
                k = text.find("\n", j)
                j = n if k == -1 else k
                continue
            if c == "*":
                k = text.find("*/", j + 2)
                j = n if k == -1 else k + 2
                continue
        j += 1
    return n


def _scan_template(text, i):
    n = len(text)
    j = i + 1
    while j < n:
        c = text[j]
        if c == "\\":
            j += 2
            continue
        if c == "`":
            return j + 1
        if c == "$" and text[j + 1 : j + 2] == "{":
            j = _scan_brace_expr(text, j + 1)
            continue
        j += 1
    return n


def _scan_regex(text, i):
    """End of a regex literal at i; returns i+1 when it is really a division
    (raw newline or EOF before the closing slash)."""
    n = len(text)
    j = i + 1
    in_class = False
    while j < n:
        c = text[j]
        if c == "\\":
            j += 2
            continue
        if c == "\n":
            return i + 1
        if in_class:
            if c == "]":
                in_class = False
        elif c == "[":
            in_class = True
        elif c == "/":
            return j + 1
        j += 1
    return i + 1


def scan_js(text):
    out = []
    recent = ""  # tail of emitted output, for the regex-vs-dividend decision
    pos = 0

    def push(chunk):
        nonlocal recent
        out.append(chunk)
        if chunk:
            recent = (recent + chunk)[-64:]

    while True:
        m = _SPECIAL.search(text, pos)
        if m is None:
            push(text[pos:])
            break
        push(text[pos : m.start()])
        i = m.start()
        g = m.group()
        n = len(text)
        if g == "//":
            j = text.find("\n", i)
            j = n if j == -1 else j
            span = text[i:j]
            push(span if DIRECTIVE_RE.search(span) else "")
            pos = j
        elif g == "/*":
            j = text.find("*/", i + 2)
            j = n if j == -1 else j + 2
            span = text[i:j]
            push(span if DIRECTIVE_RE.search(span) else "\n" * span.count("\n"))
            pos = j
        elif g in "'\"":
            j = _scan_quoted(text, i)
            push(text[i:j])
            pos = j
        elif g == "`":
            j = _scan_template(text, i)
            push(text[i:j])
            pos = j
        else:  # "/" — regex literal or division
            eff = recent.rstrip()
            regex = (
                not eff
                or bool(_KEYWORD_BEFORE_REGEX.search(eff))
                or not (eff[-1] in ")]}'\"`$_" or eff[-1].isalnum())
            )
            j = _scan_regex(text, i) if regex else i + 1
            push(text[i:j] if j > i + 1 else "/")
            pos = j
    return "".join(out)


def _dropped(rel):
    """Docs/reports/probes by prefix, media and prose by extension, and every path under
    a DOTTED DIRECTORY (.claude/, .github/, .codex/, .opencode/): agent scaffolding and CI
    folders are not code a reviewer reads. Dotted FILES survive — .dependency-cruiser.ts is
    imported by tooling and tests, and root dotfiles are config, which the ruling copies."""
    return (
        rel.startswith(DROP_PREFIX)
        or Path(rel).suffix.lower() in DROP_EXT
        or any(segment.startswith(".") for segment in rel.split("/")[:-1])
    )


def stripper_for(rel):
    ext = Path(rel).suffix.lower()
    if ext in STRIP_EXT and not VERBATIM_PATH_RE.search(rel):
        return scan_js
    return None


_TRAILING_WS = re.compile(r"[ \t]+$", re.MULTILINE)


def git(*args):
    return subprocess.run(
        ["git", "-C", str(REPO), *args], capture_output=True, text=True, check=True
    ).stdout


def main():
    if len(sys.argv) > 1:
        target = Path(sys.argv[1]).resolve()
    else:
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        target = Path(f"/tmp/orbweaver-mirror-{stamp}")
    if target.exists() and (not target.is_dir() or any(target.iterdir())):
        sys.exit(f"review mirror target exists and is not empty: {target}")
    target.mkdir(parents=True, exist_ok=True)
    # Reviewers annotate the mirror in place; the dir arrives with their home already made.
    (target / "notes").mkdir(exist_ok=True)

    # Cached PLUS others --exclude-standard: worktree content wins here — modified tracked
    # files copy their on-disk version, so the untracked siblings they import must arrive
    # too, or the mirror typechecks against a tree that never existed. .gitignore already
    # drew the ignore line (node_modules, dist, reports stay out).
    inventory = [
        p
        for p in git(
            "ls-files", "-z", "--cached", "--others", "--exclude-standard"
        ).split("\0")
        if p
    ]
    # A tracked file deleted on disk and not yet staged is still in the index: the mirror carries what the disk holds, so it is absent.
    inventory = [p for p in inventory if (REPO / p).exists() or (REPO / p).is_symlink()]
    head = git("rev-parse", "--short", "HEAD").strip()
    status = [s for s in git("status", "--porcelain=v1", "-z").split("\0") if s]
    dirty = sum(1 for s in status if not s.startswith("??"))
    untracked = sum(1 for s in status if s.startswith("??"))

    stripped = copied = dropped_files = mirrored_bytes = 0
    errors = []
    for rel in inventory:
        if _dropped(rel):
            dropped_files += 1
            continue
        src = REPO / rel
        dst = target / rel
        try:
            if src.is_symlink():
                dropped_files += 1
                continue
            data = src.read_bytes()
            dst.parent.mkdir(parents=True, exist_ok=True)
            if b"\0" in data:
                dst.write_bytes(data)
                copied += 1
                continue
            text = data.decode("utf-8", errors="surrogateescape")
            stripper = stripper_for(rel)
            if stripper is None:
                dst.write_text(
                    text, encoding="utf-8", errors="surrogateescape", newline=""
                )
                copied += 1
            else:
                dst.write_text(
                    _TRAILING_WS.sub("", stripper(text)),
                    encoding="utf-8",
                    errors="surrogateescape",
                    newline="",
                )
                stripped += 1
            mirrored_bytes += dst.stat().st_size
        except OSError as exc:
            errors.append(f"{rel}: {exc}")

    expected_code = [p for p in inventory if CODE_EXT_RE.search(p) and not _dropped(p)]
    missing = [p for p in expected_code if not (target / p).exists()]

    # The repo's own formatter closes up the stripping holes. Two constraints learned the
    # hard way: the repo's biome.json is copied INTO the target so discovery stays local,
    # and biome runs with cwd=target — invoked from the repo root over /tmp paths its
    # gitignore walker panics ("path is expected to be under the root") mid-format.
    formatted = None
    biome = REPO / "node_modules" / ".bin" / "biome"
    if (REPO / "biome.json").is_file() and biome.is_file():
        # The copy exists for the formatter block alone. VCS goes dark with it: the repo
        # config wants a git ignore file, and a mirror deliberately contains no dotfiles.
        config = json.loads((REPO / "biome.json").read_text(encoding="utf-8"))
        config["vcs"] = {"enabled": False}
        (target / "biome.json").write_text(
            json.dumps(config, indent=2) + "\n", encoding="utf-8"
        )
        result = subprocess.run(
            [str(biome), "format", "--write", "."],
            cwd=str(target),
            capture_output=True,
            text=True,
        )
        formatted = result.returncode
        if formatted != 0:
            errors.append(
                f"biome format exit {formatted}: {result.stderr.strip()[-400:]}"
            )
    elif (REPO / "biome.json").is_file():
        errors.append(f"biome binary not found at {biome}; mirror left unformatted")

    provenance = []
    if dirty:
        provenance.append(f"+{dirty} dirty")
    if untracked:
        provenance.append(f"+{untracked} untracked")
    print(
        f"source:  {head}"
        + (f" ({', '.join(provenance)})" if provenance else " (clean)")
    )
    print(f"target:  {target}")
    print(
        f"files:   {stripped + copied} mirrored ({stripped} stripped, {copied} verbatim), "
        f"{dropped_files} dropped, {len(errors)} errors"
    )
    print(
        f"proof:   {len(expected_code) - len(missing)}/{len(expected_code)} code files present"
    )
    print(f"size:    {mirrored_bytes / 1048576:.1f} MiB")
    if formatted is None:
        print("format:  skipped (no biome.json)")
    elif formatted == 0:
        print("format:  biome format --write ok")
    else:
        print(f"format:  biome format FAILED (exit {formatted})")
    print(
        f"review:  findings live under {target / 'notes'} — a dirty target refuses regeneration"
    )
    for line in missing[:10]:
        print(f"  MISSING {line}")
    for line in errors[:10]:
        print(f"  ERROR   {line}")
    return 1 if errors or missing else 0


if __name__ == "__main__":
    sys.exit(main())
