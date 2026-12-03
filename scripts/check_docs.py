#!/usr/bin/env python3
"""Link and structure checker for the `docs/` folder (specs/doc.md -> scripts/check_docs.py).

Usage: check_docs.py [docs_dir]      (default: docs/)

Prints `file:line: error|warning: message` for every problem and exits 1 if there is
at least one error. Warnings never change the exit code. A missing or empty folder passes.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

LINK_RE = re.compile(r"(!?)\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
FENCE_RE = re.compile(r"^\s*(```|~~~)")
EXTERNAL_RE = re.compile(r"^([a-zA-Z][a-zA-Z0-9+.-]*:|//)")


def github_slug(text: str) -> str:
    """GitHub's heading anchor: lowercase, spaces -> '-', punctuation except '-' and '_' removed."""
    text = text.strip().lower()
    out = []
    for ch in text:
        if ch == " ":
            out.append("-")
        elif ch.isalnum() or ch in "-_":
            out.append(ch)
    return "".join(out)


def strip_inline(text: str) -> str:
    """Heading text as rendered: links reduced to their label, emphasis markers dropped."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    return text.replace("`", "").replace("**", "").replace("*", "")


def content_lines(path: Path):
    """Yields (line_number, text) for every line outside fenced code blocks."""
    in_fence = False
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if not in_fence:
            yield number, line


def anchors_of(path: Path, cache: dict[Path, set[str]]) -> set[str]:
    """All heading anchors of a markdown file; duplicates get -1, -2, ..."""
    if path in cache:
        return cache[path]
    seen: dict[str, int] = {}
    anchors: set[str] = set()
    for _, line in content_lines(path):
        m = HEADING_RE.match(line)
        if not m:
            continue
        slug = github_slug(strip_inline(m.group(2)))
        count = seen.get(slug, 0)
        seen[slug] = count + 1
        anchors.add(slug if count == 0 else f"{slug}-{count}")
    cache[path] = anchors
    return anchors


def has_title(path: Path) -> bool:
    """True when the page has a frontmatter title or a `# H1` line (else titled by file name)."""
    text = path.read_text(encoding="utf-8")
    fm = re.match(r"^---\s*\n(.*?)\n---\s*(\n|$)", text, re.S)
    if fm and re.search(r"^title\s*:", fm.group(1), re.M):
        return True
    return any(re.match(r"^#\s+\S", line) for _, line in content_lines(path))


def check(docs: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    if not docs.is_dir():
        return errors, warnings
    anchor_cache: dict[Path, set[str]] = {}

    def rel(p: Path) -> str:
        return p.relative_to(docs).as_posix() if p != docs else "."

    for path in sorted(docs.rglob("*")):
        if path.is_dir():
            continue
        if path.suffix == ".mdx":
            errors.append(f"{rel(path)}:1: error: .mdx is not allowed (use plain .md)")
        elif path.name == "meta.json":
            check_meta(path, rel, errors, warnings)
        elif path.suffix == ".md":
            check_page(path, docs, rel, errors, warnings, anchor_cache)
    return errors, warnings


def check_meta(path: Path, rel, errors: list[str], warnings: list[str]) -> None:
    try:
        meta = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        errors.append(f"{rel(path)}:{exc.lineno}: error: invalid JSON ({exc.msg})")
        return
    listed = [p for p in meta.get("pages", []) if isinstance(p, str)] if isinstance(meta, dict) else []
    folder = path.parent
    for entry in listed:
        name = entry.lstrip("!")
        if "..." in name or name.startswith("---"):
            continue  # fumadocs "rest" / "extract" / separator syntax, not a page
        if not ((folder / f"{name}.md").exists() or (folder / name).is_dir()):
            line = next((i for i, l in enumerate(path.read_text().splitlines(), 1) if f'"{entry}"' in l), 1)
            errors.append(f"{rel(path)}:{line}: error: meta.json lists missing page '{entry}'")
    # Pages not listed are hidden from navigation unless there is a "..." entry.
    if "pages" in meta and not any("..." in p for p in listed):
        listed_names = {p.lstrip("!") for p in listed}
        for page in sorted(folder.glob("*.md")):
            if page.stem not in listed_names:
                warnings.append(f"{rel(page)}:1: warning: page is not listed in meta.json (hidden from navigation)")


def check_page(path: Path, docs: Path, rel, errors: list[str], warnings: list[str], cache) -> None:
    if not has_title(path):
        warnings.append(f"{rel(path)}:1: warning: no frontmatter title or # heading (titled from the file name)")
    for number, line in content_lines(path):
        for m in LINK_RE.finditer(line):
            target = m.group(2)
            if EXTERNAL_RE.match(target):
                continue
            file_part, _, anchor = target.partition("#")
            dest = path if not file_part else (path.parent / file_part).resolve()
            if file_part and not dest.exists():
                kind = "image" if m.group(1) else "link"
                errors.append(f"{rel(path)}:{number}: error: {kind} to missing file '{file_part}'")
                continue
            if anchor and dest.suffix == ".md" and dest.is_file():
                if anchor not in anchors_of(dest, cache):
                    errors.append(f"{rel(path)}:{number}: error: link to missing heading '#{anchor}' in {dest.name}")


def main(argv: list[str]) -> int:
    docs = Path(argv[1] if len(argv) > 1 else "docs")
    errors, warnings = check(docs)
    for message in errors + warnings:
        print(message)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
