#!/usr/bin/env python3
"""
Several workers start at once, as gunicorn's do: none may fail, on a new library or on one that needs new columns,
and all must have one secret key. A start with nothing to do must not wait for a program that writes.

Run: python3 backend/test_start.py   (from the mrepo-web repo root)
"""

import multiprocessing
import sys
import tempfile
import time
import unittest
from pathlib import Path

_repo_root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_repo_root))

from backend import db as db_mod  # noqa: E402
from backend.config import Config  # noqa: E402

WORKERS, ROUNDS = 4, 10


def make_library(folder):
    db_mod._run_migrations(db_mod._create_connection(f'{folder}/music.db'))


def make_key(folder):
    config = Config()
    config._config = {'database': {'path': f'{folder}/music.db'}}
    return config._get_or_create_secret_key()


def _worker(start, folder, gate, answers):
    gate.wait()
    try:
        answers.put(start(folder))
    except Exception as e:
        answers.put(f'failed: {e}')


def at_once(start, folder):
    gate, answers = multiprocessing.Barrier(WORKERS), multiprocessing.Queue()
    workers = [multiprocessing.Process(target=_worker, args=(start, folder, gate, answers)) for _ in range(WORKERS)]
    for w in workers:
        w.start()
    got = [answers.get(timeout=60) for _ in workers]
    for w in workers:
        w.join()
    return got


class StartTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = tmp.name

    def folders(self):
        for i in range(ROUNDS):
            folder = Path(self.folder) / str(i)
            folder.mkdir()
            yield folder

    def test_a_new_library(self):
        for folder in self.folders():
            self.assertEqual(at_once(make_library, folder), [None] * WORKERS)

    def test_a_library_from_before_some_columns(self):
        for folder in self.folders():
            conn = db_mod._create_connection(folder / 'music.db')
            db_mod._run_migrations(conn)
            conn.execute('ALTER TABLE users DROP COLUMN session_key')
            # The last thing that is looked for, so that nothing after it hides an error here
            conn.execute('ALTER TABLE user_preferences DROP COLUMN ai_radio_queue_diversity')
            conn.close()
            self.assertEqual(at_once(make_library, folder), [None] * WORKERS)
            conn = db_mod._create_connection(folder / 'music.db')
            self.assertTrue(conn.execute('SELECT u.session_key, p.ai_radio_queue_diversity FROM users u, user_preferences p'))
            conn.close()

    def test_a_library_that_lacks_one_column(self):
        """Nothing else is missing then that could give it away"""
        conn = db_mod._create_connection(f'{self.folder}/music.db')
        db_mod._run_migrations(conn)
        conn.execute('ALTER TABLE user_preferences DROP COLUMN ai_search_max')
        db_mod._run_migrations(conn)
        conn.execute('SELECT ai_search_max FROM user_preferences')
        conn.close()

    def test_a_start_with_nothing_to_do_needs_no_lock(self):
        make_library(self.folder)
        writer = db_mod._create_connection(f'{self.folder}/music.db')
        writer.execute('BEGIN IMMEDIATE')
        conn = db_mod._create_connection(f'{self.folder}/music.db', timeout=1)
        began = time.time()
        db_mod._run_migrations(conn)
        self.assertLess(time.time() - began, 0.5)
        conn.close()
        writer.close()

    def test_one_secret_key(self):
        for i, folder in enumerate(self.folders()):
            if i % 2:
                (folder / '.secret_key').write_text('too short')
            keys = set(at_once(make_key, folder))
            self.assertEqual(keys, {(folder / '.secret_key').read_text()})
            self.assertEqual((folder / '.secret_key').stat().st_mode & 0o777, 0o600)


if __name__ == '__main__':
    unittest.main()
