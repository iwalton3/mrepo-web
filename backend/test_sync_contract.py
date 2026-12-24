#!/usr/bin/env python3
"""
Contract test for the offline sync op executor (backend/api/sync.py).

The offline client (frontend: offline-api.js queues payloads, sync-manager.js
maps them via toOpType and pushes them through sync_push/sync_commit). Every
handler in _execute_sync_op hand-duplicates an API signature, and the batch
commits atomically -- one mismatched op rolls back the entire offline sync.
This test round-trips the EXACT payload shapes the client produces against a
scratch database so a divergence fails loudly here instead of silently
corrupting user queues.

It also covers the queue_index-maintenance and device-column-preservation fixes
ported from the reference monolith (swapi-apps/swapi_apps/music.py).

Run: python3 backend/test_sync_contract.py   (from the mrepo-web repo root)
"""

import json
import sqlite3
import sys
import tempfile
import threading
import unittest
import uuid as uuid_mod
from pathlib import Path

from flask import Flask

# Import the backend package (modules use relative imports, so they must be
# loaded as backend.api.*). Project root == parent of the backend/ dir.
_repo_root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_repo_root))

from backend import db as db_mod  # noqa: E402
from backend.api import queue as queue_mod  # noqa: E402
from backend.api import sync as sync_mod  # noqa: E402
from backend.api import playlists as playlists_mod  # noqa: E402
from backend.api import preferences as preferences_mod  # noqa: E402
from backend.api import playback as playback_mod  # noqa: E402
from backend.api import history as history_mod  # noqa: E402
from backend.api import songs as songs_mod  # noqa: E402
from backend.api import browse as browse_mod  # noqa: E402
from backend.api import admin as admin_mod  # noqa: E402
from backend.api import ai as ai_mod  # noqa: E402
from backend import music_search  # noqa: E402

USER = 'contract-test-user'
DETAILS = {'user_id': USER}

# Modules whose module-level get_db reference must be redirected to the scratch DB
_PATCH_MODULES = [queue_mod, sync_mod, playlists_mod, preferences_mod,
                  playback_mod, history_mod, songs_mod, browse_mod, admin_mod, ai_mod]


def _make_conn(db_path):
    # Mirror db._create_connection settings: autocommit + Row factory
    conn = sqlite3.connect(db_path, timeout=30, check_same_thread=False,
                           isolation_level=None)
    conn.row_factory = sqlite3.Row
    db_mod.register_functions(conn)
    return conn


class SyncContractTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.NamedTemporaryFile(suffix='.db', delete=False)
        self._tmp.close()
        self.db_path = self._tmp.name

        # Build the full schema using the real migration, then keep one shared
        # connection for the whole test (calls are sequential).
        self.conn = _make_conn(self.db_path)
        db_mod._run_migrations(self.conn)

        self.songs = [f'song-{i}' for i in range(6)]
        self.conn.executemany(
            "INSERT INTO songs (uuid, file, title) VALUES (?, ?, ?)",
            [(u, f'/music/{u}.flac', u) for u in self.songs])

        for m in _PATCH_MODULES:
            m.get_db = lambda c=self.conn: c

    def tearDown(self):
        self.conn.close()
        Path(self.db_path).unlink(missing_ok=True)

    # ---- helpers -----------------------------------------------------------

    def _push_and_commit(self, ops, expect_success=True):
        """ops: list of (op_type, payload) exactly as sync-manager pushes them."""
        session = f'sess-{uuid_mod.uuid4()}'
        for seq, (op_type, payload) in enumerate(ops):
            r = sync_mod.sync_push(session, seq, op_type, payload, details=DETAILS)
            self.assertTrue(r.get('success'), f'push {op_type} failed: {r}')
        result = sync_mod.sync_commit(session, details=DETAILS)
        if expect_success:
            self.assertTrue(result.get('success'), f'commit failed: {result}')
        return result, session

    def _queue_uuids(self):
        rows = self.conn.execute(
            "SELECT song_uuid, position FROM user_queue WHERE user_id = ? ORDER BY position",
            (USER,)).fetchall()
        # Positions must be contiguous from 0
        self.assertEqual([r['position'] for r in rows], list(range(len(rows))))
        return [r['song_uuid'] for r in rows]

    def _playback_row(self):
        return self.conn.execute(
            "SELECT * FROM user_playback_state WHERE user_id = ?", (USER,)).fetchone()

    def _seed_queue(self, uuids):
        r = queue_mod.queue_add(uuids, None, details=DETAILS)
        self.assertFalse(r.get('error'), f'seed queue_add failed: {r}')

    def _set_index(self, index, device='dev-a', seq=1):
        r = queue_mod.queue_set_index(index, device, seq, details=DETAILS)
        self.assertFalse(r.get('error'), f'set_index failed: {r}')

    # ---- queue op contract (payload shapes from offline-api.js) ------------

    def test_queue_add(self):
        result, _ = self._push_and_commit([
            ('queue.add', {'songUuids': self.songs[:3], 'position': None}),
        ])
        self.assertEqual(result['executed'], 1)
        self.assertEqual(self._queue_uuids(), self.songs[:3])

    def test_queue_remove_verified_payload(self):
        self._seed_queue(self.songs[:5])
        payload = {
            'positions': [1, 3],
            'items': [{'position': 1, 'uuid': self.songs[1]},
                      {'position': 3, 'uuid': self.songs[3]}],
        }
        result, _ = self._push_and_commit([('queue.remove', payload)])
        self.assertEqual(result['executed'], 1)
        self.assertEqual(self._queue_uuids(),
                         [self.songs[0], self.songs[2], self.songs[4]])

    def test_queue_remove_positions_only_fallback(self):
        self._seed_queue(self.songs[:3])
        result, _ = self._push_and_commit([
            ('queue.remove', {'positions': [0]}),
        ])
        self.assertEqual(result['executed'], 1)
        self.assertEqual(self._queue_uuids(), self.songs[1:3])

    def test_queue_remove_diverged_positions_hit_right_songs(self):
        # Client snapshots s0..s4 and removes s1@1 offline; meanwhile another
        # device moved s1 to the end. Raw positions would delete the wrong song
        # -- uuid verification must chase s1 to its new position.
        self._seed_queue(self.songs[:5])
        r = queue_mod.queue_reorder(1, 4, details=DETAILS)  # s1 -> end
        self.assertFalse(r.get('error'), f'reorder failed: {r}')
        self.assertEqual(self._queue_uuids(),
                         [self.songs[0], self.songs[2], self.songs[3],
                          self.songs[4], self.songs[1]])

        payload = {'positions': [1], 'items': [{'position': 1, 'uuid': self.songs[1]}]}
        result, _ = self._push_and_commit([('queue.remove', payload)])
        self.assertEqual(result['executed'], 1)
        self.assertNotIn(self.songs[1], self._queue_uuids())
        self.assertIn(self.songs[2], self._queue_uuids())  # innocent bystander

    def test_queue_remove_missing_uuid_is_skipped_not_fatal(self):
        self._seed_queue(self.songs[:2])
        payload = {'positions': [5], 'items': [{'position': 5, 'uuid': 'gone-uuid'}]}
        result, _ = self._push_and_commit([
            ('queue.remove', payload),
            ('queue.add', {'songUuids': [self.songs[5]], 'position': None}),
        ])
        # The unresolvable removal must not poison the batch
        self.assertEqual(self._queue_uuids(), self.songs[:2] + [self.songs[5]])

    def test_queue_reorder_client_payload(self):
        self._seed_queue(self.songs[:4])
        # offline-api queue.reorder queues {fromPos, toPos, uuid}
        result, _ = self._push_and_commit([
            ('queue.reorder', {'fromPos': 0, 'toPos': 2, 'uuid': self.songs[0]}),
        ])
        self.assertEqual(result['executed'], 1)
        self.assertEqual(self._queue_uuids(),
                         [self.songs[1], self.songs[2], self.songs[0], self.songs[3]])

    def test_queue_reorder_batch_client_payload(self):
        self._seed_queue(self.songs[:5])
        # sync-manager maps queue.reorderBatch with {fromPositions, toPosition, uuids}
        result, _ = self._push_and_commit([
            ('queue.reorderBatch', {
                'fromPositions': [0, 2],
                'toPosition': 5,
                'uuids': [self.songs[0], self.songs[2]],
            }),
        ])
        self.assertEqual(result['executed'], 1)
        self.assertEqual(self._queue_uuids(),
                         [self.songs[1], self.songs[3], self.songs[4],
                          self.songs[0], self.songs[2]])

    def test_queue_set_index_payload(self):
        self._seed_queue(self.songs[:3])
        result, _ = self._push_and_commit([
            ('queue.setIndex', {'index': 2, 'deviceId': 'dev-a', 'seq': 7}),
        ])
        self.assertEqual(result['executed'], 1)
        row = self._playback_row()
        self.assertEqual(row['queue_index'], 2)
        self.assertEqual(row['active_device_id'], 'dev-a')
        self.assertEqual(row['active_device_seq'], 7)

    # ---- queue_index maintenance across mutations --------------------------

    def test_remove_before_current_shifts_index(self):
        # Playing s3 (index 3). Remove s0 and s1 (both before current). The
        # current song must stay s3, now at index 1.
        self._seed_queue(self.songs[:5])
        self._set_index(3)
        r = queue_mod.queue_remove([0, 1], details=DETAILS)
        self.assertFalse(r.get('error'), f'remove failed: {r}')
        row = self._playback_row()
        self.assertEqual(self._queue_uuids()[row['queue_index']], self.songs[3])
        self.assertEqual(row['queue_index'], 1)

    def test_reorder_keeps_current_anchored(self):
        # Playing s0 (index 0). Move it to position 2 -> index follows to 2.
        self._seed_queue(self.songs[:4])
        self._set_index(0)
        r = queue_mod.queue_reorder(0, 2, details=DETAILS)
        self.assertFalse(r.get('error'), f'reorder failed: {r}')
        row = self._playback_row()
        self.assertEqual(self._queue_uuids()[row['queue_index']], self.songs[0])

    def test_reorder_batch_keeps_current_anchored(self):
        # Playing s2. Batch-move [s0, s2] to the end; current follows s2.
        self._seed_queue(self.songs[:5])
        self._set_index(2)
        r = queue_mod.queue_reorder_batch([0, 2], 5, details=DETAILS)
        self.assertFalse(r.get('error'), f'batch reorder failed: {r}')
        row = self._playback_row()
        self.assertEqual(self._queue_uuids()[row['queue_index']], self.songs[2])

    # ---- playlist ops -------------------------------------------------------

    def test_playlists_add_song_payload(self):
        created = playlists_mod.playlists_create('faves', '', False, details=DETAILS)
        self.assertFalse(created.get('error'), f'create failed: {created}')
        pid = created['id']
        result, _ = self._push_and_commit([
            ('playlists.addSong', {'playlistId': pid, 'songUuid': self.songs[0]}),
        ])
        self.assertEqual(result['executed'], 1)

        # Duplicates are a first-class feature: adding the same song again
        # APPENDS a second copy (it does not skip). Still must not poison the batch.
        result2, _ = self._push_and_commit([
            ('playlists.addSong', {'playlistId': pid, 'songUuid': self.songs[0]}),
            ('queue.add', {'songUuids': [self.songs[1]], 'position': None}),
        ])
        self.assertEqual(result2['executed'], 2)
        # Two rows for that song now
        count = self.conn.execute(
            "SELECT COUNT(*) FROM playlist_songs WHERE playlist_id = ? AND song_uuid = ?",
            (pid, self.songs[0])).fetchone()[0]
        self.assertEqual(count, 2)

    # ---- playlist duplicate-song support -----------------------------------

    def _playlist_rows(self, pid):
        """Ordered (song_uuid, position) rows for a playlist."""
        return [(r['song_uuid'], r['position']) for r in self.conn.execute(
            "SELECT song_uuid, position FROM playlist_songs WHERE playlist_id = ? "
            "ORDER BY position", (pid,)).fetchall()]

    def test_add_songs_preserves_duplicates(self):
        created = playlists_mod.playlists_create('dupes', '', False, details=DETAILS)
        pid = created['id']
        # song[0] appears twice in the input - both must land, in order.
        r = playlists_mod.playlists_add_songs(
            pid, [self.songs[0], self.songs[1], self.songs[0]], details=DETAILS)
        self.assertEqual(r['added'], 3)
        self.assertEqual(r['skipped'], 0)
        rows = self._playlist_rows(pid)
        self.assertEqual([u for u, _ in rows],
                         [self.songs[0], self.songs[1], self.songs[0]])
        self.assertEqual([p for _, p in rows], sorted(p for _, p in rows))

    def test_remove_one_copy_by_index(self):
        created = playlists_mod.playlists_create('dupes', '', False, details=DETAILS)
        pid = created['id']
        playlists_mod.playlists_add_songs(
            pid, [self.songs[0], self.songs[1], self.songs[0]], details=DETAILS)
        # Remove the FIRST copy of song[0] (index 0). Exactly one copy dies, and
        # the surviving copy of song[0] (was index 2) remains.
        playlists_mod.playlists_remove_song(pid, self.songs[0], index=0, details=DETAILS)
        rows = self._playlist_rows(pid)
        self.assertEqual([u for u, _ in rows], [self.songs[1], self.songs[0]])
        # Positions renumbered contiguously from 0.
        self.assertEqual([p for _, p in rows], [0, 1])

    def test_remove_songs_by_indices_removes_only_selected_copies(self):
        created = playlists_mod.playlists_create('dupes', '', False, details=DETAILS)
        pid = created['id']
        playlists_mod.playlists_add_songs(
            pid, [self.songs[0], self.songs[0], self.songs[0]], details=DETAILS)
        # Remove copies at ranks 0 and 2; the middle copy survives.
        r = playlists_mod.playlists_remove_songs(
            pid, [self.songs[0], self.songs[0]], indices=[0, 2], details=DETAILS)
        self.assertEqual(r['removed'], 2)
        rows = self._playlist_rows(pid)
        self.assertEqual([u for u, _ in rows], [self.songs[0]])
        self.assertEqual([p for _, p in rows], [0])

    def test_reorder_with_duplicates_moves_the_right_copy(self):
        created = playlists_mod.playlists_create('dupes', '', False, details=DETAILS)
        pid = created['id']
        # [A, B, A] -> move to [A, A, B] (swap B and the 2nd A).
        playlists_mod.playlists_add_songs(
            pid, [self.songs[0], self.songs[1], self.songs[0]], details=DETAILS)
        playlists_mod.playlists_reorder(pid, [
            {'uuid': self.songs[0], 'position': 0},
            {'uuid': self.songs[0], 'position': 1},
            {'uuid': self.songs[1], 'position': 2},
        ], details=DETAILS)
        rows = self._playlist_rows(pid)
        self.assertEqual([u for u, _ in rows],
                         [self.songs[0], self.songs[0], self.songs[1]])
        self.assertEqual([p for _, p in rows], [0, 1, 2])

    def test_remove_song_legacy_uuid_removes_all_copies(self):
        # An offline write queued before duplicates existed carries no index;
        # it still removes every copy of the uuid (backward compatible).
        created = playlists_mod.playlists_create('dupes', '', False, details=DETAILS)
        pid = created['id']
        playlists_mod.playlists_add_songs(
            pid, [self.songs[0], self.songs[1], self.songs[0]], details=DETAILS)
        playlists_mod.playlists_remove_song(pid, self.songs[0], details=DETAILS)
        rows = self._playlist_rows(pid)
        self.assertEqual([u for u, _ in rows], [self.songs[1]])

    def test_queue_save_as_playlist_keeps_duplicates(self):
        self._seed_queue([self.songs[0], self.songs[1], self.songs[0]])
        r = queue_mod.queue_save_as_playlist('mixtape', details=DETAILS)
        pid = r['playlist_id']
        self.assertEqual(r['songs_added'], 3)
        rows = self._playlist_rows(pid)
        self.assertEqual([u for u, _ in rows],
                         [self.songs[0], self.songs[1], self.songs[0]])

    def test_temp_playlist_id_resolution_and_map(self):
        result, _ = self._push_and_commit([
            ('playlists.create', {'name': 'road trip', 'description': '',
                                  'isPublic': False, 'tempId': 'pending-42'}),
            ('playlists.addSongsBatch', {'playlistId': 'pending-42',
                                         'songUuids': self.songs[:2]}),
        ])
        self.assertEqual(result['executed'], 2)
        temp_map = result.get('tempIdMap') or {}
        self.assertIn('pending-42', temp_map)

        count = self.conn.execute(
            "SELECT COUNT(*) FROM playlist_songs WHERE playlist_id = ?",
            (temp_map['pending-42'],)).fetchone()[0]
        self.assertEqual(count, 2)

    # ---- preferences: all keys forwarded -----------------------------------

    def test_preferences_set_forwards_ai_keys(self):
        result, _ = self._push_and_commit([
            ('preferences.set', {'radioAlgorithm': 'clap',
                                 'aiSearchMax': 1234,
                                 'aiSearchDiversity': 0.7,
                                 'aiRadioQueueDiversity': 0.4}),
        ])
        self.assertEqual(result['executed'], 1)
        row = self.conn.execute(
            "SELECT radio_algorithm, ai_search_max, ai_search_diversity, ai_radio_queue_diversity "
            "FROM user_preferences WHERE user_id = ?", (USER,)).fetchone()
        self.assertEqual(row['radio_algorithm'], 'clap')
        self.assertEqual(row['ai_search_max'], 1234)
        self.assertAlmostEqual(row['ai_search_diversity'], 0.7)
        self.assertAlmostEqual(row['ai_radio_queue_diversity'], 0.4)

    # ---- commit idempotency -------------------------------------------------

    def test_commit_is_idempotent(self):
        result, session = self._push_and_commit([
            ('queue.add', {'songUuids': self.songs[:3], 'position': None}),
        ])
        self.assertEqual(self._queue_uuids(), self.songs[:3])

        # Client lost the response and retries: re-push + re-commit the same
        # session. The batch must NOT re-apply (no duplicate adds).
        for seq, (op_type, payload) in enumerate(
                [('queue.add', {'songUuids': self.songs[:3], 'position': None})]):
            sync_mod.sync_push(session, seq, op_type, payload, details=DETAILS)
        retry = sync_mod.sync_commit(session, details=DETAILS)
        self.assertTrue(retry.get('alreadyCommitted'))
        self.assertTrue(retry.get('success'))
        self.assertEqual(self._queue_uuids(), self.songs[:3])

        # The re-pushed ops were discarded, not left to leak into a later commit
        leftover = self.conn.execute(
            "SELECT COUNT(*) FROM pending_sync_ops WHERE session_id = ?",
            (session,)).fetchone()[0]
        self.assertEqual(leftover, 0)

    def test_failed_commit_reports_failed_seq(self):
        # An unknown op type is a real (non-harmless) error -> whole batch rolls
        # back and the failing seq is reported so the client can drop it.
        self._seed_queue(self.songs[:2])
        result, _ = self._push_and_commit([
            ('queue.add', {'songUuids': [self.songs[2]], 'position': None}),
            ('bogus.op', {'foo': 'bar'}),
        ], expect_success=False)
        self.assertFalse(result.get('success'))
        self.assertEqual(result.get('failed_seq'), 1)
        # Rolled back: the queue.add at seq 0 must NOT have persisted
        self.assertEqual(self._queue_uuids(), self.songs[:2])

    # ---- error-shape contract (hazard #2: envelope-vs-inline) --------------
    #
    # The shared frontend (api/music-api.js apiCall) THROWS only on a TOP-LEVEL
    # envelope `error` and otherwise returns `result`. The public backend
    # RAISES domain errors; the /api/ dispatcher (app.py:171-184) turns a
    # ValueError into the wire envelope {success:False, error:'ValueError',
    # message:str(e)}, so apiCall throws Error(message) and the frontend's
    # try/catch consumers fire. The PRIVATE backend expresses the SAME
    # conditions INLINE as {'error': str} (see the mirror section in
    # swapi-apps/scripts/test_sync_contract.py). These tests pin that public
    # stays on the throwing path and that the commit-failure envelope keeps the
    # exact shape sync-manager.js depends on.

    def test_playlist_not_found_raises(self):
        # Missing playlist -> RAISES (envelope error -> apiCall throws). The
        # private mirror returns {'error': 'Playlist not found'} inline.
        with self.assertRaises(ValueError):
            playlists_mod.playlists_get_songs('999999', details=DETAILS)

    def test_playlist_sort_not_found_raises(self):
        with self.assertRaises(ValueError):
            playlists_mod.playlists_sort('999999', 'artist', 'asc', details=DETAILS)

    def test_create_requires_name_raises(self):
        with self.assertRaises(ValueError):
            playlists_mod.playlists_create('', '', False, details=DETAILS)

    def test_failed_commit_envelope_has_no_top_level_error(self):
        # THE contract the sync-manager commit gate depends on: the public
        # commit-failure envelope carries success:False + failed_seq/failed_op
        # but NO top-level `error` string (backend/api/sync.py:200-207). The
        # client must gate on `success === false`, not on `error` alone, or a
        # rolled-back batch is mistaken for success and its pending writes are
        # deleted. (Private carries a top-level `error` here; see the mirror.)
        self._seed_queue(self.songs[:2])
        result, _ = self._push_and_commit([
            ('queue.add', {'songUuids': [self.songs[2]], 'position': None}),
            ('bogus.op', {'foo': 'bar'}),
        ], expect_success=False)
        self.assertIs(result.get('success'), False)
        self.assertNotIn('error', result)  # <-- the divergence from private
        self.assertEqual(result.get('failed_seq'), 1)
        self.assertEqual(result.get('failed_op'), 'bogus.op')
        self.assertIsInstance(result.get('errors'), list)
        self.assertTrue(result['errors'])
        self.assertIsInstance(result['errors'][0].get('error'), str)

    # ---- playback state column preservation ---------------------------------

    def test_playback_set_state_preserves_device_columns(self):
        self._seed_queue(self.songs[:3])
        queue_mod.queue_set_index(1, 'dev-a', 5, details=DETAILS)
        # Changing volume/play mode must not wipe the active device.
        result, _ = self._push_and_commit([
            ('playback.setState', {'volume': 0.5, 'playMode': 'shuffle'}),
        ])
        self.assertEqual(result['executed'], 1)
        row = self._playback_row()
        self.assertEqual(row['active_device_id'], 'dev-a')
        self.assertEqual(row['active_device_seq'], 5)
        self.assertEqual(row['volume'], 0.5)
        self.assertEqual(row['play_mode'], 'shuffle')
        self.assertEqual(row['queue_index'], 1)

    def test_queue_clear_preserves_device_columns(self):
        self._seed_queue(self.songs[:3])
        queue_mod.queue_set_index(1, 'dev-a', 5, details=DETAILS)
        result, _ = self._push_and_commit([('queue.clear', {})])
        self.assertEqual(result['executed'], 1)
        row = self._playback_row()
        self.assertEqual(row['queue_index'], 0)
        self.assertEqual(row['active_device_id'], 'dev-a')


class HiddenRowsContractTest(unittest.TestCase):
    """A queue row whose song left the library is hidden, not deleted (foreign keys are off).

    Reads number the visible rows from 0 and write nothing; every write closes the gaps first,
    so a row number from a list means the same row in the write that follows it.
    """

    setUp = SyncContractTest.setUp
    tearDown = SyncContractTest.tearDown
    _push_and_commit = SyncContractTest._push_and_commit

    def _hide_first(self):
        """Queue 0-4 at index 2, then song 0 leaves the library."""
        self.conn.execute("DELETE FROM user_queue")
        self.conn.execute("DELETE FROM songs")
        # Titles in order, so that a sort by title is known
        self.conn.executemany("INSERT INTO songs (uuid, file, title) VALUES (?, ?, ?)",
                              [(u, f'/music/{u}.flac', u) for u in self.songs])
        queue_mod.queue_add(self.songs[:5], details=DETAILS)
        queue_mod.queue_set_index(2, details=DETAILS)
        self.conn.execute("DELETE FROM songs WHERE uuid = ?", (self.songs[0],))

    def _seen(self):
        """(song numbers, index) as the app sees them; positions are the row numbers."""
        r = queue_mod.queue_list(details=DETAILS)
        self.assertEqual([i['position'] for i in r['items']], list(range(len(r['items']))))
        return [int(i['uuid'][-1]) for i in r['items']], r['queueIndex']

    def _stored(self):
        return [tuple(r) for r in self.conn.execute(
            "SELECT song_uuid, position FROM user_queue ORDER BY position")]

    def test_list_numbers_visible_rows(self):
        self._hide_first()
        self.assertEqual(self._seen(), ([1, 2, 3, 4], 1))
        self.assertEqual(playback_mod.playback_get_state(details=DETAILS)['queueIndex'], 1)

    def test_writes_use_the_listed_numbers(self):
        cases = {
            'remove': (lambda: queue_mod.queue_remove([0], details=DETAILS), ([2, 3, 4], 0)),
            'insert after current': (
                lambda: queue_mod.queue_add([self.songs[5]], 2, details=DETAILS), ([1, 2, 5, 3, 4], 1)),
            'set index': (lambda: queue_mod.queue_set_index(2, details=DETAILS), ([1, 2, 3, 4], 2)),
            'set state': (lambda: playback_mod.playback_set_state(queue_index=2, details=DETAILS),
                          ([1, 2, 3, 4], 2)),
            'remove by sync': (lambda: self._push_and_commit([('queue.remove', {
                'positions': [0], 'items': [{'position': 0, 'uuid': self.songs[1]}]})]), ([2, 3, 4], 0)),
            'remove by sync, positions only': (
                lambda: self._push_and_commit([('queue.remove', {'positions': [0]})]), ([2, 3, 4], 0)),
            'reorder': (lambda: queue_mod.queue_reorder(0, 1, details=DETAILS), ([2, 1, 3, 4], 0)),
            'reorder by sync': (lambda: self._push_and_commit([('queue.reorder', {
                'fromPos': 0, 'toPos': 1, 'uuid': self.songs[1]})]), ([2, 1, 3, 4], 0)),
            'batch reorder': (
                lambda: queue_mod.queue_reorder_batch([0, 1], 3, details=DETAILS), ([3, 1, 2, 4], 2)),
            'batch reorder by sync': (lambda: self._push_and_commit([('queue.reorderBatch', {
                'fromPositions': [0, 1], 'toPosition': 3, 'uuids': self.songs[1:3]})]), ([3, 1, 2, 4], 2)),
        }
        for name, (write, want) in cases.items():
            with self.subTest(name):
                self._hide_first()
                write()
                self.assertEqual(self._seen(), want)

    def test_sort_keeps_the_current_song(self):
        self._hide_first()
        queue_mod.queue_set_index(2, details=DETAILS)
        queue_mod.queue_sort('title', 'desc', details=DETAILS)
        self.assertEqual(self._seen(), ([4, 3, 2, 1], 1))

    def test_stale_set_index_writes_nothing(self):
        self._hide_first()
        queue_mod.queue_set_index(1, 'dev-a', 5, details=DETAILS)
        self.conn.execute("DELETE FROM songs WHERE uuid = ?", (self.songs[1],))
        before = self._stored()
        self.assertTrue(queue_mod.queue_set_index(0, 'dev-a', 5, details=DETAILS)['skipped'])
        self.assertEqual(self._stored(), before)

    def test_reading_never_drops_hidden_rows(self):
        self._hide_first()
        before = self._stored()
        for _ in range(5):
            queue_mod.queue_list(details=DETAILS)
        self.assertEqual(self._stored(), before)
        self.conn.execute("INSERT INTO songs (uuid, file, title) VALUES (?, 'f', 't')", (self.songs[0],))
        self.assertEqual(self._seen(), ([0, 1, 2, 3, 4], 2))


class QueueReplaceContractTest(unittest.TestCase):
    """queue_add(replace=True) swaps the whole queue in one transaction, or changes nothing."""

    setUp = SyncContractTest.setUp
    tearDown = SyncContractTest.tearDown
    _push_and_commit = SyncContractTest._push_and_commit
    _queue_uuids = SyncContractTest._queue_uuids
    _playback_row = SyncContractTest._playback_row

    def _seed(self, index=1):
        queue_mod.queue_add(self.songs[:3], details=DETAILS)
        queue_mod.queue_set_index(index, 'dev-a', 5, details=DETAILS)

    def test_replace_keeps_the_device(self):
        self._seed()
        r = queue_mod.queue_add(self.songs[3:5] + self.songs[3:4], replace=True, details=DETAILS)
        want = [self.songs[3], self.songs[4], self.songs[3]]
        self.assertEqual(self._queue_uuids(), want)
        row = self._playback_row()
        self.assertEqual((row['queue_index'], row['active_device_id'], row['active_device_seq']),
                         (0, 'dev-a', 5))
        self.assertEqual((r['added'], r['queueLength']), (3, 3))
        self.assertEqual(r['order'], want)

    def test_nothing_to_add_changes_nothing(self):
        self._seed()
        created = playlists_mod.playlists_create('empty', details=DETAILS)
        for name, add in {
            'unknown': lambda **k: queue_mod.queue_add(['gone', 'zz'], details=DETAILS, **k),
            'none': lambda **k: queue_mod.queue_add([], details=DETAILS, **k),
            'path': lambda **k: queue_mod.queue_add_by_path('/nowhere', details=DETAILS, **k),
            'filter': lambda **k: queue_mod.queue_add_by_filter(artist='nobody', details=DETAILS, **k),
            'playlist': lambda **k: queue_mod.queue_add_by_playlist(created['id'], details=DETAILS, **k),
        }.items():
            for replace in (False, True):
                with self.subTest(name, replace=replace):
                    r = add(replace=True) if replace else add()
                    self.assertEqual((r['added'], r['queueLength']), (0, 3))
                    self.assertEqual(self._queue_uuids(), self.songs[:3])
                    self.assertEqual(self._playback_row()['queue_index'], 1)

    def test_unknown_songs_are_left_out(self):
        self._seed()
        r = queue_mod.queue_add(['gone', self.songs[4]], 1, details=DETAILS)
        self.assertEqual(r['added'], 1)
        self.assertEqual(self._queue_uuids(),
                         [self.songs[0], self.songs[4], self.songs[1], self.songs[2]])

    def test_wrappers_replace(self):
        self._seed()
        created = playlists_mod.playlists_create('two', details=DETAILS)
        playlists_mod.playlists_add_songs(created['id'], self.songs[4:6], details=DETAILS)
        queue_mod.queue_add_by_playlist(created['id'], replace=True, details=DETAILS)
        self.assertEqual(self._queue_uuids(), self.songs[4:6])
        queue_mod.queue_add_by_path('/music', replace=True, details=DETAILS)
        self.assertEqual(self._queue_uuids(), self.songs)
        self.conn.execute("UPDATE songs SET artist = 'X' WHERE uuid = ?", (self.songs[2],))
        queue_mod.queue_add_by_filter(artist='X', replace=True, details=DETAILS)
        self.assertEqual(self._queue_uuids(), [self.songs[2]])

    def test_replace_takes_no_position(self):
        with self.assertRaises(ValueError):
            queue_mod.queue_add(self.songs[:1], 1, replace=True, details=DETAILS)

    def test_insert_keeps_the_current_song(self):
        for at, want in ((0, 3), (1, 3), (2, 1), (None, 1), (9, 1)):
            with self.subTest(position=at):
                queue_mod.queue_clear(details=DETAILS)
                self._playback_row() and self.conn.execute("DELETE FROM device_queue_seqs")
                self._seed(1)
                r = queue_mod.queue_add(self.songs[3:5], at, details=DETAILS)
                self.assertEqual(self._playback_row()['queue_index'], want)
                self.assertEqual(self._queue_uuids()[want], self.songs[1])
                self.assertEqual(r['queueIndex'], want)

    def test_insert_into_an_empty_queue(self):
        queue_mod.queue_clear(details=DETAILS)
        queue_mod.queue_add(self.songs[:2], 0, details=DETAILS)
        self.assertEqual(self._playback_row()['queue_index'], 0)

    def test_sync_replace(self):
        self._seed()
        result, _ = self._push_and_commit([
            ('queue.remove', {'positions': [0], 'items': [{'position': 0, 'uuid': self.songs[0]}]}),
            ('queue.replace', {'songUuids': self.songs[3:5]}),
        ])
        self.assertEqual(result['executed'], 2)
        self.assertEqual(self._queue_uuids(), self.songs[3:5])
        self.assertEqual(self._playback_row()['queue_index'], 0)

    def test_two_replaces_at_once(self):
        # Each thread has its own connection to the one file, as two browser tabs do
        self.conn.execute('PRAGMA journal_mode=WAL')
        local = threading.local()
        lists = [self.songs[:3], self.songs[3:]]
        wrong = []

        def run(mine):
            local.conn = _make_conn(self.db_path)
            for _ in range(100):
                start.wait()
                r = queue_mod.queue_add(mine, replace=True, details=DETAILS)
                if r['order'] != mine or r['queueIndex'] != 0:
                    wrong.append(('answer', r))
                end.wait()
            local.conn.close()

        def check():
            if self._queue_uuids() not in lists:
                wrong.append(('queue', self._queue_uuids()))

        start, end = threading.Barrier(2, timeout=30), threading.Barrier(2, action=check, timeout=30)
        queue_mod.get_db = lambda: local.conn
        threads = [threading.Thread(target=run, args=(m,)) for m in lists]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertFalse(start.broken or end.broken, 'a thread died')
        self.assertEqual(wrong, [])


class QueueAnswersContractTest(unittest.TestCase):
    """What a change of the queue answers, and which song stays the current one."""

    setUp = SyncContractTest.setUp
    tearDown = SyncContractTest.tearDown
    _push_and_commit = SyncContractTest._push_and_commit

    def _call(self, method, *args, **options):
        module = playlists_mod if method.startswith('playlists') else queue_mod
        return getattr(module, method)(*args, details=DETAILS, **options)

    def test_the_queue_and_its_index_are_of_one_moment(self):
        """Another connection deletes a song between the two reads."""
        self.conn.execute('PRAGMA journal_mode=WAL')
        other, real = _make_conn(self.db_path), queue_mod._visible_index
        for name, read in (('queue_list', lambda: (lambda r: r['items'][r['queueIndex']]['uuid'])(self._call('queue_list'))),
                           ('playback_get_state', lambda: playback_mod.playback_get_state(details=DETAILS)['queueIndex'])):
            with self.subTest(name):
                self._show(0)
                self._seed([0, 1, 2], 1)
                want = read()

                def race(cur, user_id):
                    other.execute("DELETE FROM songs WHERE uuid = ?", (self.songs[0],))
                    return real(cur, user_id)
                queue_mod._visible_index = playback_mod._visible_index = race
                try:
                    self.assertEqual(read(), want)
                finally:
                    queue_mod._visible_index = playback_mod._visible_index = real
        other.close()

    def test_extend_queue_answers_like_an_add(self):
        real = ai_mod._check_ai_enabled, ai_mod._get_ai_config, ai_mod._ai_request
        found = [{'uuid': u} for u in self.songs[4:6]]
        ai_mod._check_ai_enabled = lambda: None
        ai_mod._get_ai_config = lambda: {'service_timeout': 1}
        ai_mod._ai_request = lambda *args, **options: {'songs': found}
        try:
            self._seed([0, 1], 1)
            r = ai_mod.ai_extend_queue(details=DETAILS)
            self.assertEqual(r['added'], self.songs[4:6])
            self.assertEqual(r['order'], [self.songs[n] for n in (0, 1, 4, 5)])
            self.assertEqual(sorted(i['uuid'] for i in r['rows']), self.songs[4:6])
            # The AI's index can know a song that has left the library
            found = [{'uuid': 'gone'}, {'uuid': self.songs[3]}]
            self.assertEqual(ai_mod.ai_extend_queue(details=DETAILS)['added'], [self.songs[3]])
            found = []
            self.assertEqual(ai_mod.ai_extend_queue(details=DETAILS)['added'], [])
        finally:
            ai_mod._check_ai_enabled, ai_mod._get_ai_config, ai_mod._ai_request = real

    # From here to the end of the class: the same text in mrepo-web's backend/test_sync_contract.py and in
    # swapi-apps' scripts/test_sync_contract.py. One client talks to both.

    def _seed(self, numbers, index=None, seq=None):
        """The queue holds these songs, by number; the index is stored only if given."""
        self.conn.execute("DELETE FROM user_queue")
        self.conn.execute("DELETE FROM user_playback_state")
        self.conn.execute("DELETE FROM device_queue_seqs")
        self.conn.executemany("INSERT INTO user_queue (user_id, song_uuid, position) VALUES (?, ?, ?)",
                              [(USER, self.songs[n], i) for i, n in enumerate(numbers)])
        if index is not None:
            self._call('queue_set_index', index, *(('dev-a', seq) if seq else ()))

    def _hide(self, number):
        self.conn.execute("DELETE FROM songs WHERE uuid = ?", (self.songs[number],))

    def _show(self, number):
        self.conn.execute("INSERT OR IGNORE INTO songs (uuid, file, title) VALUES (?, ?, ?)",
                          (self.songs[number], f'/music/{self.songs[number]}.flac', self.songs[number]))

    def _seen(self):
        """(song numbers in order, the current one)"""
        r = self._call('queue_list')
        numbers = [int(i['uuid'][-1]) for i in r['items']]
        return numbers, numbers[r['queueIndex']] if numbers else None

    def test_every_change_answers_with_the_new_queue(self):
        s = self.songs
        playlist = self._call('playlists_create', 'two')['id']
        self._call('playlists_add_songs', playlist, [s[4], s[5]])
        self.conn.execute("UPDATE songs SET artist = 'X' WHERE uuid = ?", (s[4],))
        for name, args, options, brought_in in (
                ('queue_add', ([s[4], s[5], s[4]],), {}, [4, 5]),
                ('queue_add', ([s[5]], 1), {}, [5]),
                ('queue_add', ([s[5], s[4]],), {'replace': True}, [4, 5]),
                ('queue_add', (['gone'],), {}, []),
                ('queue_add_by_filter', (), {'artist': 'X'}, [4]),
                ('queue_add_by_playlist', (playlist,), {}, [4, 5]),
                ('queue_remove', (), {'items': [{'position': 0, 'uuid': s[1]}]}, []),
                ('queue_remove', (), {'items': [{'position': 0, 'uuid': 'gone'}]}, []),
                ('queue_reorder', (0, 2), {}, []),
                ('queue_reorder', (1, 1), {}, []),
                ('queue_reorder_batch', ([0, 1], 3), {}, []),
                ('queue_reorder_batch', ([], 0), {}, []),
                ('queue_reorder_batch', ([99], 0), {}, []),
                ('queue_sort', ('title', 'desc'), {}, []),
                ('queue_clear', (), {}, [])):
            with self.subTest(name, args=args, **options):
                # Song 0 has left the library, and song 1 is in the queue twice; the second one plays
                self._show(0)
                self._seed([0, 1, 2, 1, 3], 3, 7)
                self._hide(0)
                r = self._call(name, *args, **options)
                listed = self._call('queue_list')
                self.assertEqual(r['order'], [i['uuid'] for i in listed['items']])
                same = ('queueIndex', 'playMode', 'scaEnabled', 'volume', 'activeDeviceId', 'activeDeviceSeq')
                self.assertEqual({k: r[k] for k in same}, {k: listed[k] for k in same})
                self.assertEqual(r['queueLength'], len(r['order']))
                self.assertEqual(sorted(i['uuid'] for i in r['rows']), [s[n] for n in brought_in])
                for row in r['rows']:
                    row_in_list = next(i for i in listed['items'] if i['uuid'] == row['uuid'])
                    self.assertEqual(row, {k: v for k, v in row_in_list.items() if k != 'position'})
        self._seed([])
        self.assertEqual(self._call('queue_sort', 'title')['order'], [])

    def test_the_counts_stay(self):
        for name, args, options, want in (
                ('queue_add', ([self.songs[3], 'gone'],), {}, {'added': 1}),
                ('queue_remove', (), {'items': [{'position': 0, 'uuid': self.songs[0]}, {'position': 1, 'uuid': 'gone'}]},
                 {'removed': 1, 'skippedItems': 1}),
                ('queue_reorder', (0, 1), {}, {'success': True}),
                ('queue_reorder_batch', ([0, 1], 3), {}, {'success': True, 'moved': 2}),
                ('queue_sort', ('title', 'desc'), {}, {'success': True, 'newIndex': 1}),
                ('queue_clear', (), {}, {'cleared': 3})):
            with self.subTest(name):
                self._seed([0, 1, 2], 1)
                r = self._call(name, *args, **options)
                self.assertEqual({k: r[k] for k in want}, want)
                # Inside a sync batch nobody reads the answer: the counts alone
                self._seed([0, 1, 2], 1)
                if name != 'queue_sort':
                    r = self._call(name, *args, _conn=self.conn, **options)
                    self.assertEqual({k: r[k] for k in want}, want)
                    self.assertNotIn('order', r)

    def test_the_top_song_is_current_before_the_first_play(self):
        s = self.songs
        for name, args in (('queue_add', ([s[5]], 0)), ('queue_reorder', (1, 0)), ('queue_reorder_batch', ([1, 2], 0)),
                           ('queue_sort', ('title', 'asc'))):
            with self.subTest(name):
                self._seed([3, 1, 2])
                self.assertEqual(self._seen()[1], 3)
                self._call(name, *args)
                self.assertEqual(self._seen()[1], 3)

    def test_a_stale_index_in_a_batch_writes_nothing(self):
        self._show(0)
        self._seed([0, 1, 2], 1, 5)
        self._hide(0)
        self._push_and_commit([('queue.setIndex', {'index': 0, 'deviceId': 'dev-a', 'seq': 5})])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM user_queue").fetchone()[0], 3)

    def test_an_index_follows_its_song(self):
        s = self.songs
        for what, uuid, index, want in (('it has moved up', s[3], 3, 3), ('its row holds it', s[2], 1, 2),
                                        ('it is gone', 'gone', 1, 1), ('it is gone, and so is the row', 'gone', 9, 1),
                                        ('no uuid', None, 1, 2)):
            for how in ('direct', 'sync'):
                with self.subTest(what, how=how):
                    self._seed([1, 2, 3, 4], 0, 1)
                    song = {} if uuid is None else {'uuid': uuid}
                    if how == 'sync':
                        self._push_and_commit([('queue.setIndex', {'index': index, 'deviceId': 'dev-a', 'seq': 2, **song})])
                    else:
                        self._call('queue_set_index', index, 'dev-a', 2, **song)
                    self.assertEqual(self._seen(), ([1, 2, 3, 4], want))

    def _change_once(self, op_id, op_type, **payload):
        return sync_mod.sync_change(op_id, op_type, payload, details=DETAILS)

    def test_a_numbered_change_is_made_once(self):
        s = self.songs
        self._seed([0, 1], 0)
        first = self._change_once('op-1', 'queue.add', songUuids=[s[2]])
        self.assertEqual((first['added'], first['order'], [r['uuid'] for r in first['rows']]), (1, s[:3], [s[2]]))
        again = self._change_once('op-1', 'queue.add', songUuids=[s[2]])
        self.assertEqual((again['added'], again['order']), (1, s[:3]))
        # The app got no answer and sends it with the sync, in a batch that has grown since
        self._push_and_commit([('queue.add', {'songUuids': [s[2]], 'opId': 'op-1'}), ('queue.add', {'songUuids': [s[3]], 'opId': 'op-2'})])
        self.assertEqual(self._seen(), ([0, 1, 2, 3], 0))
        # And the other way round
        self._change_once('op-2', 'queue.add', songUuids=[s[3]])
        self.assertEqual(self._seen(), ([0, 1, 2, 3], 0))

    def test_a_history_entry_is_made_once(self):
        a, b = (self._change_once('op-h', 'history.record', songUuid=self.songs[0], durationSeconds=5) for _ in range(2))
        self.assertTrue(a['id'])
        self.assertEqual(a['id'], b['id'])
        self.assertNotIn('order', a)

    def test_a_change_finds_its_song(self):
        s = self.songs
        # The app still shows 0 1 2 3; another device has removed 0
        for what, op, payload, want in (
                ('a move', 'queue.reorder', {'fromPos': 1, 'toPos': 0, 'uuid': s[2]}, [2, 1, 3]),
                ('moves', 'queue.reorderBatch', {'fromPositions': [2, 3], 'toPosition': 0, 'uuids': [s[2], s[3]]}, [2, 3, 1]),
                ('Play Next', 'queue.add', {'songUuids': [s[4]], 'position': 2, 'after': s[1]}, [1, 4, 2, 3]),
                ('Play Next, its song gone', 'queue.add', {'songUuids': [s[4]], 'position': 1, 'after': s[0]}, [1, 4, 2, 3]),
                ('a move of a song that is gone', 'queue.reorder', {'fromPos': 0, 'toPos': 2, 'uuid': s[0]}, [1, 2, 3])):
            with self.subTest(what):
                self._seed([1, 2, 3], 0)
                r = self._change_once(what, op, **payload)
                self.assertFalse(r.get('error'))
                self.assertEqual(self._seen()[0], want)
                self.assertEqual(r['order'], [s[n] for n in want])

    def test_a_sort_turns_every_column_round(self):
        for n, artist, track in ((0, 'A', 1), (1, 'A', 2), (2, 'Z', 1)):
            self.conn.execute("UPDATE songs SET artist = ?, album = 'x', disc_number = 1, track_number = ? WHERE uuid = ?", (artist, track, self.songs[n]))
        for order, want in (('asc', [0, 1, 2]), ('desc', [2, 1, 0])):
            with self.subTest(order):
                self._seed([1, 2, 0], 0)
                self._call('queue_sort', 'track', order)
                self.assertEqual(self._seen()[0], want)

    def test_clear_counts_what_was_visible(self):
        self._show(0)
        self._seed([0, 1, 2], 0)
        self._hide(0)
        self.assertEqual(self._change_once('op-c', 'queue.clear')['cleared'], 2)

    def _order(self, numbers):
        self._push_and_commit([('queue.order', {'uuids': [self.songs[n] for n in numbers]})])

    def test_order_is_taken_and_the_current_song_kept(self):
        self._seed([0, 2, 1], 1, 4)
        self._order([0, 1, 2])
        self.assertEqual(self._seen(), ([0, 1, 2], 2))
        r = self._call('queue_list')
        self.assertEqual((r['activeDeviceId'], r['activeDeviceSeq']), ('dev-a', 4))

    def test_order_drops_hidden_rows(self):
        self._show(0)
        self._seed([0, 2, 1], 1)
        self._hide(0)
        self._order([1, 0, 2])
        self.assertEqual(self._seen(), ([1, 2], 2))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM user_queue").fetchone()[0], 2)

    def test_order_uses_the_copies_of_a_song_in_turn(self):
        # The second copy of 1 plays: it is the second one in the new order, too
        self._seed([1, 2, 1, 3], 2)
        self._order([3, 1, 1, 2])
        self.assertEqual((self._seen(), self._call('queue_list')['queueIndex']), (([3, 1, 1, 2], 1), 2))

    def test_order_adds_nothing(self):
        self._seed([1, 2], 0)
        self._order([2, 5, 2, 1])
        self.assertEqual(self._seen(), ([2, 1], 1))

    def test_order_keeps_what_it_does_not_name(self):
        # 4 and 5 were added elsewhere: one in the middle, one at the end
        self._seed([3, 4, 1, 2, 5], 1)
        self._order([1, 2, 3])
        self.assertEqual(self._seen(), ([1, 2, 3, 4, 5], 4))

    def test_an_empty_order_changes_nothing(self):
        self._show(0)
        self._seed([0, 2, 1], 1)
        self._hide(0)
        self._order([])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM user_queue").fetchone()[0], 3)

    def test_what_follows_an_order_finds_its_rows(self):
        s = self.songs
        self._seed([1, 3, 2], 1, 1)
        self._push_and_commit([
            ('queue.order', {'uuids': [s[1], s[2], s[3]]}),
            ('queue.remove', {'positions': [0], 'items': [{'position': 0, 'uuid': s[1]}]}),
            ('queue.setIndex', {'index': 0, 'uuid': s[2], 'deviceId': 'dev-a', 'seq': 2})])
        self.assertEqual(self._seen(), ([2, 3], 2))


class QueueRemoveChosenSongTest(unittest.TestCase):
    """queue_remove(items=[{position, uuid}]) takes the song that was chosen, wherever it is now."""

    setUp = SyncContractTest.setUp
    tearDown = SyncContractTest.tearDown
    _queue_uuids = SyncContractTest._queue_uuids

    def test_second_session_with_an_old_list(self):
        a, b, c, d = self.songs[:4]
        queue_mod.queue_add([a, b, c, d], details=DETAILS)
        queue_mod.queue_remove([0], items=[{'position': 0, 'uuid': a}], details=DETAILS)
        r = queue_mod.queue_remove([1], items=[{'position': 1, 'uuid': b}], details=DETAILS)
        self.assertEqual(self._queue_uuids(), [c, d])
        self.assertEqual((r['removed'], r['skippedItems'], r['queueLength']), (1, 0, 2))
        # Already gone: nothing goes, and the answer says so
        r = queue_mod.queue_remove(items=[{'position': 1, 'uuid': b}], details=DETAILS)
        self.assertEqual(self._queue_uuids(), [c, d])
        self.assertEqual((r['removed'], r['skippedItems'], r['queueLength']), (0, 1, 2))

    def test_positions_alone_still_work(self):
        queue_mod.queue_add(self.songs[:4], details=DETAILS)
        r = queue_mod.queue_remove([0, 2, 9], details=DETAILS)
        self.assertEqual(self._queue_uuids(), [self.songs[1], self.songs[3]])
        self.assertEqual(r['removed'], 2)


class SongGroupsContractTest(unittest.TestCase):
    """The groups Browse shows ([Unknown Album], a folder) hold the same songs wherever they are used."""

    setUp = SyncContractTest.setUp
    tearDown = SyncContractTest.tearDown
    _queue_uuids = SyncContractTest._queue_uuids

    def _song(self, uuid, **columns):
        columns = {'uuid': uuid, 'file': f'/m/{uuid}.flac', **columns}
        self.conn.execute(f"INSERT INTO songs ({','.join(columns)}) VALUES ({','.join('?' * len(columns))})",
                          list(columns.values()))

    def _tagged(self):
        """n: no tags, e: empty tags, k: tagged, a: an artist without an album."""
        self.conn.execute("DELETE FROM songs")
        self._song('n')
        self._song('e', artist='', album='')
        self._song('k', artist='Known', album='Album')
        self._song('a', artist='Known')

    def test_album_count_holds_unknown_once(self):
        self.conn.execute("DELETE FROM songs")
        for i in range(60):
            self._song(f'{i:02}', artist='A', album=f'Album {i:02}')
        self._song('n', artist='A')
        r = browse_mod.browse_albums(limit=100)
        self.assertEqual((len(r['items']), r['totalCount']), (62, 62))

    def test_title_filter_ignores_case_beyond_ascii(self):
        self.conn.execute("DELETE FROM songs")
        self._song('a', title='Été indien', album='X')
        self._song('b', title='Straße', album='X')
        self._song('c', title='', album='X', file='/m/ÉTÉ.flac')
        for text, want in (('été', 'ac'), ('ÉTÉ', 'ac'), ('STRASSE', 'b'), ('zz', '')):
            with self.subTest(text):
                r = browse_mod.browse_album_songs('X', filter=text)
                self.assertEqual(''.join(sorted(i['uuid'] for i in r['items'])), want)

    def test_unknown_names(self):
        self._tagged()
        for want, filters in (
                ('aen', {'album': '[Unknown Album]'}),
                ('en', {'artist': '[Unknown Artist]'}),
                ('en', {'artist': '[Unknown Artist]', 'album': '[All Albums]'}),
                ('a', {'artist': 'Known', 'album': '[Unknown Album]'}),
                ('aekn', {'artist': '[All Artists]', 'genre': '[All Genres]'})):
            with self.subTest(**filters):
                for listed in (songs_mod.songs_by_filter(**filters), songs_mod.songs_list(**filters)):
                    self.assertEqual(''.join(sorted(i['uuid'] for i in listed['items'])), want)
                    self.assertEqual(listed['totalCount'], len(want))
                self.assertEqual(songs_mod.songs_count(**filters)['count'], len(want))
                queue_mod.queue_clear(details=DETAILS)
                queue_mod.queue_add_by_filter(**filters, details=DETAILS)
                self.assertEqual(''.join(sorted(self._queue_uuids())), want)

    def test_all_names_count_in_their_own_field(self):
        self._tagged()
        self._song('c', category='[All Albums]')
        self.assertEqual(songs_mod.songs_count(category='[All Albums]')['count'], 1)

    def test_pages_hold_songs_without_a_value(self):
        self.conn.execute("DELETE FROM songs")
        for i in range(7):
            self._song(f's{i}', **({} if i % 2 else {'album': f'Album {i}', 'year': 1990 + i}))
        for sort in ('album', 'year'):
            for order in ('asc', 'desc'):
                with self.subTest(sort=sort, order=order):
                    seen, cursor = [], None
                    while True:
                        r = songs_mod.songs_list(cursor=cursor, limit=2, sort=sort, order=order)
                        seen += [i['uuid'] for i in r['items']]
                        cursor = r['nextCursor']
                        if not cursor:
                            break
                    self.assertEqual(seen, [i['uuid'] for i in songs_mod.songs_list(sort=sort, order=order)['items']])
                    self.assertEqual(len(seen), 7)

    def test_unknown_names_in_a_search(self):
        # Radio sends a search text
        self._tagged()
        for query, want in (('l:eq:"[Unknown Album]"', 'aen'), ('a:eq:"[Unknown Artist]"', 'en'),
                            ('l:ne:"[Unknown Album]"', 'k'), ('NOT a:eq:"[Unknown Artist]"', 'ak'),
                            ('a:eq:Known AND l:eq:"[Unknown Album]"', 'a')):
            with self.subTest(query):
                where, params = music_search.build_sql(music_search.parse_query(query))
                rows = self.conn.execute(f"SELECT uuid FROM songs WHERE {where} ORDER BY uuid", params)
                self.assertEqual(''.join(r['uuid'] for r in rows), want)

    def test_folders_with_a_shared_prefix(self):
        self.conn.execute("DELETE FROM songs")
        for uuid, folder in (('r', 'Rock'), ('l', 'Rock Live'), ('p', '50% off'), ('q', '50 bits off'),
                             ('u', 'a_b'), ('x', 'axb'), ('c', 'rock')):
            self._song(uuid, file=f'/music/{folder}/{uuid}.flac', title=uuid)
        for folder, want in (('/music/Rock', 'r'), ('/music/Rock/', 'r'), ('/music/50% off', 'p'),
                             ('/music/a_b', 'u'), ('/music/rock', 'c'), ('/', 'clpqrux'), ('/music', 'clpqrux')):
            with self.subTest(folder):
                r = songs_mod.songs_by_path(folder)
                self.assertEqual((''.join(sorted(i['uuid'] for i in r['items'])), r['totalCount']),
                                 (want, len(want)))
                queue_mod.queue_clear(details=DETAILS)
                queue_mod.queue_add_by_path(folder, details=DETAILS)
                self.assertEqual(''.join(sorted(self._queue_uuids())), want)
                if len(want) == 1:
                    self.assertEqual([i['uuid'] for i in browse_mod.browse_path(folder)['items']], [want])

    def test_moving_a_folder_leaves_its_namesakes(self):
        self.conn.execute("DELETE FROM songs")
        for uuid, folder in (('u', 'Ro_k'), ('r', 'Rock'), ('c', 'ro_k')):
            self._song(uuid, file=f'/m/{folder}/{uuid}.flac')
        for dry_run, key in ((True, 'affected'), (False, 'updated')):
            self.assertEqual(admin_mod.admin_relocate_paths('/m/Ro_k/', '/new/', dry_run=dry_run, details=DETAILS)[key], 1)
        self.assertEqual([r['file'] for r in self.conn.execute("SELECT file FROM songs ORDER BY uuid")],
                         ['/m/ro_k/c.flac', '/m/Rock/r.flac', '/new/u.flac'])


class QueueReorderDragContractTest(unittest.TestCase):
    """End-to-end contract guard for the drag -> store -> backend reorder chain.

    Regression: a drag that moves an item DOWN BY ONE used to be a silent no-op
    (and every downward move was off-by-one). now-playing.js handleDrop converts
    the drop gap to a target index with (gap > from ? gap - 1 : gap); the store's
    reorderQueue then computed toPos from queue[toIndex - 1] for downward moves,
    applying the post-removal shift a SECOND time. For move-down-by-one that
    collapsed to reorder(p, p), which the backend (correctly) treats as a no-op.

    The fix passes toIndex through directly (toPos = queue[toIndex].position), so
    the REMOTE path lands on the exact same queue as the temp-queue local splice
    (newQueue.splice(fromIndex, 1); splice(toIndex, 0, moved)) -- the behaviour
    the task calls canonical and "works everywhere". These tests replicate the
    (fixed) frontend math and assert the backend agrees with that splice.
    """

    def setUp(self):
        self._tmp = tempfile.NamedTemporaryFile(suffix='.db', delete=False)
        self._tmp.close()
        self.db_path = self._tmp.name
        self.conn = _make_conn(self.db_path)
        db_mod._run_migrations(self.conn)
        self.songs = [f'song-{i}' for i in range(6)]
        self.conn.executemany(
            "INSERT INTO songs (uuid, file, title) VALUES (?, ?, ?)",
            [(u, f'/music/{u}.flac', u) for u in self.songs])
        for m in _PATCH_MODULES:
            m.get_db = lambda c=self.conn: c

    def tearDown(self):
        self.conn.close()
        Path(self.db_path).unlink(missing_ok=True)

    def _seed(self, uuids):
        queue_mod.queue_clear(details=DETAILS)
        r = queue_mod.queue_add(uuids, None, details=DETAILS)
        self.assertFalse(r.get('error'), f'seed failed: {r}')

    def _uuids(self):
        rows = self.conn.execute(
            "SELECT song_uuid, position FROM user_queue WHERE user_id = ? ORDER BY position",
            (USER,)).fetchall()
        self.assertEqual([r['position'] for r in rows], list(range(len(rows))),
                         'positions must stay contiguous from 0')
        return [r['song_uuid'] for r in rows]

    @staticmethod
    def _local_splice(queue, from_index, to_index):
        """temp-queue mode ground truth (player-store.js REMOTE-disabled path)."""
        nq = list(queue)
        moved = nq.pop(from_index)
        nq.insert(to_index, moved)
        return nq

    @staticmethod
    def _store_reorder_args(queue, from_index, to_index):
        """player-store.js reorderQueue REMOTE block, POST-FIX.

        const fromPos = queue[fromIndex].position ?? fromIndex;
        const toPos   = queue[toIndex]?.position ?? toIndex;
        """
        from_pos = queue[from_index]['position']
        to_pos = queue[to_index]['position'] if 0 <= to_index < len(queue) else to_index
        return from_pos, to_pos

    def _drag(self, from_index, to_index):
        """Drive the fixed store math through the real backend queue_reorder and
        assert the result equals the local-splice ground truth."""
        self._seed(self.songs[:5])
        snapshot = [{'uuid': u, 'position': i} for i, u in enumerate(self.songs[:5])]
        expected = [x['uuid'] for x in self._local_splice(snapshot, from_index, to_index)]
        from_pos, to_pos = self._store_reorder_args(snapshot, from_index, to_index)
        r = queue_mod.queue_reorder(from_pos, to_pos, details=DETAILS)
        self.assertFalse(r.get('error'), f'reorder failed: {r}')
        self.assertEqual(self._uuids(), expected,
                         f'drag {from_index}->{to_index} sent reorder({from_pos},{to_pos})')

    def test_move_down_by_one_actually_moves(self):
        # The exact bug: item at index 1 dropped just below the following item.
        # handleDrop: gap = 3 -> to = 2. Pre-fix this sent reorder(1, 1) = no-op.
        self._drag(1, 2)

    def test_move_up_by_one(self):
        self._drag(3, 2)

    def test_move_down_by_two(self):
        # Pre-fix this landed one slot short (off-by-one), not a no-op.
        self._drag(0, 2)

    def test_move_up_by_two(self):
        self._drag(4, 2)

    def test_move_down_to_end(self):
        self._drag(0, 4)

    def test_move_up_to_front(self):
        self._drag(4, 0)

    def test_all_index_pairs_match_local_splice(self):
        # Exhaustive: every REMOTE reorder must match the temp-queue splice.
        for f in range(5):
            for t in range(5):
                if f == t:
                    continue  # store early-returns on fromIndex === toIndex
                with self.subTest(frm=f, to=t):
                    self._drag(f, t)

    def test_batch_move_down_by_one_unaffected(self):
        # Batch path passes the raw drop gap (handleDrop line 990: target = gap,
        # NOT gap - 1) and the backend applies the single adjustment, so it was
        # never double-shifted. Guard that it stays correct.
        self._seed(self.songs[:5])
        # Drag item at index 1 below the following item: gap = 3 (batch target).
        r = queue_mod.queue_reorder_batch([1], 3, details=DETAILS)
        self.assertFalse(r.get('error'), f'batch reorder failed: {r}')
        self.assertEqual(
            self._uuids(),
            [self.songs[0], self.songs[2], self.songs[1], self.songs[3], self.songs[4]])


class RadioDuplicatesContractTest(unittest.TestCase):
    """Radio start must not crash on duplicate playlist/queue entries.

    Playlists (PK (playlist_id, position)) and the queue support the same song
    appearing more than once, but sca_song_pool/sca_original_seeds are keyed on
    (user_id, song_uuid). sca_start_from_playlist/queue dedupe order-preserving
    before the pool copy - the plain INSERTs used to raise IntegrityError and
    radio failed to start entirely. The private backend mirrors this contract.
    """

    def setUp(self):
        self._tmp = tempfile.NamedTemporaryFile(suffix='.db', delete=False)
        self._tmp.close()
        self.db_path = self._tmp.name
        self.conn = _make_conn(self.db_path)
        db_mod._run_migrations(self.conn)
        self.songs = [f'song-{i}' for i in range(4)]
        self.conn.executemany(
            "INSERT INTO songs (uuid, file, title) VALUES (?, ?, ?)",
            [(u, f'/music/{u}.flac', u) for u in self.songs])
        from backend.api import radio as radio_mod
        self.radio = radio_mod
        for m in _PATCH_MODULES + [radio_mod]:
            m.get_db = lambda c=self.conn: c

    def tearDown(self):
        self.conn.close()
        Path(self.db_path).unlink(missing_ok=True)

    def _pool_uuids(self):
        rows = self.conn.execute(
            "SELECT song_uuid FROM sca_song_pool WHERE user_id = ?", (USER,)).fetchall()
        return sorted(r['song_uuid'] for r in rows)

    def test_start_from_playlist_with_duplicates(self):
        created = playlists_mod.playlists_create('dups', details=DETAILS)
        pid = created['id']
        # A playlist with song-0 twice (positions are the PK, uuids repeat)
        entries = [self.songs[0], self.songs[1], self.songs[0], self.songs[2]]
        self.conn.executemany(
            "INSERT INTO playlist_songs (playlist_id, song_uuid, position) VALUES (?, ?, ?)",
            [(pid, u, i) for i, u in enumerate(entries)])

        r = self.radio.sca_start_from_playlist(pid, details=DETAILS)
        self.assertTrue(r.get('success'), f'radio must start despite duplicates: {r}')
        self.assertEqual(r['poolSize'], 3, 'pool size is the DISTINCT song count')
        self.assertEqual(self._pool_uuids(), sorted(entries[:2] + [self.songs[2]]))

    def test_start_from_queue_with_duplicates(self):
        queue_mod.queue_add([self.songs[0], self.songs[1], self.songs[0]], None, details=DETAILS)
        r = self.radio.sca_start_from_queue(details=DETAILS)
        self.assertTrue(r.get('success'), f'radio must start despite duplicates: {r}')
        self.assertEqual(self._pool_uuids(), sorted([self.songs[0], self.songs[1]]))


class ShareTokenContractTest(unittest.TestCase):
    """Least-privilege contract for share links (playlists_get_songs_by_token).

    The unguessable share token is the capability: it grants anonymous read
    access to exactly the playlist it was minted for, and nothing else. The
    user-scoped playlists_get_songs stays require='user' (enforced at the
    dispatch layer; here we pin the shapes and the token semantics). The
    private backend (swapi_apps/music.py) mirrors this contract.
    """

    def setUp(self):
        self._tmp = tempfile.NamedTemporaryFile(suffix='.db', delete=False)
        self._tmp.close()
        self.db_path = self._tmp.name
        self.conn = _make_conn(self.db_path)
        db_mod._run_migrations(self.conn)
        self.songs = [f'song-{i}' for i in range(4)]
        self.conn.executemany(
            "INSERT INTO songs (uuid, file, title) VALUES (?, ?, ?)",
            [(u, f'/music/{u}.flac', u) for u in self.songs])
        for m in _PATCH_MODULES:
            m.get_db = lambda c=self.conn: c
        created = playlists_mod.playlists_create('shared', details=DETAILS)
        self.playlist_id = created['id']
        playlists_mod.playlists_add_songs(self.playlist_id, self.songs, details=DETAILS)
        self.token = playlists_mod.playlists_share(self.playlist_id, details=DETAILS)['share_token']
        # The songs of a share link are signed with the app's key
        app = Flask('backend.app')
        app.config['SECRET_KEY'] = 'test'
        self._app = app.app_context()
        self._app.push()

    def tearDown(self):
        self._app.pop()
        self.conn.close()
        Path(self.db_path).unlink(missing_ok=True)

    def test_valid_token_returns_all_songs_without_user_context(self):
        # No details/user argument at all - the token is the only credential.
        r = playlists_mod.playlists_get_songs_by_token(self.token)
        self.assertEqual([i['uuid'] for i in r['items']], self.songs)
        self.assertEqual(r['totalCount'], len(self.songs))
        self.assertFalse(r['hasMore'])

    def test_token_pagination_matches_get_songs_shape(self):
        r1 = playlists_mod.playlists_get_songs_by_token(self.token, limit=3)
        self.assertEqual(len(r1['items']), 3)
        self.assertTrue(r1['hasMore'])
        r2 = playlists_mod.playlists_get_songs_by_token(self.token, cursor=r1['nextCursor'])
        self.assertEqual([i['uuid'] for i in r2['items']], self.songs[3:])
        self.assertEqual(set(r1.keys()), set(r2.keys()))
        # Same envelope keys as the authenticated endpoint.
        auth = playlists_mod.playlists_get_songs(self.playlist_id, details=DETAILS)
        self.assertEqual(set(r1.keys()), set(auth.keys()))

    def test_unknown_and_empty_tokens_are_generic_not_found(self):
        with self.assertRaises(ValueError):
            playlists_mod.playlists_get_songs_by_token('no-such-token')
        with self.assertRaises(ValueError):
            playlists_mod.playlists_get_songs_by_token('')
        with self.assertRaises(ValueError):
            playlists_mod.playlists_get_songs_by_token(None)

    def test_unshared_playlist_is_unreachable_by_token(self):
        # A second, unshared playlist must not be reachable via any token -
        # including the first playlist's (token maps to exactly one playlist).
        other = playlists_mod.playlists_create('unshared', details=DETAILS)
        playlists_mod.playlists_add_songs(other['id'], self.songs[:1], details=DETAILS)
        r = playlists_mod.playlists_get_songs_by_token(self.token)
        self.assertEqual(r['totalCount'], len(self.songs), 'token must resolve its own playlist only')

    def test_by_token_metadata_has_no_owner_identity(self):
        meta = playlists_mod.playlists_by_token(self.token)
        self.assertNotIn('user_id', meta)
        self.assertEqual(meta['name'], 'shared')
        self.assertEqual(meta['song_count'], len(self.songs))


if __name__ == '__main__':
    unittest.main(verbosity=2)
