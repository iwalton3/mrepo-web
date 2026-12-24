#!/usr/bin/env python3
"""
An album that is in the library more than once goes into the queue once: its fullest folder.
The cases are in tests/harness/album-copies.json, shared with the page's own copy of the rule.

Run: python3 backend/test_album_copies.py   (from the mrepo-web repo root)
"""

import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

_repo_root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(_repo_root), str(_repo_root / 'tests' / 'harness')]

import synthetic_library as lib  # noqa: E402
from backend.api import queue as queue_mod  # noqa: E402
from backend.music_search import one_copy  # noqa: E402

DETAILS = {'user_id': 'copies'}
CASES = lib.load_copies()


def folder(path):
    return path.rsplit('/', 1)[0]


class AlbumCopiesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = lib.build(count=500)
        queue_mod.get_db = lambda: cls.conn

    def added(self, **filters):
        """The files that one press puts in the queue, in order"""
        queue_mod.queue_clear(details=DETAILS)
        queue_mod.queue_add_by_filter(**filters, details=DETAILS)
        return [r[0] for r in self.conn.execute(
            "SELECT s.file FROM user_queue q JOIN songs s ON s.uuid = q.song_uuid WHERE q.user_id = ? ORDER BY q.position",
            (DETAILS['user_id'],))]

    def test_cases(self):
        for case in CASES:
            with self.subTest(case['name']):
                files = self.added(artist=case['artist'], album=case['album'])
                self.assertEqual(sorted(set(map(folder, files))), sorted(case['keep']))
                self.assertEqual(len(files), sum(len(case['folders'][f]) for f in case['keep']))

    def test_every_album_of_an_artist_is_judged_by_itself(self):
        # Aqua has two albums and no copies; the song with neither artist nor album is not one of them
        self.assertEqual(len(self.added(artist='Aqua')), 5)
        self.assertEqual(len(self.added(category='known')),
                         sum(len(t) for _, _, t in lib.KNOWN)
                         + sum(len(c['folders'][f]) for c in CASES for f in c['keep']))

    def test_songs_without_an_album_are_never_copies(self):
        lib.insert(self.conn, [
            {**row, 'uuid': f'loose-{i}', 'file': f'/loose/{i}/x.opus'}
            for i, row in enumerate(lib._rows_of(lib.random.Random(1), 'Loose Ends', None, '/loose', ['Intro', 'Intro']))])
        self.assertEqual(len(self.added(artist='Loose Ends')), 2)

    def test_the_limit_counts_what_is_added(self):
        case = CASES[0]
        queue_mod.queue_clear(details=DETAILS)
        got = queue_mod.queue_add_by_filter(artist=case['artist'], album=case['album'], limit=5, details=DETAILS)
        self.assertEqual(got['added'], 5)

    def test_a_folder_is_added_as_it_is(self):
        queue_mod.queue_clear(details=DETAILS)
        got = queue_mod.queue_add_by_path('/lib/pop2', details=DETAILS)
        self.assertEqual(got['added'], 7)


class BusyLibraryTest(unittest.TestCase):
    def test_a_write_from_elsewhere_during_the_add(self):
        """The songs are read to the end before the queue is written, also when there are more than the limit:
        SQLite refuses a write at once if an unfinished read is older than somebody else's commit."""
        with tempfile.TemporaryDirectory() as folder:
            conn = lib.build(str(Path(folder) / 'library.db'), 500)
            conn.execute('PRAGMA journal_mode=WAL')
            other = sqlite3.connect(str(Path(folder) / 'library.db'), isolation_level=None)
            add = queue_mod.queue_add

            def after_a_commit(*args, **kwargs):
                other.execute("UPDATE songs SET year = 2000 WHERE rowid = 1")
                return add(*args, **kwargs)

            with mock.patch.object(queue_mod, 'get_db', lambda: conn), mock.patch.object(queue_mod, 'queue_add', after_a_commit):
                self.assertEqual(queue_mod.queue_add_by_filter(limit=10, details=DETAILS)['added'], 10)
            other.close()
            conn.close()


class NoFileTest(unittest.TestCase):
    """The private server's library has songs without a path; here the column does not allow it."""
    SONG = {'artist': 'A', 'album': 'B', 'file': None}

    def test_a_song_without_a_file_or_a_title(self):
        songs = [{**self.SONG, 'title': 'One'},
                 {**self.SONG, 'title': 'One', 'file': '/x/1.opus'}, {**self.SONG, 'title': 'Two', 'file': '/x/2.opus'}]
        self.assertEqual([s['file'] for s in one_copy(songs)], ['/x/1.opus', '/x/2.opus'])
        untitled = [{**self.SONG, 'title': None}]
        self.assertEqual(list(one_copy(untitled)), untitled)


class LibraryTest(unittest.TestCase):
    def test_the_library_is_the_same_every_time(self):
        self.assertEqual(list(lib.rows(300)), list(lib.rows(300)))


if __name__ == '__main__':
    unittest.main()
