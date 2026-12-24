#!/usr/bin/env python3
"""
What the instant search finds, and in which order, on the made-up library of
tests/harness/synthetic_library.py; the queries are in tests/harness/search-cases.json.

Run: python3 backend/test_instant_search.py   (from the mrepo-web repo root)
"""

import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

_repo_root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(_repo_root), str(_repo_root / 'tests' / 'harness')]

import synthetic_library as lib  # noqa: E402
from backend.api import songs as songs_mod  # noqa: E402

DETAILS = {'user_id': 'searcher'}
CASES = json.loads((lib.HERE / 'search-cases.json').read_text())
LABEL = {
    'artists': lambda r: r['name'],
    'albums': lambda r: f"{r['artist']} / {r['name']}",
    'songs': lambda r: f"{r['artist']} / {r['title']}",
    'folders': lambda r: r['path'],
}


class InstantSearchTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = lib.build(count=3000)
        songs_mod.get_db = lambda: cls.conn

    def search(self, query, limit=10):
        return songs_mod.songs_quick_search(query, limit=limit, details=DETAILS)

    def test_cases(self):
        for case in CASES['cases']:
            found = {k: [label(r) for r in rows] for k, label in LABEL.items()
                     for rows in [self.search(case['query'])[k]]}
            for section, name in case.get('first', {}).items():
                with self.subTest(query=case['query'], first=section):
                    self.assertEqual(found[section][:1], [name])
            for section, names in case.get('has', {}).items():
                with self.subTest(query=case['query'], has=section):
                    self.assertEqual([n for n in names if n not in found[section]], [])
            for section, names in case.get('hasNot', {}).items():
                with self.subTest(query=case['query'], hasNot=section):
                    self.assertEqual([n for n in names if n in found[section]], [])
            for section in case.get('empty', []):
                with self.subTest(query=case['query'], empty=section):
                    self.assertEqual(found[section], [])

    def test_copies_are_one_result(self):
        for case in CASES['copies']:
            with self.subTest(case['album']):
                albums = [a for a in self.search(case['query'])['albums'] if LABEL['albums'](a) == case['album']]
                self.assertEqual([(a['song_count'], a.get('copies')) for a in albums],
                                 [(case['song_count'], case['copies'])])

    def test_a_song_with_copies_is_one_result(self):
        songs = [s for s in self.search('tidewater harbour')['songs'] if s['title'] == 'Harbour']
        self.assertEqual([(s['album'], s.get('copies')) for s in songs], [('Tidewater', 3)])

    def test_a_section_says_when_there_is_more(self):
        few, more = self.search('aqua', limit=1), self.search('aqua', limit=50)
        self.assertEqual((len(few['artists']), few['artistsHasMore']), (1, True))
        self.assertEqual((len(more['artists']), more['artistsHasMore']), (3, False))


@unittest.skipUnless(shutil.which('python3.11'), 'needs python3.11')
class OldestPythonTest(unittest.TestCase):
    def test_the_backend_compiles_on_the_images_python(self):
        """docker/Dockerfile runs 3.11; these tests usually run on something newer"""
        files = [str(p) for p in (_repo_root / 'backend').rglob('*.py')]
        code = "import sys\nfor f in sys.argv[1:]: compile(open(f, encoding='utf-8').read(), f, 'exec')"
        r = subprocess.run(['python3.11', '-c', code, *files], capture_output=True, text=True)
        self.assertEqual(r.stderr, '')


if __name__ == '__main__':
    unittest.main()
