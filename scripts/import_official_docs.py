#!/usr/bin/env python3
"""Import Open-STEM's official XRP docs into docs/xrp-official-docs/.

Spec: specs/doc.md, section "Official docs import" (issue #46).

The official XRP User's Guide and the XRPLib API reference are Sphinx
(reStructuredText) projects. This dev tool clones them, converts them to
Markdown with `sphinx-markdown-builder`, cleans the result so it fits our
plain-markdown docs folder, and writes it to `docs/xrp-official-docs/`.
The output is committed; re-run the script to refresh it:

    python3 -m venv /tmp/docs-venv
    /tmp/docs-venv/bin/pip install -r scripts/requirements-docs-import.txt
    /tmp/docs-venv/bin/python scripts/import_official_docs.py

`--src NAME=PATH` uses a local checkout instead of cloning (NAME is
`users-guide` or `xrplib`).
"""

from __future__ import annotations

import argparse
import datetime
import json
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "docs" / "xrp-official-docs"

# check_docs.py lives next to this script; reuse its GitHub slug rules so the
# anchors we keep are exactly the ones the link checker accepts.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_docs  # noqa: E402


MIT_NOTICE = """\
The XRPLib repository is licensed under GPL-3.0 (its `LICENSE.txt`), the same
license as this site. Its documentation pages (`docs/*.rst`) are additionally
marked MIT:

```text
Copyright (c) 2023 Open STEM Authors for WPI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```"""


@dataclass(frozen=True)
class Source:
    """One upstream Sphinx project to import."""

    name: str  # folder name under docs/xrp-official-docs/
    title: str  # folder title shown in the docs navigation
    repo: str  # GitHub URL, cloned with --depth 1
    sphinx_root: str  # folder of conf.py / index.rst inside the repo
    site: str  # official published site (the up-to-date version), ends with "/"
    license: str  # SPDX id, for the section home page
    license_note: str  # markdown shown under Licenses on the section home page


SOURCES = [
    Source(
        name="users-guide",
        title="XRP User's Guide",
        repo="https://github.com/Open-STEM/XRPUsersGuide",
        sphinx_root=".",
        site="https://xrpusersguide.readthedocs.io/en/latest/",
        license="GPL-3.0",
        license_note="Licensed under GPL-3.0, the same license as this site.",
    ),
    Source(
        name="xrplib",
        title="XRPLib API",
        repo="https://github.com/Open-STEM/XRP_MicroPython",
        sphinx_root="docs",
        site="https://open-stem.github.io/XRP_MicroPython/",
        license="GPL-3.0 (doc pages MIT)",
        license_note=MIT_NOTICE,
    ),
]

SECTION_TITLE = "XRP Official Docs"

# --------------------------------------------------------------------------
# Markdown helpers
# --------------------------------------------------------------------------

# `[text](target)` or `![alt](target)`. Link text may itself contain `*` etc.
# but not `]`; targets never contain spaces or `)` in Sphinx output.
LINK_RE = re.compile(r"(!?)\[([^\]]*)\]\(([^)\s]+)\)")
SCHEME_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
FENCE_RE = re.compile(r"^\s*(```|~~~)")


def _outside_fences(lines: list[str]):
    """Yields (index, line) for lines outside fenced code blocks."""
    in_fence = False
    for i, line in enumerate(lines):
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if not in_fence:
            yield i, line


def rewrite_links(
    md: str,
    page_dir: str,
    page_map: dict[str, str],
    file_exists,
    images: set[str] | None = None,
) -> str:
    """Rewrites link and image targets of one generated page (spec step 1).

    - `page_dir`: the page's folder inside the Sphinx root ("" or "course").
    - `page_map`: upstream docname ("course/driving") -> flattened name ("driving").
    - `file_exists(path)`: whether a path relative to the Sphinx root is a file.
    - `images`: if given, receives the root-relative path of every kept image.

    sphinx-markdown-builder writes targets relative to the Sphinx root; a few
    may be relative to the page, so both are tried (root first).
    """

    def candidates(path: str) -> list[str]:
        out = [posixpath.normpath(path)]
        if page_dir:
            out.append(posixpath.normpath(posixpath.join(page_dir, path)))
        return out

    def replace(m: re.Match) -> str:
        bang, text, target = m.groups()
        if SCHEME_RE.match(target) or target.startswith("#"):
            return m.group(0)  # absolute URL or in-page anchor: handled elsewhere
        path, _, frag = target.partition("#")
        for cand in candidates(path):
            if bang:
                if file_exists(cand):
                    if images is not None:
                        images.add(cand)
                    return f"![{text}]({cand})"
            elif cand.endswith(".md") and cand[:-3] in page_map:
                new = page_map[cand[:-3]] + ".md"
                return f"[{text}]({new}#{frag})" if frag else f"[{text}]({new})"
        # Neither an image nor a page (genindex, search, missing file): unlink.
        return "" if bang else text

    return LINK_RE.sub(replace, md)


def strip_html(md: str) -> str:
    """Removes HTML comments, `<a id="..."></a>` lines and `: ` definition markers (spec step 2).

    Definition lists (`term` / `: definition`) are not GitHub markdown, so the
    definition simply becomes the next line after the term.
    """
    md = re.sub(r"<!--.*?-->[ \t]*\n?", "", md, flags=re.S)
    md = re.sub(r'^[ \t]*<a id="[^"]*"></a>[ \t]*\n', "", md, flags=re.M)
    lines = md.split("\n")
    for i, line in _outside_fences(lines):
        if line.startswith(": "):
            lines[i] = line[2:]
    md = "\n".join(lines)
    return re.sub(r"^(\s*)```(\S+)\s*$", lambda m: m.group(1) + "```" + fence_language(m.group(2)), md, flags=re.M)


# Fence languages the site's highlighter (Shiki) is known to load; an unknown
# name fails the whole site build.
KNOWN_LANGUAGES = {"python", "text", "json", "bash", "shell", "javascript", "typescript", "c", "cpp", "yaml"}
# Sphinx names -> site names ("default" is Sphinx's default highlight language,
# Python; "pycon" is a Python console session).
LANGUAGE_ALIASES = {"default": "python", "python3": "python", "py": "python", "pycon": "python", "console": "shell", "sh": "bash"}


def fence_language(name: str) -> str:
    """Maps a Sphinx code-block language to one the site can highlight (else `text`)."""
    name = LANGUAGE_ALIASES.get(name.lower(), name.lower())
    return name if name in KNOWN_LANGUAGES else "text"


def normalize_headings(md: str) -> tuple[str | None, str]:
    """Takes the first H1 as the page title and nests later headings (spec step 3).

    Returns (title or None, body). The title line is removed from the body;
    every later heading gets one more `#` (at most six), because Sphinx turns
    sibling top-level sections into extra H1s.
    """
    lines = md.split("\n")
    title = None
    title_index = None
    for i, line in _outside_fences(lines):
        m = HEADING_RE.match(line)
        if not m:
            continue
        hashes, text = m.groups()
        if title is None and len(hashes) == 1:
            title, title_index = text, i
        elif title is not None:
            lines[i] = "#" * min(len(hashes) + 1, 6) + " " + text
    if title_index is not None:
        del lines[title_index]
        # Drop the blank line that followed the title, if any.
        if title_index < len(lines) and lines[title_index].strip() == "":
            del lines[title_index]
    return title, "\n".join(lines)


def heading_slugs(md: str) -> set[str]:
    """Anchors of a page with check_docs.py's GitHub rules (duplicates get -1, -2)."""
    seen: dict[str, int] = {}
    slugs: set[str] = set()
    for _, line in _outside_fences(md.split("\n")):
        m = HEADING_RE.match(line)
        if not m:
            continue
        slug = check_docs.github_slug(check_docs.strip_inline(m.group(2)))
        count = seen.get(slug, 0)
        seen[slug] = count + 1
        slugs.add(slug if count == 0 else f"{slug}-{count}")
    return slugs


def fix_anchors(pages: dict[str, str]) -> dict[str, str]:
    """Unlinks anchor links whose anchor is not a heading of the target (spec step 4).

    `pages` maps flattened page name -> markdown. Unlinking a link inside a
    heading changes that heading's slug, so this repeats until nothing changes.
    """
    pages = dict(pages)
    for _ in range(5):
        slugs = {name: heading_slugs(md) for name, md in pages.items()}
        changed = False
        for name, md in pages.items():

            def replace(m: re.Match, name=name) -> str:
                bang, text, target = m.groups()
                if bang or SCHEME_RE.match(target) or "#" not in target:
                    return m.group(0)
                path, _, frag = target.partition("#")
                other = name if path == "" else path[:-3] if path.endswith(".md") else None
                if other in slugs and frag not in slugs[other]:
                    return text
                return m.group(0)

            new = LINK_RE.sub(replace, md)
            if new != md:
                pages[name] = new
                changed = True
        if not changed:
            break
    return pages


# --------------------------------------------------------------------------
# Upstream index.rst: toctrees -> meta.json
# --------------------------------------------------------------------------


def parse_toctrees(index_rst: str) -> list[tuple[str | None, list[str]]]:
    """Returns [(caption, [docname, ...]), ...] for each `.. toctree::` in order.

    Skips `self` entries and external `Name <https://...>` entries; a titled
    entry `Name <doc>` gives `doc`; a `.rst` suffix is dropped.
    """
    trees: list[tuple[str | None, list[str]]] = []
    lines = index_rst.split("\n")
    i = 0
    while i < len(lines):
        if not re.match(r"^\s*\.\. toctree::", lines[i]):
            i += 1
            continue
        base_indent = len(lines[i]) - len(lines[i].lstrip())
        caption: str | None = None
        entries: list[str] = []
        i += 1
        while i < len(lines):
            line = lines[i]
            stripped = line.strip()
            indent = len(line) - len(line.lstrip())
            if stripped and indent <= base_indent:
                break  # dedented: the directive is over
            i += 1
            if not stripped:
                continue
            opt = re.match(r"^:(\w+):\s*(.*)$", stripped)
            if opt:
                if opt.group(1) == "caption":
                    caption = opt.group(2).strip()
                continue
            titled = re.match(r"^(.*?)\s*<(.+)>$", stripped)
            doc = titled.group(2) if titled else stripped
            if doc == "self" or SCHEME_RE.match(doc):
                continue
            entries.append(doc[:-4] if doc.endswith(".rst") else doc)
        trees.append((caption, entries))
    return trees


def is_redirect_root(index_rst: str) -> bool:
    """The upstream root page only redirects (the User's Guide's index.rst)."""
    return "http-equiv=refresh" in index_rst


def meta_pages(trees, page_map: dict[str, str], has_index: bool) -> list[str]:
    """fumadocs `pages` list: captions become `---Caption---` separators."""
    pages = ["index"] if has_index else []
    listed: set[str] = set()
    for caption, entries in trees:
        names = [page_map[d] for d in entries if d in page_map and page_map[d] not in listed]
        if not names:
            continue
        if caption:
            pages.append(f"---{caption}---")
        pages.extend(names)
        listed.update(names)
    rest = sorted(n for n in page_map.values() if n not in listed and n != "index")
    if rest:
        pages.append("---Other---")
        pages.extend(rest)
    return pages


# --------------------------------------------------------------------------
# Sphinx run
# --------------------------------------------------------------------------

# Our Sphinx extension: teaches sphinx-markdown-builder the upstream nodes it
# does not know (videos, generic admonitions, captions, raw <img> HTML).
TRANSLATOR_EXT = r'''
import os, posixpath, re
from docutils import nodes
from sphinx_markdown_builder.translator import MarkdownTranslator


class OfficialDocsTranslator(MarkdownTranslator):
    def _block(self, text):
        self.add(text, prefix_eol=2, suffix_eol=2)
        raise nodes.SkipNode

    def visit_youtube(self, node):
        self._block(f"[Video on YouTube](https://www.youtube.com/watch?v={node['id']})")

    def visit_video_node(self, node):
        for src, _type, is_remote in node.get("sources", []):
            if is_remote or re.match(r"^https?://", src):
                self._block(f"[Video]({src})")
        raise nodes.SkipNode

    def visit_admonition(self, node):
        # Generic `.. admonition:: Title`: a block quote starting with the title.
        title = node.next_node(nodes.title)
        body = [c.astext() for c in node.children if not isinstance(c, nodes.title)]
        lines = [f"**{title.astext()}**"] if title else []
        for para in body:
            lines.append("")
            lines.extend(para.split("\n"))
        self._block("\n".join("> " + l if l else ">" for l in lines))

    def visit_caption(self, node):
        self._block(f"*{node.astext()}*")

    def visit_meta(self, node):
        raise nodes.SkipNode

    def visit_raw(self, node):
        # Keep only <img> tags, as markdown images resolved from the page's folder.
        if "html" not in node.get("format", "").split():
            raise nodes.SkipNode
        source = node.get("source") or self.document.get("source", "")
        page_dir = os.path.relpath(os.path.dirname(source), str(self.builder.srcdir))
        page_dir = "" if page_dir == "." else page_dir.replace(os.sep, "/")
        imgs = re.findall(r'<img[^>]*\bsrc="([^"]+)"', node.astext())
        if not imgs:
            raise nodes.SkipNode
        self._block("\n\n".join(
            f"![]({posixpath.normpath(posixpath.join(page_dir, s))})" for s in imgs))


def setup(app):
    app.set_translator("markdown", OfficialDocsTranslator, override=True)
    return {"parallel_read_safe": True}
'''

CONF_WRAPPER = '''
import os, sys
_upstream = {upstream!r}
_cwd = os.getcwd()
os.chdir(_upstream)
sys.path.insert(0, {tmp!r})
exec(compile(open("conf.py", encoding="utf-8").read(), os.path.join(_upstream, "conf.py"), "exec"))
os.chdir(_cwd)
extensions = list(globals().get("extensions", [])) + ["sphinx_markdown_builder", "_official_docs_md"]
templates_path = []
html_static_path = []
'''


def run_sphinx(sphinx_root: Path, out: Path, tmp: Path) -> None:
    """Builds `sphinx_root` to markdown in `out` with our wrapper conf and translator."""
    confdir = tmp / "conf"
    confdir.mkdir()
    (tmp / "_official_docs_md.py").write_text(TRANSLATOR_EXT, encoding="utf-8")
    (confdir / "conf.py").write_text(
        CONF_WRAPPER.format(upstream=str(sphinx_root), tmp=str(tmp)), encoding="utf-8"
    )
    subprocess.run(
        [sys.executable, "-m", "sphinx", "-b", "markdown", "-q", "-c", str(confdir), str(sphinx_root), str(out)],
        check=True,
    )


def git(*args: str, cwd: Path | None = None) -> str:
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


# --------------------------------------------------------------------------
# Images
# --------------------------------------------------------------------------

MAX_IMAGE_WIDTH = 1000  # px; upstream photos are up to 4000 px wide


def is_animated(path: Path) -> bool:
    """An animated GIF (kept upstream, see import_source)."""
    from PIL import Image

    if path.suffix.lower() != ".gif":
        return False  # camera JPEGs (MPO) also report several frames
    with Image.open(path) as im:
        return getattr(im, "n_frames", 1) > 1


def copy_image(source: Path, target: Path) -> None:
    """Copies a still image, downscaled to MAX_IMAGE_WIDTH and re-encoded.

    The format and file name stay the same so links need no change; if
    re-encoding would not make the file smaller, the original bytes are kept.
    """
    import io

    from PIL import Image

    original = source.read_bytes()
    with Image.open(io.BytesIO(original)) as im:
        if im.width > MAX_IMAGE_WIDTH:
            im = im.resize((MAX_IMAGE_WIDTH, round(im.height * MAX_IMAGE_WIDTH / im.width)), Image.LANCZOS)
        out = io.BytesIO()
        suffix = source.suffix.lower()
        if suffix in (".jpg", ".jpeg"):
            im.convert("RGB").save(out, "JPEG", quality=80, optimize=True)
        elif suffix == ".png":
            im.save(out, "PNG", optimize=True)
        elif suffix == ".gif":
            im.save(out, "GIF", optimize=True)
        else:
            out = None
    data = out.getvalue() if out is not None and out.tell() < len(original) else original
    target.write_bytes(data)


# --------------------------------------------------------------------------
# Import of one source
# --------------------------------------------------------------------------


def cached_notice(page_title: str, url: str, folder_title: str) -> str:
    return f"> Cached copy of [{page_title}]({url}) from the official {folder_title}; it may be out of date."


def frontmatter(title: str) -> str:
    return "---\ntitle: " + json.dumps(title, ensure_ascii=False) + "\n---\n\n"


def import_source(src: Source, checkout: Path, tmp: Path) -> dict:
    """Converts one source into OUT_DIR/<name>/; returns info for the section home."""
    sphinx_root = (checkout / src.sphinx_root).resolve()
    built = tmp / f"build-{src.name}"
    work = tmp / f"work-{src.name}"
    work.mkdir()
    run_sphinx(sphinx_root, built, work)

    # Every generated page, keyed by upstream docname ("course/driving").
    docnames = sorted(str(p.relative_to(built).with_suffix("")).replace("\\", "/") for p in built.rglob("*.md"))
    docnames = [d for d in docnames if not d.startswith("_")]
    index_rst = (sphinx_root / "index.rst").read_text(encoding="utf-8")
    redirect = is_redirect_root(index_rst)
    if redirect:
        docnames.remove("index")

    page_map: dict[str, str] = {}
    for d in docnames:
        flat = posixpath.basename(d)
        if flat in page_map.values():
            sys.exit(f"{src.name}: two upstream pages flatten to {flat}.md")
        page_map[d] = flat

    def file_exists(rel: str) -> bool:
        return (sphinx_root / rel).is_file()

    images: set[str] = set()
    titles: dict[str, str] = {}
    bodies: dict[str, str] = {}
    for d, flat in page_map.items():
        md = (built / f"{d}.md").read_text(encoding="utf-8")
        md = rewrite_links(md, posixpath.dirname(d), page_map, file_exists, images)
        md = strip_html(md)
        title, body = normalize_headings(md)
        titles[flat] = title or flat
        bodies[flat] = body
    bodies = fix_anchors(bodies)

    # Animated GIFs stay upstream (they are most of the size and do not shrink):
    # link them at the imported commit instead of copying them.
    has_git = (checkout / ".git").exists()
    full_sha = git("rev-parse", "HEAD", cwd=checkout) if has_git else "HEAD"
    raw_base = src.repo.replace("https://github.com/", "https://raw.githubusercontent.com/") + f"/{full_sha}/"
    for rel in sorted(images):
        if is_animated(sphinx_root / rel):
            images.discard(rel)
            url = raw_base + posixpath.normpath(posixpath.join(src.sphinx_root, rel))
            bodies = {name: md.replace(f"]({rel})", f"]({url})") for name, md in bodies.items()}

    dest = OUT_DIR / src.name
    dest.mkdir(parents=True)
    for d, flat in page_map.items():
        url = src.site + ("" if d == "index" else d + ".html")
        notice = cached_notice(titles[flat], url, src.title)
        body = bodies[flat].strip("\n")
        (dest / f"{flat}.md").write_text(frontmatter(titles[flat]) + notice + "\n\n" + body + "\n", encoding="utf-8")
    for rel in sorted(images):
        target = dest / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        copy_image(sphinx_root / rel, target)

    if redirect:
        # Generated folder home: title, notice, list of pages in navigation order.
        listing = [
            f"- [{titles[p]}]({p}.md)"
            for p in meta_pages(parse_toctrees(index_rst), page_map, False)
            if not p.startswith("---")
        ]
        notice = f"> Cached copy of the official [{src.title}]({src.site}); it may be out of date."
        (dest / "index.md").write_text(
            frontmatter(src.title) + notice + "\n\n" + "\n".join(listing) + "\n", encoding="utf-8"
        )

    meta = {"title": src.title, "pages": meta_pages(parse_toctrees(index_rst), page_map, True)}
    (dest / "meta.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    sha = full_sha[:7] if has_git else "unknown"
    return {"source": src, "sha": sha}


def write_section_home(infos: list[dict], today: str) -> None:
    """docs/xrp-official-docs/index.md and meta.json (the section home)."""
    lines = [
        f"# {SECTION_TITLE}",
        "",
        "> **This is a cached copy and may be out of date.** These pages are converted from",
        "> Open-STEM's official XRP documentation and refreshed by hand. For the latest version,",
        "> read the official sites: "
        + ", ".join(f"[{i['source'].title}]({i['source'].site})" for i in infos)
        + ".",
        "",
        "| Docs | Official site | Upstream | Commit | Imported | License |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for i in infos:
        s = i["source"]
        lines.append(
            f"| [{s.title}]({s.name}/index.md) | {s.site} | {s.repo} | `{i['sha']}` | {today} | {s.license} |"
        )
    lines += [
        "",
        "## Licenses",
        "",
        "Both sources are open source and compatible with this site's GPL-3.0 license.",
        "",
    ]
    for i in infos:
        s = i["source"]
        lines.append(f"### {s.title}")
        lines += ["", f"Source: {s.repo}", "", s.license_note]
        lines.append("")
    lines += [
        "## Updating",
        "",
        "Do not edit these pages here: they are generated by `scripts/import_official_docs.py`.",
        "Fix the official docs upstream, then re-run the script.",
        "",
    ]
    (OUT_DIR / "index.md").write_text("\n".join(lines), encoding="utf-8")
    meta = {"title": SECTION_TITLE, "pages": ["index"] + [i["source"].name for i in infos]}
    (OUT_DIR / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--src", action="append", default=[], metavar="NAME=PATH", help="use a local checkout")
    args = parser.parse_args(argv)
    local = dict(s.split("=", 1) for s in args.src)

    try:
        import PIL  # noqa: F401
        import sphinx_markdown_builder  # noqa: F401
    except ImportError:
        sys.exit("sphinx-markdown-builder or Pillow is missing: pip install -r scripts/requirements-docs-import.txt")

    with tempfile.TemporaryDirectory() as tmpname:
        tmp = Path(tmpname)
        if OUT_DIR.exists():
            shutil.rmtree(OUT_DIR)
        OUT_DIR.mkdir(parents=True)
        infos = []
        for src in SOURCES:
            if src.name in local:
                checkout = Path(local[src.name]).resolve()
            else:
                checkout = tmp / f"clone-{src.name}"
                git("clone", "-q", "--depth", "1", src.repo, str(checkout))
            print(f"importing {src.title} from {checkout}")
            infos.append(import_source(src, checkout, tmp))
        write_section_home(infos, datetime.date.today().isoformat())

    result = subprocess.run([sys.executable, str(REPO_ROOT / "scripts" / "check_docs.py"), str(OUT_DIR)])
    return result.returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
