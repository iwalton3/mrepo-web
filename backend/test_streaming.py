#!/usr/bin/env python3
"""
A module stored with a relative path streams like any other song: it is looked up in the media
paths, else against the working directory. (send_file alone looks in the package's own folder.)

Run: python3 backend/test_streaming.py   (from the mrepo-web repo root)
"""

import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

from flask import Flask

_repo_root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_repo_root))

from backend import streaming  # noqa: E402
from backend.signing import sign_song  # noqa: E402


class ModulePathTest(unittest.TestCase):
    def setUp(self):
        self._cwd = os.getcwd()
        self._get_db = streaming.get_db
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        (root / 'media').mkdir()
        (root / 'media' / 'in-media.mod').write_bytes(b'from the media path')
        (root / 'in-cwd.mod').write_bytes(b'from the working directory')
        os.chdir(root)

        self.conn = sqlite3.connect(':memory:')
        self.conn.row_factory = sqlite3.Row
        self.conn.execute('CREATE TABLE songs (uuid, file, type)')
        self.conn.executemany('INSERT INTO songs VALUES (?, ?, ?)', [
            ('m', 'in-media.mod', 'mod'), ('w', 'in-cwd.mod', 'mod'), ('x', 'gone.mod', 'mod')])
        streaming.get_db = lambda: self.conn

        # As in the app: the package's folder is Flask's root path
        app = Flask('backend.app')
        app.config['MEDIA_PATHS'] = [str(root / 'media')]
        app.config['SECRET_KEY'] = 'test'
        app.register_blueprint(streaming.bp)
        self.client = app.test_client()
        with app.app_context():
            self.sig = {uuid: sign_song(uuid) for uuid in 'mwx'}

    def tearDown(self):
        streaming.get_db = self._get_db
        self.conn.close()
        os.chdir(self._cwd)
        self._tmp.cleanup()

    def test_relative_paths(self):
        for uuid, body in (('m', b'from the media path'), ('w', b'from the working directory')):
            with self.subTest(uuid):
                r = self.client.get(f'/stream/module/{uuid}?s={self.sig[uuid]}')
                self.assertEqual((r.status_code, r.data), (200, body))
                r.close()

    def test_missing_file(self):
        self.assertEqual(self.client.get(f"/stream/module/x?s={self.sig['x']}").status_code, 404)


if __name__ == '__main__':
    unittest.main(verbosity=2)
