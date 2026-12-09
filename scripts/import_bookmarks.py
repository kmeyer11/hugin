#!/usr/bin/env python3
"""Add new bookmarks from the Safari folder "hugin" to data/tools.yaml.

Subfolders map to categories by id or by Danish/English name. Bookmarks
already in the file (same URL) are skipped. New entries get review: true.
Uses only the standard library.
"""

from __future__ import annotations

import argparse
import json
import plistlib
import re
import shutil
import sys
import tempfile
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATA = ROOT / "data" / "tools.yaml"
SAFARI_PLIST = Path.home() / "Library" / "Safari" / "Bookmarks.plist"
TITLE_SEPARATORS = (" | ", " – ", " — ", " - ", " · ")


@dataclass
class Bookmark:
    title: str
    url: str
    folder: str | None  # first subfolder below the hugin folder


# ---------- reading bookmarks ----------

def read_safari(plist_path: Path, folder: str) -> list[Bookmark]:
    # Copy first: Safari may hold the file open while syncing.
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "Bookmarks.plist"
        shutil.copyfile(plist_path, copy)
        with copy.open("rb") as fh:
            root = plistlib.load(fh)

    found: list[Bookmark] = []

    def walk(node: dict, inside: bool, sub: str | None) -> None:
        kind = node.get("WebBookmarkType")
        if kind == "WebBookmarkTypeList":
            title = node.get("Title") or ""
            if not inside and title.casefold() == folder.casefold():
                for child in node.get("Children", []):
                    walk(child, True, None)
                return
            next_sub = (title if sub is None else sub) if inside else None
            for child in node.get("Children", []):
                walk(child, inside, next_sub)
        elif kind == "WebBookmarkTypeLeaf" and inside:
            url = node.get("URLString") or ""
            title = (node.get("URIDictionary") or {}).get("title") or url
            found.append(Bookmark(title.strip(), url.strip(), sub))

    walk(root, False, None)
    return found


class _NetscapeParser(HTMLParser):
    """Reads the bookmarks.html format every browser exports."""

    def __init__(self, folder: str) -> None:
        super().__init__()
        self.folder = folder.casefold()
        self.stack: list[str] = []
        self.pending_folder: str | None = None
        self.in_h3 = False
        self.in_a = False
        self.href = ""
        self.text = ""
        self.found: list[Bookmark] = []

    def _position(self) -> tuple[bool, str | None]:
        lowered = [s.casefold() for s in self.stack]
        if self.folder not in lowered:
            return False, None
        i = lowered.index(self.folder)
        return True, (self.stack[i + 1] if len(self.stack) > i + 1 else None)

    def handle_starttag(self, tag, attrs):
        if tag == "h3":
            self.in_h3, self.text = True, ""
        elif tag == "a":
            self.in_a, self.text, self.href = True, "", dict(attrs).get("href", "")
        elif tag == "dl":
            self.stack.append(self.pending_folder or "")
            self.pending_folder = None

    def handle_endtag(self, tag):
        if tag == "h3":
            self.in_h3 = False
            self.pending_folder = self.text.strip()
        elif tag == "a":
            self.in_a = False
            inside, sub = self._position()
            if inside:
                self.found.append(Bookmark(self.text.strip() or self.href, self.href.strip(), sub))
        elif tag == "dl" and self.stack:
            self.stack.pop()

    def handle_data(self, data):
        if self.in_h3 or self.in_a:
            self.text += data


def read_html(path: Path, folder: str) -> list[Bookmark]:
    parser = _NetscapeParser(folder)
    parser.feed(path.read_text(encoding="utf-8", errors="replace"))
    return parser.found


# ---------- the data file ----------

def norm_url(url: str) -> str:
    parts = urlsplit(url.strip())
    hostname = (parts.hostname or "").lower().removeprefix("www.")
    path = parts.path.rstrip("/")
    query = f"?{parts.query}" if parts.query else ""
    return f"{hostname}{path}{query}"


def _unquote(value: str) -> str:
    value = re.sub(r"\s+#.*$", "", value).strip()
    if value.startswith('"'):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value.strip('"')
    if value.startswith("'"):
        return value[1:-1].replace("''", "'")
    return value


def read_data(text: str) -> tuple[dict[str, str], set[str]]:
    """Return {lookup name: category id} and the normalized URLs already present."""
    lookup: dict[str, str] = {}
    urls: set[str] = set()
    section = None
    current_id = None
    for line in text.splitlines():
        if re.match(r"^\S", line) and not line.startswith("#"):
            section = line.split(":", 1)[0].strip()
            continue
        m = re.match(r"^\s*(?:-\s+)?(\w+):\s*(.*)$", line)
        if not m:
            continue
        key, value = m.group(1), _unquote(m.group(2))
        if section == "categories":
            if key == "id":
                current_id = value
                lookup[value.casefold()] = value
            elif key in ("da", "en") and current_id and value:
                lookup[value.casefold()] = current_id
        elif section == "tools" and key == "url" and value:
            urls.add(norm_url(value))
    return lookup, urls


def check_tools_last(text: str) -> None:
    keys = [line.split(":", 1)[0] for line in text.splitlines() if re.match(r"^[A-Za-z_]", line)]
    if not keys or keys[-1] != "tools":
        raise SystemExit('Fejl: "tools:" skal være den sidste sektion i tools.yaml.')


def guess_type(url: str) -> str:
    host = (urlsplit(url).hostname or "").lower()
    if host in ("github.com", "gitlab.com", "codeberg.org", "bitbucket.org"):
        return "repo"
    if host in ("chromewebstore.google.com", "chrome.google.com", "addons.mozilla.org", "microsoftedge.microsoft.com"):
        return "extension"
    return "web"


def split_title(title: str) -> tuple[str, str]:
    for sep in TITLE_SEPARATORS:
        if sep in title:
            name, rest = title.split(sep, 1)
            if name.strip() and rest.strip():
                return name.strip(), rest.strip()
    return title.strip(), ""


def q(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def to_yaml(b: Bookmark, category: str | None) -> str:
    name, desc = split_title(b.title)
    lines = [
        f"  - name: {q(name)}",
        f"    url: {q(b.url)}",
        f"    category: {category or ''}".rstrip(),
        f"    type: {guess_type(b.url)}",
        '    desc: ""',
        f"    desc_en: {q(desc)}",
        "    tags: []",
        "    cost:",
        "    account:",
        "    opsec:",
        "    review: true",
    ]
    return "\n".join(lines) + "\n"


def merge(text: str, bookmarks: list[Bookmark]) -> tuple[str, list[str], list[str]]:
    """Return the new file text, lines describing what was added, and warnings."""
    check_tools_last(text)
    lookup, existing = read_data(text)
    added: list[str] = []
    warnings: list[str] = []
    chunks: list[str] = []
    for b in bookmarks:
        if not b.url.startswith(("http://", "https://")):
            warnings.append(f"Springer over (ikke et weblink): {b.title} {b.url}")
            continue
        key = norm_url(b.url)
        if key in existing:
            continue
        existing.add(key)
        category = None
        if b.folder:
            category = lookup.get(b.folder.strip().casefold())
            if not category:
                warnings.append(f'Ukendt kategori-mappe "{b.folder}" for {b.title}; lagt i Usorteret')
        chunks.append(to_yaml(b, category))
        added.append(f"+ {split_title(b.title)[0]}  [{category or 'usorteret'}]  {b.url}")
    if not chunks:
        return text, added, warnings
    if not text.endswith("\n"):
        text += "\n"
    return text + "".join(chunks), added, warnings


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--folder", default="hugin", help='bogmærkemappe (standard: "hugin")')
    ap.add_argument("--html", type=Path, help="læs en bogmærke-eksport (HTML) i stedet for Safari")
    ap.add_argument("--plist", type=Path, default=SAFARI_PLIST, help=argparse.SUPPRESS)
    ap.add_argument("--data", type=Path, default=DEFAULT_DATA, help="sti til tools.yaml")
    ap.add_argument("--dry-run", action="store_true", help="vis hvad der ville blive tilføjet")
    args = ap.parse_args(argv)

    try:
        bookmarks = read_html(args.html, args.folder) if args.html else read_safari(args.plist, args.folder)
    except PermissionError:
        print(
            "Ingen adgang til Safaris bogmærker. Giv Terminal 'Fuld diskadgang' i\n"
            "Systemindstillinger > Anonymitet og sikkerhed, eller brug --html med en eksport.",
            file=sys.stderr,
        )
        return 1
    except FileNotFoundError as err:
        print(f"Fandt ikke filen: {err.filename}", file=sys.stderr)
        return 1

    if not bookmarks:
        print(f'Ingen bogmærker fundet i mappen "{args.folder}".')
        return 0

    text = args.data.read_text(encoding="utf-8")
    new_text, added, warnings = merge(text, bookmarks)
    for w in warnings:
        print(f"! {w}", file=sys.stderr)
    if not added:
        print(f"Ingen nye bogmærker ({len(bookmarks)} fundet, alle findes allerede).")
        return 0
    print("\n".join(added))
    if args.dry_run:
        print(f"\n{len(added)} nye (dry run, intet gemt).")
        return 0
    args.data.write_text(new_text, encoding="utf-8")
    print(f"\n{len(added)} nye tilføjet til {args.data}. Udfyld desc, opsec m.m. og fjern review: true.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
