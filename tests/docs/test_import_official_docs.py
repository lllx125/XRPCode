"""Tests for scripts/import_official_docs.py post-processing (specs/doc.md -> Tests).

Only the pure markdown / toctree helpers are tested; they need no Sphinx.
"""
import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("import_official_docs", ROOT / "scripts" / "import_official_docs.py")
mod = importlib.util.module_from_spec(SPEC)
sys.modules["import_official_docs"] = mod
SPEC.loader.exec_module(mod)

PAGE_MAP = {"index": "index", "course/driving": "driving", "course/building_nano/nano": "nano"}
FILES = {"course/images/a.png"}


def rewrite(md: str, page_dir: str = "course", images=None) -> str:
    return mod.rewrite_links(md, page_dir, PAGE_MAP, lambda p: p in FILES, images)


# --- rewrite_links -------------------------------------------------------------


def test_root_relative_image_is_kept_and_recorded():
    images = set()
    assert rewrite("![x](course/images/a.png)", images=images) == "![x](course/images/a.png)"
    assert images == {"course/images/a.png"}


def test_page_relative_image_falls_back_to_page_folder():
    assert rewrite("![x](images/a.png)") == "![x](course/images/a.png)"


def test_page_links_are_flattened():
    assert rewrite("[D](course/driving.md)") == "[D](driving.md)"
    assert rewrite("[N](course/building_nano/nano.md#parts)") == "[N](nano.md#parts)"


def test_unknown_targets_are_unlinked_or_dropped():
    assert rewrite("[Index](genindex.md)") == "Index"
    assert rewrite("before ![gone](course/images/missing.png) after") == "before  after"


def test_absolute_links_and_anchors_are_unchanged():
    md = "[a](https://example.com/x.md) [b](#heading) [c](mailto:x@y.z)"
    assert rewrite(md) == md


# --- strip_html ----------------------------------------------------------------


def test_strip_html_removes_comments_anchor_lines_and_definition_markers():
    md = '<!-- note -->\n<a id="target"></a>\n# Title\n\n**Term**\n: definition\n\n```\n: kept in code\n```\n'
    assert mod.strip_html(md) == "# Title\n\n**Term**\ndefinition\n\n```\n: kept in code\n```\n"


def test_strip_html_keeps_inline_html_and_renames_default_fences():
    assert mod.strip_html("a <b>bold</b> line\n") == "a <b>bold</b> line\n"
    assert mod.strip_html("```default\nx = 1\n```\n") == "```python\nx = 1\n```\n"
    assert mod.strip_html("```pycon\n>>> 1\n```\n") == "```python\n>>> 1\n```\n"
    assert mod.strip_html("```weird\nx\n```\n") == "```text\nx\n```\n"


# --- normalize_headings --------------------------------------------------------


def test_first_h1_is_title_and_later_headings_are_demoted():
    title, body = mod.normalize_headings("![i](a.png)\n\n# A\n\ntext\n\n# B\n\n## C\n\n###### D\n")
    assert title == "A"
    assert body == "![i](a.png)\n\ntext\n\n## B\n\n### C\n\n###### D\n"


def test_headings_inside_code_fences_are_ignored():
    title, body = mod.normalize_headings("# A\n\n```\n# comment\n```\n")
    assert title == "A"
    assert "# comment" in body and "## comment" not in body


def test_page_without_h1_has_no_title():
    assert mod.normalize_headings("## Only\n\ntext\n") == (None, "## Only\n\ntext\n")


# --- fix_anchors ---------------------------------------------------------------


def test_fix_anchors_unlinks_missing_and_keeps_matching():
    pages = {
        "api": "## Encoder\n\nSee [Encoder](#XRPLib.encoder.Encoder) and [E](#encoder).\n",
        "other": "Go to [E](api.md#encoder) or [X](api.md#nothing) or [P](api.md).\n",
    }
    out = mod.fix_anchors(pages)
    assert out["api"] == "## Encoder\n\nSee Encoder and [E](#encoder).\n"
    assert out["other"] == "Go to [E](api.md#encoder) or X or [P](api.md).\n"


def test_fix_anchors_handles_links_inside_headings():
    # Unlinking inside the heading changes its slug; the second pass sees the new slug.
    pages = {"api": "## f(x: [Enc](#XRPLib.Enc))\n\n[f](#fx-enc)\n"}
    assert mod.fix_anchors(pages)["api"] == "## f(x: Enc)\n\n[f](#fx-enc)\n"


# --- toctrees ------------------------------------------------------------------

INDEX_RST = """\
Title
=====

.. toctree::
   :maxdepth: 1
   :hidden:
   :caption: Getting started

   self
   course/driving.rst

.. toctree::
    :caption: Links

    XRP Forum <https://xrp.discourse.group>
    Nano build <course/building_nano/nano>

Trailing text.
"""


def test_parse_toctrees():
    assert mod.parse_toctrees(INDEX_RST) == [
        ("Getting started", ["course/driving"]),
        ("Links", ["course/building_nano/nano"]),
    ]


def test_meta_pages_with_separators_and_unlisted_pages():
    page_map = dict(PAGE_MAP, **{"course/extra": "extra"})
    pages = mod.meta_pages(mod.parse_toctrees(INDEX_RST), page_map, True)
    assert pages == ["index", "---Getting started---", "driving", "---Links---", "nano", "---Other---", "extra"]


def test_redirect_root_is_detected():
    assert mod.is_redirect_root(".. meta::\n   :http-equiv=refresh: 0; url=course/introduction.html\n")
    assert not mod.is_redirect_root(INDEX_RST)
