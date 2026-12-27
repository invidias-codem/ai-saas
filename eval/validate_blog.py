"""Read NUL-delimited changed paths from git. Only validate published MDX."""
from datetime import date
from pathlib import Path
import re
import sys

import yaml
from blog_quality import deterministic_checks, EXPECTED_AUTHOR

CATEGORIES = set("ai-memory ai-productivity integrations industry-insights security "
                 "tutorials updates ai-architecture engineering".split())


def validate(text):
    match = re.fullmatch(r"---\n(.*?)\n---\n(.*)", text, re.S)
    if not match:
        raise ValueError("Expected YAML frontmatter")
    meta = yaml.safe_load(match[1])
    if not isinstance(meta, dict):
        raise ValueError("Expected a metadata mapping")
    for key in ("draft", "featured"):
        if key in meta and type(meta[key]) is not bool:
            raise ValueError(f"Invalid {key} flag")
    if meta.get("draft"):
        return
    for key in ("title", "description", "publishedAt", "category", "author"):
        if not isinstance(meta.get(key), str) or not meta[key].strip():
            raise ValueError(f"Missing or invalid {key}")
    if meta["author"] != EXPECTED_AUTHOR or meta["category"] not in CATEGORIES:
        raise ValueError("Unknown byline or category")
    for key in ("publishedAt", "updatedAt"):
        if key in meta:
            stamp = meta[key]
            if not isinstance(stamp, str) or date.fromisoformat(stamp).isoformat() != stamp:
                raise ValueError(f"Use a quoted YYYY-MM-DD for {key}")
    tags = meta.get("tags")
    if not isinstance(tags, list) or not tags or not all(isinstance(t, str) and t.strip() for t in tags):
        raise ValueError("Use a list of nonempty tags")
    if re.search(r"<\s*/?\s*script\b", text, re.I):
        raise ValueError("Unexpected script tag")
    _, issues, _, _ = deterministic_checks(text)
    if issues:
        raise ValueError(", ".join(issues))


def main():
    failed = False
    for name in sys.stdin.buffer.read().decode().split("\0"):
        if not name.endswith(".mdx"):
            continue
        path = Path(name)
        try:
            if (path.is_symlink() or path.parent != Path("content/blog")
                    or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*\.mdx", name.split("/")[-1])):
                raise ValueError("Use a regular file with a lowercase slug")
            validate(path.read_text(encoding="utf-8"))
            print(f"Checked {name!r}")
        except (ValueError, OSError, yaml.YAMLError) as error:
            print(f"Invalid post {name!r}: {error}", file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
