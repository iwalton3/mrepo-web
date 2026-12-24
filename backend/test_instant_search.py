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
import tracemalloc
import unittest
from pathlib import Path
from unittest import mock

_repo_root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(_repo_root), str(_repo_root / 'tests' / 'harness')]

import synthetic_library as lib  # noqa: E402
from backend import db as db_mod, instant_search as instant_mod  # noqa: E402
from backend.api import radio as radio_mod, songs as songs_mod  # noqa: E402
from backend.instant_search import instant_search  # noqa: E402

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

    def test_songs_of_one_folder_are_no_copies(self):
        rows = [(s['title'], s['copies']) for s in self.search('salts ep')['songs']]
        self.assertEqual(sorted(rows), [('Coda', 1), ('Untitled', 1), ('Untitled', 1), ('Untitled', 1)])
        self.assertEqual([(s['title'], s['copies']) for s in self.search('nadir intro')['songs'] if s['album'] == 'Day and Night'],
                         [('Intro', 1), ('Intro', 1)])

    def test_songs_without_tags(self):
        conn = lib.build(count=0)
        conn.executemany("INSERT INTO songs (uuid, file, title, artist, album) VALUES (?, ?, ?, ?, ?)",
                         [(f'tape-{i}', f'/x/Tape/{i} - take.opus', None, 'Nobody', 'Tape') for i in range(3)]
                         + [(f'loose-{i}', f'/x/{i}/a.opus', 'Zither', None, None) for i in range(3)]
                         + [(f'same-{i}', '/x/Same/a.opus', 'Yodel', 'Nobody', 'Same') for i in range(2)])
        rows = {q: [s['copies'] for s in instant_search(conn, q)['songs']] for q in ('tape', 'zither', 'yodel')}
        self.assertEqual(rows, {'tape': [1, 1, 1], 'zither': [1, 1, 1], 'yodel': [2]})

    def test_the_songs_that_are_called_just_that_come_first(self):
        # With 400 candidates it takes 200,000 songs to see this
        with mock.patch.object(instant_mod, 'SONG_CANDIDATES', 20):
            for query in ('love', 'rain', 'sun'):
                self.assertEqual({s['title'].lower() for s in self.search(query)['songs']}, {query})

    def _library(self, *songs):
        conn = lib.build(count=0)
        conn.executemany("INSERT INTO songs (uuid, file, title) VALUES (?, ?, ?)", [(f'own-{i}', *s) for i, s in enumerate(songs)])
        return conn

    def test_a_hyphen_in_a_title_is_no_obstacle(self):
        conn = self._library(('/x/1.opus', '-apple'), ('/x/2.opus', 'Red -apple-'), ('/x/3.opus', 'Red Pear'))
        with mock.patch.object(songs_mod, 'get_db', lambda: conn):
            for query in ('apple', '"apple"', '"-apple"'):
                with self.subTest(query):
                    self.assertEqual(sorted(s['title'] for s in self.search(query)['songs']), ['-apple', 'Red -apple-'])
                    self.assertEqual(sorted(s['title'] for s in songs_mod.songs_search(query, details=DETAILS)['items']), ['-apple', 'Red -apple-'])

    def test_a_title_with_marks_behind_hundreds_of_shorter_ones(self):
        conn = self._library(*[(f'/x/{i}', 'Zest x') for i in range(400)], (f"/x/{'tokens-' * 80}", '!!! Zest !!!'))
        self.assertEqual(instant_search(conn, 'zest')['songs'][0]['title'], '!!! Zest !!!')

    def test_the_songs_are_judged_one_by_one(self):
        conn = self._library(*[(f'/x/{i}', f'Zest {i}') for i in range(20000)])
        tracemalloc.start()
        try:
            self.assertEqual(len(instant_search(conn, 'zest')['songs']), 10)
            self.assertLess(tracemalloc.get_traced_memory()[1], 2 * 2**20)
        finally:
            tracemalloc.stop()

    def test_a_song_without_a_title_goes_by_its_files_name(self):
        conn = self._library(('/x/Muse/009_Zest_-_Lemon.opus', None), ('/x/Zest/b.opus', ''), ('/x/c.opus', 'Lemon Zest'))
        conn.execute("UPDATE songs SET artist = 'Quince' WHERE title IS NULL")
        found = {q: [s['uuid'] for s in instant_search(conn, q)['songs']] for q in ('zest', 'quince lemon', 'muse zest', 'opus')}
        self.assertEqual(found, {'zest': ['own-2', 'own-0'], 'quince lemon': ['own-0'], 'muse zest': [], 'opus': []})

    def test_an_exclusion_keeps_songs_with_missing_tags(self):
        conn = self._library(('/x/1.opus', 'Red Apple'), ('/x/2.opus', 'Red Pear'))
        with mock.patch.object(songs_mod, 'get_db', lambda: conn):
            self.assertEqual([s['title'] for s in songs_mod.songs_search('red -apple', details=DETAILS)['items']], ['Red Pear'])

    def test_a_query_that_can_not_be_read_finds_its_words(self):
        conn = self._library(('/x/1.opus', 'Quill or Stars'), ('/x/2.opus', 'Ferry'))
        with mock.patch.object(songs_mod, 'get_db', lambda: conn), mock.patch.object(radio_mod, 'get_db', lambda: conn):
            for query, titles in {'quill OR -': ['Quill or Stars'], '(quill': ['Quill or Stars'], 'foo:quill': [], '() !': []}.items():
                for name, ask in {
                    'search': lambda: songs_mod.songs_search(query, details=DETAILS)['items'],
                    'ranked': lambda: songs_mod.songs_fts_ranked(query)['items'],
                    'random': lambda: songs_mod.songs_random(query, count=9, details=DETAILS),
                    'radio': lambda: radio_mod.radio_start(filter_query=query, details=DETAILS).get('queue', []),
                }.items():
                    with self.subTest(query, by=name):
                        self.assertEqual([s['title'] for s in ask()], titles)

    def test_a_folder_has_all_its_songs(self):
        conn = self._library(('/x/Straße/Album/Strasse.flac', 'One'), ('/x/Straße/Album/Other.flac', 'Two'))
        self.assertEqual([(f['path'], f['song_count']) for f in instant_search(conn, 'strasse')['folders']], [('/x/Straße', 2)])

    def test_a_folder_above_with_the_name(self):
        found = {q: [(f['path'], f['song_count']) for f in self.search(q)['folders']] for q in ('marlo quay', 'pale ferry')}
        self.assertEqual(found['marlo quay'], [('/lib/pop/Marlo Quay', 6), ('/lib/pop2/Marlo Quay - Tidewater', 6),
                                               ('/lib/pop2/Marlo Quay - Remixes', 1)])
        self.assertEqual(found['pale ferry'], [('/lib/known/Pale Ferry', 8), ('/lib/known/Pale Ferry Tribute Band', 1)])

    def test_a_folder_inside_one_that_fits_as_well(self):
        rows = [{'path': '/a/Muse/Muse - Origin', 'n': 12}, {'path': '/a/Muse/1999', 'n': 10}, {'path': '/b/Muse - Live', 'n': 3},
                {'path': '/c/muse-dl/Muse', 'n': 7}]
        found = instant_mod.rank_folders(instant_mod._Query('muse'), rows, 10)
        self.assertEqual([(f['path'], f['song_count']) for f in found],
                         [('/a/Muse', 22), ('/c/muse-dl/Muse', 7), ('/c/muse-dl', 7), ('/b/Muse - Live', 3)])

    def test_a_folder_with_more_songs_than_are_read(self):
        with mock.patch.object(instant_mod, 'FOLDER_CANDIDATES', 50):
            found = self.search('aquafresco')['folders']
        self.assertEqual([(f['path'], f['song_count']) for f in found], [('/lib/known/Aquafresco', 160)])

    def test_a_library_without_the_index(self):
        conn = lib.build(count=0)
        for part in ('TRIGGER songs_ai', 'TRIGGER songs_ad', 'TRIGGER songs_au', 'TABLE songs_fts'):
            conn.execute(f'DROP {part}')
        db_mod._run_migrations(conn)
        self.assertEqual(instant_search(conn, 'aqua')['artists'][0]['name'], 'Aqua')
        conn.execute("DELETE FROM songs WHERE artist = 'Aqua'")
        self.assertNotEqual(instant_search(conn, 'aqua')['artists'][0]['name'], 'Aqua')

    def test_an_old_library_with_half_an_index(self):
        conn = lib.build(count=0)
        conn.execute('ALTER TABLE songs RENAME COLUMN duration_seconds TO duration')
        for part in ('TABLE songs_fts', 'INDEX idx_songs_file'):
            conn.execute(f'DROP {part}')
        db_mod._run_migrations(conn)
        self.assertEqual(instant_search(conn, 'aqua')['artists'][0]['name'], 'Aqua')
        self.assertIn('idx_songs_file', [r['name'] for r in conn.execute("PRAGMA index_list('songs')")])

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
