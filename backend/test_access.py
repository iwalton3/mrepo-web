#!/usr/bin/env python3
"""
Who may do what without a sign-in, on the real app: streams need a session or a song's signed link, a share
link signs its own songs only, and a changed password ends the other sessions.

Run: python3 backend/test_access.py   (from the mrepo-web repo root)
"""

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

_repo_root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_repo_root))

_tmp = tempfile.TemporaryDirectory()
ROOT = Path(_tmp.name)
os.environ.update(DATABASE_PATH=str(ROOT / 'data' / 'music.db'), MEDIA_PATH=str(ROOT / 'media'))

from backend.app import API_METHODS, create_app  # noqa: E402
from backend import auth as auth_mod, db as db_mod, signing  # noqa: E402

PASSWORD, OTHER = 'correct horse', 'battery staple'


class AccessTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        (ROOT / 'media').mkdir()
        cls.app = create_app(str(ROOT / 'no-config.yaml'))
        conn = db_mod._create_connection(cls.app.config['DATABASE_PATH'])
        for uuid, title, ext in (('one', 'One', 'mp3'), ('two', None, 'mp3'), ('mod', 'Mod', 'mod')):
            path = ROOT / 'media' / f'{uuid} song.{ext}'
            path.write_bytes(uuid.encode() * 100)
            conn.execute("INSERT INTO songs (uuid, file, title, type) VALUES (?, ?, ?, ?)", (uuid, str(path), title, ext))
        conn.close()
        cls.admin = cls.app.test_client()
        cls.call(cls.admin, 'auth_register', username='admin', password=PASSWORD)
        cls.call(cls.admin, 'users_create', username='alice', password=PASSWORD)

    @staticmethod
    def call(client, method, **kwargs):
        return client.post('/api/', json={'method': method, 'kwargs': kwargs}).get_json()

    def client(self, username=None, password=PASSWORD):
        client = self.app.test_client()
        if username:
            self.assertTrue(self.call(client, 'auth_login', username=username, password=password)['success'])
        return client

    def signed_in(self, client):
        return self.call(client, 'check_user')['result']['authenticated']

    # ---- streams and signed links ------------------------------------------

    def test_a_stream_needs_a_session_or_the_songs_own_signature(self):
        user, nobody = self.client('alice'), self.client()
        sig = self.call(user, 'songs_link', uuid='one')['result']['sig']
        for path in ('/stream/one', '/stream/one.mp3', '/stream/module/mod'):
            with self.subTest(path):
                self.assertEqual(user.get(path).status_code, 200)
                self.assertEqual(nobody.get(path).status_code, 401)
                self.assertEqual(nobody.get(path + '?s=').status_code, 401)
                self.assertEqual(nobody.get(path + '?s=nonsense').status_code, 401)
                self.assertEqual(nobody.get(path + '?s=Ü').status_code, 401)
        self.assertEqual(nobody.get(f'/stream/one?s={sig}').data, b'one' * 100)
        self.assertEqual(nobody.get(f'/stream/one.mp3?s={sig}').status_code, 200)
        self.assertEqual(nobody.get(f'/stream/two?s={sig}').status_code, 401)
        self.assertEqual(nobody.get(f'/stream/one.mp3?s={sig}', headers={'Range': 'bytes=0-2'}).data, b'one')

    def test_an_unknown_song_looks_the_same_as_a_forbidden_one(self):
        self.assertEqual(self.client().get('/stream/no-such-song').status_code, 401)

    def test_a_signed_link_gives_the_songs_details_without_its_path(self):
        user, nobody = self.client('alice'), self.client()
        sig = self.call(user, 'songs_link', uuid='two')['result']['sig']
        song = self.call(nobody, 'songs_get_by_link', uuid='two', sig=sig)['result']
        self.assertEqual((song['uuid'], song['title'], song['type']), ('two', 'two song', 'mp3'))
        self.assertNotIn(str(ROOT), json.dumps(song))
        for uuid, wrong in (('one', sig), ('two', ''), ('two', None), ('two', 5)):
            with self.subTest(uuid=uuid, sig=wrong):
                self.assertFalse(self.call(nobody, 'songs_get_by_link', uuid=uuid, sig=wrong)['success'])

    def test_only_a_user_can_sign(self):
        self.assertEqual(self.call(self.client(), 'songs_link', uuid='one')['error'], 'NotAuthenticated')

    def test_a_share_link_signs_its_own_songs_and_shows_no_paths(self):
        user, nobody = self.client('alice'), self.client()
        playlist = self.call(user, 'playlists_create', name='Shared')['result']['id']
        self.call(user, 'playlists_add_songs', playlist_id=playlist, song_uuids=['two', 'one'])
        token = self.call(user, 'playlists_share', playlist_id=playlist)['result']['share_token']
        answer = self.call(nobody, 'playlists_get_songs_by_token', share_token=token)['result']
        self.assertEqual([s['title'] for s in answer['items']], ['two song', 'One'])
        self.assertNotIn(str(ROOT), json.dumps(answer))
        for song in answer['items']:
            self.assertEqual(nobody.get(f"/stream/{song['uuid']}?s={song['sig']}").status_code, 200)
            # Not for ever, and not as a loop link
            self.assertFalse(self.call(nobody, 'songs_get_by_link', uuid=song['uuid'], sig=song['sig'])['success'])
        end, _, mac = answer['items'][1]['sig'].partition('.')
        for wrong in (f'{int(end) + 60}.{mac}', f'.{mac}', mac, f'{end}.', f'{"9" * 5000}.{mac}', '.', answer['items'][0]['sig']):
            with self.subTest(wrong[:20]):
                self.assertEqual(nobody.get('/stream/one', query_string={'s': wrong}).status_code, 401)
        # The owner's own view is as it was
        own = self.call(user, 'playlists_get_songs', playlist_id=playlist)['result']['items']
        self.assertTrue(own[0]['file'].startswith(str(ROOT)))

    def test_the_songs_of_a_playlist_that_is_no_longer_shared_end_by_themselves(self):
        user, friend, nobody = self.client('alice'), self.client('admin'), self.client()
        for how in ('unshared', 'deleted', 'song removed'):
            with self.subTest(how):
                playlist = self.call(user, 'playlists_create', name=how)['result']['id']
                self.call(user, 'playlists_add_songs', playlist_id=playlist, song_uuids=['one', 'two'])
                loop = self.call(user, 'songs_link', uuid='one')['result']['sig']
                token = self.call(user, 'playlists_share', playlist_id=playlist)['result']['share_token']
                sig = self.call(nobody, 'playlists_get_songs_by_token', share_token=token)['result']['items'][0]['sig']
                renew = lambda uuid='one': self.call(nobody, 'playlists_song_address', share_token=token, uuid=uuid)
                self.assertFalse(renew('mod')['success'])  # not in it
                later = time.time() + signing.SHARED_SECONDS
                with mock.patch.object(signing.time, 'time', lambda: later - 60):
                    self.assertEqual(nobody.get(f'/stream/one?s={sig}').status_code, 200)
                    fresh = renew()['result']['sig']
                with mock.patch.object(signing.time, 'time', lambda: later + 60):
                    self.assertEqual([nobody.get(f'/stream/one?s={s}').status_code for s in (sig, fresh, loop)], [401, 200, 200])

                if how == 'unshared':
                    self.assertFalse(self.call(friend, 'playlists_unshare', playlist_id=playlist)['success'])
                    self.assertTrue(renew()['success'])
                    self.call(user, 'playlists_unshare', playlist_id=playlist)
                    self.assertNotEqual(self.call(user, 'playlists_share', playlist_id=playlist)['result']['share_token'], token)
                elif how == 'deleted':
                    self.call(user, 'playlists_delete', playlist_id=playlist)
                else:
                    self.call(user, 'playlists_remove_song', playlist_id=playlist, song_uuid='one')
                self.assertFalse(renew()['success'])
                self.assertEqual(self.call(nobody, 'playlists_get_songs_by_token', share_token=token)['success'], how == 'song removed')

    def test_what_is_public(self):
        """A new public method or route has to be written down here"""
        self.assertEqual(sorted(n for n, m in API_METHODS.items() if m['public'] or not m['require']), [
            'auth_login', 'auth_logout', 'auth_register', 'check_user', 'playlists_by_token',
            'playlists_get_songs_by_token', 'playlists_song_address', 'songs_get_by_link'])
        self.assertEqual(sorted({f'{m} {r.rule}' for r in self.app.url_map.iter_rules() for m in r.methods - {'HEAD', 'OPTIONS'}}), [
            'GET /', 'GET /<path:filename>', 'GET /<path:path>', 'GET /config.js',  # the paths: the app's own files
            'GET /stream/<uuid>', 'GET /stream/<uuid>.<ext>', 'GET /stream/module/<uuid>', 'POST /api/'])

    # ---- sessions ----------------------------------------------------------

    def test_a_changed_password_ends_the_other_sessions(self):
        self.call(self.admin, 'users_create', username='bob', password=PASSWORD)
        here, there, other = self.client('bob'), self.client('bob'), self.client('alice')
        self.assertFalse(self.call(here, 'auth_change_password', current_password='wrong', new_password=OTHER)['success'])
        self.assertTrue(self.signed_in(there))
        self.assertTrue(self.call(here, 'auth_change_password', current_password=PASSWORD, new_password=OTHER)['success'])
        self.assertEqual([self.signed_in(c) for c in (here, there, other)], [True, False, True])
        self.assertEqual(there.get('/stream/one').status_code, 401)
        self.assertTrue(self.signed_in(self.client('bob', OTHER)))

    def test_a_password_set_by_an_admin_ends_the_users_sessions(self):
        carol = self.call(self.admin, 'users_create', username='carol', password=PASSWORD)['result']['id']
        there = self.client('carol')
        self.call(self.admin, 'users_update', user_id=carol, capabilities='user')
        self.assertTrue(self.signed_in(there))
        self.call(self.admin, 'users_update', user_id=carol, password=OTHER)
        self.assertEqual([self.signed_in(there), self.signed_in(self.admin)], [False, True])

    def test_an_admins_change_is_made_whole_or_not_at_all(self):
        gina = self.call(self.admin, 'users_create', username='gina', password=PASSWORD)['result']['id']
        there = self.client('gina')
        # A list is nothing that SQLite can store
        self.assertFalse(self.call(self.admin, 'users_update', user_id=gina, password=OTHER, capabilities=['user'])['success'])
        self.assertTrue(self.signed_in(there))
        self.assertTrue(self.signed_in(self.client('gina')))
        self.assertTrue(self.call(self.admin, 'users_update', user_id=gina, username='gina2', password=OTHER, capabilities='user')['success'])
        self.assertTrue(self.signed_in(self.client('gina2', OTHER)))
        self.assertFalse(self.signed_in(there))

    def test_an_admin_who_sets_their_own_password_that_way_stays_signed_in(self):
        dave = self.call(self.admin, 'users_create', username='dave', password=PASSWORD, capabilities='admin')['result']['id']
        here, there = self.client('dave'), self.client('dave')
        self.call(here, 'users_update', user_id=dave, password=OTHER)
        self.assertEqual([self.signed_in(here), self.signed_in(there)], [True, False])

    def reset_while_checking(self, user_id, password):
        """The admin sets this password just after the next check of a password"""
        real = auth_mod.verify_password

        def verify(*args):
            ok = real(*args)
            patch.stop()
            self.assertTrue(self.call(self.admin, 'users_update', user_id=user_id, password=password)['success'])
            return ok
        patch = mock.patch.object(auth_mod, 'verify_password', verify)
        patch.start()

    def test_a_login_with_the_old_password_during_the_change_does_not_outlive_it(self):
        erin = self.call(self.admin, 'users_create', username='erin', password=PASSWORD)['result']['id']
        late = self.app.test_client()
        self.reset_while_checking(erin, OTHER)
        self.call(late, 'auth_login', username='erin', password=PASSWORD)
        self.assertFalse(self.signed_in(late))

    def test_a_password_set_by_an_admin_is_not_undone_by_a_change_under_way(self):
        frank = self.call(self.admin, 'users_create', username='frank', password=PASSWORD)['result']['id']
        there = self.client('frank')
        self.reset_while_checking(frank, OTHER)
        self.assertFalse(self.call(there, 'auth_change_password', current_password=PASSWORD, new_password='a third one')['success'])
        self.assertFalse(self.signed_in(there))
        self.assertTrue(self.signed_in(self.client('frank', OTHER)))

    def test_a_session_from_before_the_update_stays(self):
        client = self.client('alice')
        with client.session_transaction() as session:
            session.pop('session_key', None)
        self.assertTrue(self.signed_in(client))


class DevelopmentServerTest(unittest.TestCase):
    """run.py, with a stand-in for the app that only says how it was started"""
    def started(self, *args):
        code = ("import sys, types; m = types.ModuleType('backend.app')\n"
                "class A:\n def run(self, **k): print(k['debug'], k['host'])\n"
                "m.create_app = A; sys.modules['backend'] = types.ModuleType('backend'); sys.modules['backend.app'] = m\n"
                f"sys.argv = ['run.py', *{list(args)!r}]\n"
                f"exec(compile(open({str(_repo_root / 'run.py')!r}).read(), 'run.py', 'exec'), {{'__name__': '__main__'}})")
        return subprocess.run([sys.executable, '-c', code], capture_output=True, text=True).stdout.strip()

    def test_the_debugger_is_off_and_never_on_the_network_by_default(self):
        self.assertEqual(self.started(), 'False 0.0.0.0')
        self.assertEqual(self.started('--no-debug'), 'False 0.0.0.0')
        self.assertEqual(self.started('--debug'), 'True 127.0.0.1')
        self.assertEqual(self.started('--debug', '--host', '10.0.0.5'), 'True 10.0.0.5')

    def test_the_app_module_starts_no_server_of_its_own(self):
        self.assertFalse('__main__' in (_repo_root / 'backend' / 'app.py').read_text())


if __name__ == '__main__':
    unittest.main()
