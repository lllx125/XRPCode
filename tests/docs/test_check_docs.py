"""Tests for scripts/check_docs.py (specs/doc.md -> Tests)."""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "check_docs.py"


def run(docs: Path):
    """Runs the checker; returns (exit code, output lines)."""
    result = subprocess.run([sys.executable, str(SCRIPT), str(docs)], capture_output=True, text=True)
    return result.returncode, result.stdout.splitlines()


def write(docs: Path, rel: str, text: str) -> None:
    path = docs / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def test_valid_tree_passes(tmp_path):
    write(tmp_path, "index.md", "# Home\n\nSee [B](sub/b.md#second-part) and ![img](sub/p.png).\n")
    write(tmp_path, "sub/b.md", "# B\n\n## Second part\n\nText\n")
    write(tmp_path, "sub/p.png", "x")
    write(tmp_path, "sub/meta.json", '{"title": "Sub", "pages": ["b"]}')
    assert run(tmp_path) == (0, [])


def test_empty_and_missing_folder_pass(tmp_path):
    assert run(tmp_path)[0] == 0
    assert run(tmp_path / "nope")[0] == 0


def test_mdx_file_is_an_error(tmp_path):
    write(tmp_path, "a.mdx", "# A\n")
    code, out = run(tmp_path)
    assert code == 1 and out[0].startswith("a.mdx:1: error:")


def test_invalid_meta_json(tmp_path):
    write(tmp_path, "meta.json", '{"pages": [\n')
    code, out = run(tmp_path)
    assert code == 1 and "meta.json:" in out[0] and "error" in out[0]


def test_meta_lists_missing_page(tmp_path):
    write(tmp_path, "a.md", "# A\n")
    write(tmp_path, "meta.json", '{\n"pages": [\n"a",\n"ghost"\n]}')
    code, out = run(tmp_path)
    assert code == 1 and out == ["meta.json:4: error: meta.json lists missing page 'ghost'"]


def test_missing_link_and_image_targets_report_line(tmp_path):
    write(tmp_path, "a.md", "# A\n\ntext\n[x](gone.md)\n![y](gone.png)\n```\n[ignored](nope.md)\n```\n")
    code, out = run(tmp_path)
    assert code == 1
    assert out == [
        "a.md:4: error: link to missing file 'gone.md'",
        "a.md:5: error: image to missing file 'gone.png'",
    ]


def test_anchor_checks_use_github_slugs_and_duplicates(tmp_path):
    write(tmp_path, "other.md", "# Other\n\n## A heading\n\n## A heading\n\n## What's up? (v2)\n")
    write(
        tmp_path,
        "a.md",
        "# A\n[1](other.md#a-heading)\n[2](other.md#a-heading-1)\n[3](other.md#a-heading-2)\n"
        "[4](other.md#whats-up-v2)\n[5](#a)\n[6](#missing)\n",
    )
    code, out = run(tmp_path)
    assert code == 1
    assert out == [
        "a.md:4: error: link to missing heading '#a-heading-2' in other.md",
        "a.md:7: error: link to missing heading '#missing' in a.md",
    ]


def test_external_links_are_ignored(tmp_path):
    write(tmp_path, "a.md", "# A\n[x](https://example.com/none.md#x) [m](mailto:a@b.c)\n")
    assert run(tmp_path) == (0, [])


def test_warnings_do_not_change_exit_code(tmp_path):
    write(tmp_path, "listed.md", "# Listed\n")
    write(tmp_path, "hidden.md", "# Hidden\n")
    write(tmp_path, "untitled.md", "no heading here\n")
    write(tmp_path, "meta.json", '{"pages": ["listed"]}')
    code, out = run(tmp_path)
    assert code == 0
    assert any("hidden.md" in l and "warning" in l for l in out)
    assert any("untitled.md" in l and "warning" in l and "file name" in l for l in out)


def test_rest_entry_suppresses_unlisted_warning(tmp_path):
    write(tmp_path, "a.md", "# A\n")
    write(tmp_path, "b.md", "# B\n")
    write(tmp_path, "meta.json", '{"pages": ["a", "..."]}')
    assert run(tmp_path) == (0, [])


def test_real_docs_folder_passes():
    code, out = run(ROOT / "docs")
    assert code == 0, out
