import plistlib
import sys
import tempfile
import unicodedata
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import import_bookmarks as ib  # noqa: E402

DATA = """categories:
  - id: email
    da: Email
    en: Email
  - id: username
    da: Brugernavne
    en: Usernames

tools:
  - name: Existing
    url: "https://www.example.com/"
    category: email
"""


def leaf(title, url):
    return {"WebBookmarkType": "WebBookmarkTypeLeaf", "URLString": url, "URIDictionary": {"title": title}}


def folder(title, children):
    return {"WebBookmarkType": "WebBookmarkTypeList", "Title": title, "Children": children}


class SafariTest(unittest.TestCase):
    def test_reads_only_hugin_folder_with_subfolders(self):
        tree = folder("", [
            folder("BookmarksBar", [
                leaf("Outside", "https://outside.test/"),
                folder("Hugin", [
                    leaf("Behind the Email | Email OSINT", "https://behindtheemail.com/"),
                    folder("Brugernavne", [folder("deeper", [leaf("Sherlock", "https://github.com/sherlock-project/sherlock")])]),
                ]),
            ]),
        ])
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "b.plist"
            p.write_bytes(plistlib.dumps(tree, fmt=plistlib.FMT_BINARY))
            found = ib.read_safari(p, "hugin")
        self.assertEqual(
            [(b.title, b.folder) for b in found],
            [("Behind the Email | Email OSINT", None), ("Sherlock", "Brugernavne")],
        )


class HtmlTest(unittest.TestCase):
    def test_reads_netscape_export(self):
        html = """<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>
<DT><H3>Favorites</H3><DL><p>
  <DT><A HREF="https://outside.test/">Outside</A>
  <DT><H3>hugin</H3><DL><p>
    <DT><A HREF="https://a.test/">A</A>
    <DT><H3>Email</H3><DL><p><DT><A HREF="https://b.test/">B</A></DL><p>
  </DL><p>
</DL><p></DL>"""
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "b.html"
            p.write_text(html)
            found = ib.read_html(p, "hugin")
        self.assertEqual([(b.title, b.folder) for b in found], [("A", None), ("B", "Email")])


class MergeTest(unittest.TestCase):
    def test_skips_existing_and_maps_categories(self):
        bms = [
            ib.Bookmark("Existing", "http://example.com", None),
            ib.Bookmark("Sherlock - Hunt usernames", "https://github.com/sherlock-project/sherlock", "brugernavne"),
            ib.Bookmark("Odd", "https://odd.test/", "Ukendt"),
            ib.Bookmark("Local", "file:///etc/passwd", None),
        ]
        text, added, warnings = ib.merge(DATA, bms)
        self.assertEqual(len(added), 2)
        self.assertIn('  - name: "Sherlock"\n', text)
        self.assertIn("    category: username\n", text)
        self.assertIn("    type: repo\n", text)
        self.assertIn('    desc_en: "Hunt usernames"\n', text)
        self.assertIn('  - name: "Odd"\n    url: "https://odd.test/"\n    category\n'.replace("category\n", "category:\n"), text)
        self.assertEqual(len(warnings), 2)

    def test_second_run_adds_nothing(self):
        bms = [ib.Bookmark("New", "https://new.test/", None)]
        once, _, _ = ib.merge(DATA, bms)
        twice, added, _ = ib.merge(once, bms)
        self.assertEqual(once, twice)
        self.assertEqual(added, [])

    def test_fills_empty_category_only(self):
        text = DATA + """  - name: "No cat"
    url: "https://nocat.test/"
    category:
    type: web
  - name: "Missing line"
    url: "https://missing.test/"
    type: web
"""
        bms = [
            ib.Bookmark("No cat", "https://nocat.test", "Email"),
            ib.Bookmark("Missing line", "https://missing.test/", "brugernavne"),
            ib.Bookmark("Existing", "https://example.com/", "Brugernavne"),
        ]
        out, changes, _ = ib.merge(text, bms)
        self.assertIn('  - name: "No cat"\n    url: "https://nocat.test/"\n    category: email\n', out)
        self.assertIn('    url: "https://missing.test/"\n    category: username\n    type: web', out)
        self.assertIn("    category: email\n  - name: \"No cat\"", out)  # Existing keeps email
        self.assertEqual(len(changes), 2)
        again, changes2, _ = ib.merge(out, bms)
        self.assertEqual((again, changes2), (out, []))

    def test_folder_names_match_decomposed_unicode(self):
        text = DATA.replace("    da: Email\n", "    da: Domæne & netværk\n")
        decomposed = unicodedata.normalize("NFD", "DOMÆNE & netværk")
        _, changes, warnings = ib.merge(text, [ib.Bookmark("X", "https://x.test/", decomposed)])
        self.assertEqual(warnings, [])
        self.assertIn("[email]", changes[0])

    def test_skips_local_addresses(self):
        bms = [ib.Bookmark("Hugin", "http://localhost:8080/#/k/email", "Email")]
        self.assertEqual(ib.merge(DATA, bms), (DATA, [], []))

    def test_requires_tools_last(self):
        with self.assertRaises(SystemExit):
            ib.merge("tools:\ncategories:\n", [ib.Bookmark("x", "https://x.test", None)])


if __name__ == "__main__":
    unittest.main()
