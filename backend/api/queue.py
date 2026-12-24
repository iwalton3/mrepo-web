"""
Queue API module for mrepo.

Provides server-side queue management for playback.
"""

from collections import defaultdict, deque
from datetime import datetime
from itertools import islice

from ..app import api_method
from ..db import get_db, rows_to_list
from ..music_search import filter_conditions, one_copy, prefix_range


# A row whose song has left the library stays in user_queue, hidden: foreign keys are off. Every
# position a client sends or receives counts the visible rows only, from 0. A read maps the stored
# numbers and never writes; every write calls _close_gaps() first, inside its own transaction.

def _visible_index(cur, user_id):
    """The stored queue_index, counted in visible rows."""
    cur.execute("""
        SELECT COUNT(*) AS total,
               COALESCE(SUM(q.position < COALESCE(
                   (SELECT queue_index FROM user_playback_state WHERE user_id = ?), 0)), 0) AS before
        FROM user_queue q
        JOIN songs s ON s.uuid = q.song_uuid
        WHERE q.user_id = ?
    """, (user_id, user_id))
    row = cur.fetchone()
    return max(0, min(row['before'], row['total'] - 1))


def _write_queue(cur, user_id, uuids):
    cur.execute("DELETE FROM user_queue WHERE user_id = ?", (user_id,))
    cur.executemany("INSERT INTO user_queue (user_id, song_uuid, position) VALUES (?, ?, ?)",
                    [(user_id, uuid, i) for i, uuid in enumerate(uuids)])


def _close_gaps(cur, user_id):
    """Drop the hidden rows, number the rest from 0 and move queue_index along."""
    # Without a row the top song is the current one (_visible_index), and the UPDATEs that keep a song
    # current while the queue changes around it need a row to update
    cur.execute("""
        INSERT INTO user_playback_state (user_id, queue_index, updated_at) VALUES (?, 0, ?)
        ON CONFLICT DO NOTHING
    """, (user_id, datetime.utcnow()))
    cur.execute("""
        SELECT COUNT(*) AS total, COUNT(s.uuid) AS visible, MAX(q.position) AS last
        FROM user_queue q
        LEFT JOIN songs s ON s.uuid = q.song_uuid
        WHERE q.user_id = ?
    """, (user_id,))
    row = cur.fetchone()
    if row['total'] == row['visible'] and row['last'] in (None, row['total'] - 1):
        return

    index = _visible_index(cur, user_id)
    cur.execute("""
        SELECT q.song_uuid FROM user_queue q
        JOIN songs s ON s.uuid = q.song_uuid
        WHERE q.user_id = ? ORDER BY q.position
    """, (user_id,))
    _write_queue(cur, user_id, [r['song_uuid'] for r in cur.fetchall()])
    cur.execute("UPDATE user_playback_state SET queue_index = ? WHERE user_id = ?", (index, user_id))


def _reset_index(cur, user_id):
    # Never INSERT OR REPLACE on user_playback_state: it deletes and re-inserts the row, resetting
    # every column not in the list (active_device_id/seq), and the next focus refresh then takes
    # another device for the active one and jumps position.
    cur.execute("""
        INSERT INTO user_playback_state (user_id, queue_index, updated_at)
        VALUES (?, 0, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            queue_index = 0,
            updated_at = excluded.updated_at
    """, (user_id, datetime.utcnow()))


SONG_COLUMNS = """s.uuid, s.type, s.category, s.genre, s.artist, s.album, s.title,
                      s.file, s.album_artist, s.track_number, s.disc_number, s.year,
                      s.duration_seconds, s.seekable, s.replay_gain_track, s.replay_gain_album,
                      s.key, s.bpm"""


def _playback(cur, user_id):
    cur.execute("""
        SELECT play_mode, sca_enabled, volume, active_device_id, active_device_seq
        FROM user_playback_state WHERE user_id = ?
    """, (user_id,))
    state = cur.fetchone()

    return {
        'queueIndex': _visible_index(cur, user_id),
        'activeDeviceId': state['active_device_id'] if state else None,
        'activeDeviceSeq': state['active_device_seq'] if state else 0,
        'playMode': state['play_mode'] if state else 'sequential',
        'scaEnabled': bool(state['sca_enabled']) if state else False,
        'volume': state['volume'] if state else 1.0
    }


def _changed(cur, user_id, brought_in=()):
    """What every change of the queue answers, read in its own transaction: the order as uuids, the
    playback state, and in full only the songs it brought in. The client has the others: a queue of
    5,000 songs in full is over 2 MB."""
    cur.execute("""
        SELECT q.song_uuid FROM user_queue q
        JOIN songs s ON s.uuid = q.song_uuid
        WHERE q.user_id = ? ORDER BY q.position
    """, (user_id,))
    order = [row['song_uuid'] for row in cur.fetchall()]

    rows, wanted = [], list(dict.fromkeys(brought_in))
    for i in range(0, len(wanted), 500):
        chunk = wanted[i:i + 500]
        cur.execute(f"SELECT {SONG_COLUMNS} FROM songs s WHERE s.uuid IN ({','.join('?' * len(chunk))})", chunk)
        rows += rows_to_list(cur.fetchall())
    return {'order': order, 'rows': rows, 'queueLength': len(order), **_playback(cur, user_id)}


@api_method('queue_list', require='user')
def queue_list(cursor=None, limit=None, details=None):
    """Get the current user's queue."""
    # Note: cursor/limit ignored - queue is returned in full
    cur = get_db().cursor()
    user_id = details['user_id']
    cur.execute("BEGIN")  # the rows and the index are of one moment
    try:
        cur.execute(f"""
            SELECT {SONG_COLUMNS}, q.position
            FROM user_queue q
            JOIN songs s ON q.song_uuid = s.uuid
            WHERE q.user_id = ?
            ORDER BY q.position
        """, (user_id,))
        items = rows_to_list(cur.fetchall())
        for i, item in enumerate(items):
            item['position'] = i
        return {'items': items, **_playback(cur, user_id), 'nextCursor': None, 'hasMore': False}
    finally:
        cur.execute("COMMIT")


def _known_songs(cur, uuids):
    """The uuids that are in the library, in order, duplicates included."""
    known = set()
    wanted = list(set(uuids))
    for i in range(0, len(wanted), 500):
        chunk = wanted[i:i + 500]
        cur.execute(f"SELECT uuid FROM songs WHERE uuid IN ({','.join('?' * len(chunk))})", chunk)
        known.update(row['uuid'] for row in cur.fetchall())
    return [uuid for uuid in uuids if uuid in known]


@api_method('queue_add', require='user')
def queue_add(song_uuids, position=None, replace=False, details=None, _conn=None):
    """Add songs to the queue: at the end, at `position`, or in place of the whole queue.

    With no known song among them nothing changes, also with `replace`.
    Answers {added, queueLength} and, outside a sync batch, the new queue as _changed() has it.
    """
    if replace and position is not None:
        raise ValueError('replace takes no position')
    own_conn = _conn is None
    conn = _conn if _conn else get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    try:
        # Use BEGIN IMMEDIATE to acquire write lock for atomic position calculation
        if own_conn:
            cur.execute("BEGIN IMMEDIATE")

        uuids = _known_songs(cur, song_uuids or [])
        if uuids:
            if replace:
                cur.execute("DELETE FROM user_queue WHERE user_id = ?", (user_id,))
                _reset_index(cur, user_id)
            else:
                _close_gaps(cur, user_id)
            cur.execute("SELECT COUNT(*) FROM user_queue WHERE user_id = ?", (user_id,))
            length = cur.fetchone()[0]
            insert_pos = length if position is None else max(0, min(int(position), length))

            if insert_pos < length:
                # Shift by way of negative positions: SQLite checks the unique (user_id, position)
                # row by row, and a direct shift runs into the next row
                cur.execute("""
                    UPDATE user_queue SET position = -(position + ?) - 1
                    WHERE user_id = ? AND position >= ?
                """, (len(uuids), user_id, insert_pos))
                cur.execute("""
                    UPDATE user_queue SET position = -position - 1
                    WHERE user_id = ? AND position < 0
                """, (user_id,))
                # The song that is playing stays the current one
                cur.execute("""
                    UPDATE user_playback_state SET queue_index = queue_index + ?, updated_at = ?
                    WHERE user_id = ? AND queue_index >= ?
                """, (len(uuids), datetime.utcnow(), user_id, insert_pos))

            cur.executemany("INSERT INTO user_queue (user_id, song_uuid, position) VALUES (?, ?, ?)",
                            [(user_id, uuid, insert_pos + i) for i, uuid in enumerate(uuids)])

        if not own_conn:
            cur.execute("""
                SELECT COUNT(*) FROM user_queue q JOIN songs s ON s.uuid = q.song_uuid WHERE q.user_id = ?
            """, (user_id,))
            return {'added': len(uuids), 'queueLength': cur.fetchone()[0]}

        # Read before the commit: with two replaces at once each caller gets its own queue
        state = _changed(cur, user_id, uuids)
        cur.execute("COMMIT")
        return {**state, 'added': len(uuids)}
    except Exception as e:
        if own_conn:
            try:
                cur.execute("ROLLBACK")
            except:
                pass
        raise


@api_method('queue_add_by_path', require='user')
def queue_add_by_path(path, position=None, limit=1000, replace=False, details=None):
    """Add the songs of a folder, subfolders included, to the queue."""
    conn = get_db()
    cur = conn.cursor()

    limit = min(int(limit), 5000)

    in_folder, params = prefix_range('file', path.rstrip('/') + '/')
    cur.execute(f"SELECT uuid FROM songs WHERE {in_folder} ORDER BY file LIMIT ?", params + [limit])

    uuids = [row['uuid'] for row in cur.fetchall()]

    return queue_add(uuids, position=position, replace=replace, details=details)


@api_method('queue_add_by_filter', require='user')
def queue_add_by_filter(category=None, genre=None, artist=None, album=None,
                        position=None, limit=1000, replace=False, details=None):
    """Add songs matching filters to the queue; of an album with several copies, one (see one_copy)."""
    conn = get_db()
    cur = conn.cursor()

    limit = min(int(limit), 5000)

    conditions, params = filter_conditions(category, genre, artist, album)

    where_clause = " AND ".join(conditions) if conditions else "1=1"
    order_by = "artist, album, disc_number, track_number"

    cur.execute(f"""
        SELECT uuid, artist, album, title, file FROM songs WHERE {where_clause} ORDER BY {order_by}
    """, params)

    uuids = [row['uuid'] for row in islice(one_copy(cur), limit)]
    cur.close()  # a read that is not finished can refuse the write that follows

    return queue_add(uuids, position=position, replace=replace, details=details)


@api_method('queue_add_by_playlist', require='user')
def queue_add_by_playlist(playlist_id, position=None, shuffle=False, replace=False, details=None):
    """Add songs from a playlist to the queue."""
    conn = get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    # Check access
    cur.execute("""
        SELECT user_id, is_public FROM playlists WHERE id = ?
    """, (playlist_id,))
    playlist = cur.fetchone()

    if not playlist:
        raise ValueError('Playlist not found')
    # Compare as strings since user_id column is TEXT
    if str(playlist['user_id']) != str(user_id) and not playlist['is_public']:
        raise ValueError('Access denied')

    order_by = "RANDOM()" if shuffle else "ps.position"

    cur.execute(f"""
        SELECT ps.song_uuid
        FROM playlist_songs ps
        WHERE ps.playlist_id = ?
        ORDER BY {order_by}
    """, (playlist_id,))

    uuids = [row['song_uuid'] for row in cur.fetchall()]

    return queue_add(uuids, position=position, replace=replace, details=details)


def _resolve_verified_queue_positions(cur, user_id, items):
    """Resolve queue positions a client saw against the CURRENT queue.

    The client sends {position, uuid} pairs from the list it has. The queue may
    have changed since (another device, or an offline batch replayed later), so
    raw positions could hit the wrong songs. For each pair: if the uuid still sits at the recorded position, use it; else use
    the nearest unclaimed occurrence of that uuid; if the uuid is gone, skip the
    item. Pairs without a uuid (older clients / no cache) fall back to the raw
    position when it still exists.

    Returns (resolved_positions, skipped_count).
    """
    cur.execute("""
        SELECT position, song_uuid FROM user_queue
        WHERE user_id = ? ORDER BY position ASC
    """, (user_id,))
    rows = cur.fetchall()
    by_pos = {row['position']: row['song_uuid'] for row in rows}
    uuid_positions = {}
    for row in rows:
        uuid_positions.setdefault(row['song_uuid'], []).append(row['position'])

    claimed = set()
    resolved = []
    skipped = 0
    for item in items:
        pos = item.get('position')
        song_uuid = item.get('uuid')
        if song_uuid is None:
            if pos in by_pos and pos not in claimed:
                claimed.add(pos)
                resolved.append(pos)
            else:
                skipped += 1
            continue
        if pos is not None and by_pos.get(pos) == song_uuid and pos not in claimed:
            claimed.add(pos)
            resolved.append(pos)
            continue
        candidates = [p for p in uuid_positions.get(song_uuid, []) if p not in claimed]
        if candidates:
            anchor = pos if pos is not None else 0
            nearest = min(candidates, key=lambda p: abs(p - anchor))
            claimed.add(nearest)
            resolved.append(nearest)
        else:
            skipped += 1
    return resolved, skipped


@api_method('queue_remove', require='user')
def queue_remove(positions=None, items=None, details=None, _conn=None):
    """Remove songs from the queue.

    items: [{position, uuid}], the rows as the client saw them; each is taken where that song
    is now, or skipped (counted in skippedItems) if it is gone.
    positions: row numbers alone, from older clients; used when there are no items.
    """
    own_conn = _conn is None
    conn = _conn if _conn else get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    try:
        if own_conn:
            cur.execute("BEGIN IMMEDIATE")
        _close_gaps(cur, user_id)

        resolved, skipped = _resolve_verified_queue_positions(
            cur, user_id, items or [{'position': p} for p in positions or []])
        removed = set(resolved)

        cur.execute("""
            SELECT song_uuid FROM user_queue WHERE user_id = ? ORDER BY position
        """, (user_id,))
        songs = [row['song_uuid'] for i, row in enumerate(cur.fetchall()) if i not in removed]

        if removed:
            _write_queue(cur, user_id, songs)

            # Removal preserves order, so the current song moves up by the number of removed rows
            # before it. If it was removed itself, the song that takes its row becomes current.
            cur.execute("SELECT queue_index FROM user_playback_state WHERE user_id = ?", (user_id,))
            idx_row = cur.fetchone()
            if idx_row is not None:
                current_index = idx_row['queue_index'] or 0
                new_index = current_index - sum(1 for p in removed if p < current_index)
                cur.execute("""
                    UPDATE user_playback_state
                    SET queue_index = ?, updated_at = ?
                    WHERE user_id = ?
                """, (max(0, min(new_index, len(songs) - 1)), datetime.utcnow(), user_id))

        result = {'removed': len(removed), 'skippedItems': skipped, 'queueLength': len(songs)}
        if own_conn:
            result.update(_changed(cur, user_id))
            cur.execute("COMMIT")
        return result
    except Exception as e:
        if own_conn:
            try:
                cur.execute("ROLLBACK")
            except:
                pass
        raise


@api_method('queue_clear', require='user')
def queue_clear(details=None, _conn=None):
    """Clear the entire queue."""
    own_conn = _conn is None
    conn = _conn if _conn else get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    try:
        if own_conn:
            cur.execute("BEGIN IMMEDIATE")

        # Get count before clearing
        cur.execute("SELECT COUNT(*) FROM user_queue q JOIN songs s ON s.uuid = q.song_uuid WHERE q.user_id = ?", (user_id,))
        count = cur.fetchone()[0]

        cur.execute("DELETE FROM user_queue WHERE user_id = ?", (user_id,))

        _reset_index(cur, user_id)

        result = {'cleared': count}
        if own_conn:
            result.update(_changed(cur, user_id))
            cur.execute("COMMIT")
        return result
    except Exception as e:
        if own_conn:
            try:
                cur.execute("ROLLBACK")
            except:
                pass
        raise


@api_method('queue_reorder', require='user')
def queue_reorder(from_pos, to_pos, details=None, _conn=None):
    """Move a song within the queue."""
    own_conn = _conn is None
    conn = _conn if _conn else get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    try:
        if own_conn:
            cur.execute("BEGIN IMMEDIATE")
        _close_gaps(cur, user_id)

        # Get all songs
        cur.execute("""
            SELECT song_uuid FROM user_queue WHERE user_id = ? ORDER BY position
        """, (user_id,))
        songs = [row['song_uuid'] for row in cur.fetchall()]

        if from_pos < 0 or from_pos >= len(songs):
            if own_conn:
                cur.execute("ROLLBACK")
            raise ValueError('Invalid from_pos')
        if to_pos < 0 or to_pos >= len(songs):
            if own_conn:
                cur.execute("ROLLBACK")
            raise ValueError('Invalid to_pos')

        # Reorder in memory
        song = songs.pop(from_pos)
        songs.insert(to_pos, song)

        # Update database
        _write_queue(cur, user_id, songs)

        # Maintain queue_index so the currently-playing song stays anchored
        # after the move (otherwise the stored index keeps pointing at whatever
        # song now occupies the old slot).
        cur.execute("SELECT queue_index FROM user_playback_state WHERE user_id = ?", (user_id,))
        idx_row = cur.fetchone()
        if idx_row is not None:
            ci = idx_row['queue_index'] or 0
            if ci == from_pos:
                new_index = to_pos
            elif from_pos < to_pos:
                # Moving down: items in (from_pos, to_pos] shift left by one
                new_index = ci - 1 if from_pos < ci <= to_pos else ci
            else:
                # Moving up: items in [to_pos, from_pos) shift right by one
                new_index = ci + 1 if to_pos <= ci < from_pos else ci
            new_index = max(0, min(new_index, len(songs) - 1)) if songs else 0
            cur.execute("""
                UPDATE user_playback_state
                SET queue_index = ?, updated_at = ?
                WHERE user_id = ?
            """, (new_index, datetime.utcnow(), user_id))

        result = {'success': True}
        if own_conn:
            result.update(_changed(cur, user_id))
            cur.execute("COMMIT")
        return result
    except ValueError:
        raise
    except Exception as e:
        if own_conn:
            try:
                cur.execute("ROLLBACK")
            except:
                pass
        raise


@api_method('queue_reorder_batch', require='user')
def queue_reorder_batch(from_positions, to_position, details=None, _conn=None):
    """Move multiple songs to a single target position (maintains relative order)."""
    own_conn = _conn is None
    conn = _conn if _conn else get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    try:
        if own_conn:
            cur.execute("BEGIN IMMEDIATE")
        _close_gaps(cur, user_id)

        # Get all songs
        cur.execute("""
            SELECT song_uuid FROM user_queue WHERE user_id = ? ORDER BY position
        """, (user_id,))
        all_uuids = [row['song_uuid'] for row in cur.fetchall()]

        # Deduplicate/normalize the source positions and drop out-of-range ones
        from_positions_sorted = sorted(set(int(p) for p in from_positions or []))
        to_position = int(to_position)
        valid_positions = [p for p in from_positions_sorted if 0 <= p < len(all_uuids)]

        if not valid_positions:
            result = {'success': True, 'moved': 0}
            if own_conn:
                result.update(_changed(cur, user_id))
                cur.execute("COMMIT")
            return result

        # Extract items to move (maintaining relative order)
        items_to_move = [all_uuids[p] for p in valid_positions]

        # Create new list without the moved items
        positions_set = set(valid_positions)
        remaining = [uuid for i, uuid in enumerate(all_uuids) if i not in positions_set]

        # Calculate adjusted target (account for removed items before target).
        # This matches the frontend reorderQueueBatch math so client and server
        # agree on where the block lands.
        adjusted_target = to_position
        for pos in valid_positions:
            if pos < to_position:
                adjusted_target -= 1
        adjusted_target = max(0, min(adjusted_target, len(remaining)))

        # Build new queue: items before target, moved items, items after target
        new_queue = remaining[:adjusted_target] + items_to_move + remaining[adjusted_target:]

        # Update database
        _write_queue(cur, user_id, new_queue)

        # Maintain queue_index across the batch move (positional, exact).
        cur.execute("SELECT queue_index FROM user_playback_state WHERE user_id = ?", (user_id,))
        idx_row = cur.fetchone()
        if idx_row is not None:
            ci = idx_row['queue_index'] or 0
            if ci in positions_set:
                # Current song was one of the moved items; it lands inside the
                # re-inserted block at its relative offset among moved items.
                playing_offset = valid_positions.index(ci)
                new_index = adjusted_target + playing_offset
            else:
                # Not moved: its index in the remaining list is ci minus moved
                # items before it; the re-inserted block shifts it right if it
                # lands at/before the current slot.
                moved_before = sum(1 for p in valid_positions if p < ci)
                rem_idx = ci - moved_before
                new_index = rem_idx if rem_idx < adjusted_target else rem_idx + len(items_to_move)
            new_index = max(0, min(new_index, len(new_queue) - 1)) if new_queue else 0
            cur.execute("""
                UPDATE user_playback_state
                SET queue_index = ?, updated_at = ?
                WHERE user_id = ?
            """, (new_index, datetime.utcnow(), user_id))

        result = {'success': True, 'moved': len(items_to_move)}
        if own_conn:
            result.update(_changed(cur, user_id))
            cur.execute("COMMIT")
        return result
    except Exception as e:
        if own_conn:
            try:
                cur.execute("ROLLBACK")
            except:
                pass
        raise


def _order_queue(cur, user_id, uuids):
    """Put the queue in the order of `uuids`, as a sort that was made offline left it. For the sync only.

    Each uuid takes the first row of that song that is not taken yet. One without a row left is passed
    over. Rows that no uuid names, which another device added since, go to the end in their own order.
    The current row stays with its song. An empty list changes nothing.
    """
    if uuids:
        _close_gaps(cur, user_id)
        cur.execute("SELECT song_uuid FROM user_queue WHERE user_id = ? ORDER BY position", (user_id,))
        songs = [row['song_uuid'] for row in cur.fetchall()]
        free = defaultdict(deque)
        for i, uuid in enumerate(songs):
            free[uuid].append(i)
        rows = [free[uuid].popleft() for uuid in uuids if free[uuid]]
        rows += sorted(i for left in free.values() for i in left)
        _write_queue(cur, user_id, [songs[i] for i in rows])

        cur.execute("SELECT queue_index FROM user_playback_state WHERE user_id = ?", (user_id,))
        index = cur.fetchone()['queue_index'] or 0
        if index in rows:
            cur.execute("UPDATE user_playback_state SET queue_index = ?, updated_at = ? WHERE user_id = ?",
                        (rows.index(index), datetime.utcnow(), user_id))
    return {'success': True}


@api_method('queue_set_index', require='user')
def queue_set_index(index, device_id=None, seq=None, uuid=None, details=None, _conn=None):
    """Set the current playback position in the queue.

    Args:
        index: Position in queue
        device_id: Unique device identifier (for per-device sequence tracking)
        seq: Sequence number from this device (monotonically increasing per device)
        uuid: The song in that row as the client saw it. If the row has another song by now, its
            nearest row counts; if the song is gone, the current row stays
    """
    own_conn = _conn is None
    conn = _conn if _conn else get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    try:
        if own_conn:
            cur.execute("BEGIN IMMEDIATE")

        # New device+seq approach: each device has its own sequence counter
        if device_id is not None and seq is not None:
            # Get stored seq for this device
            cur.execute("""
                SELECT seq FROM device_queue_seqs WHERE user_id = ? AND device_id = ?
            """, (user_id, device_id))
            row = cur.fetchone()
            stored_seq = row['seq'] if row else 0

            # Reject if seq is not higher (stale or replay)
            if seq <= stored_seq:
                if own_conn:
                    cur.execute("ROLLBACK")
                return {'success': True, 'skipped': True, 'reason': 'stale_seq'}

        # After the check: a stale number writes nothing, also inside a sync batch
        _close_gaps(cur, user_id)
        if uuid is not None:
            found, _skipped = _resolve_verified_queue_positions(cur, user_id, [{'position': index, 'uuid': uuid}])
            if found:
                index = found[0]
            else:
                cur.execute("SELECT queue_index FROM user_playback_state WHERE user_id = ?", (user_id,))
                index = cur.fetchone()['queue_index'] or 0

        if device_id is not None and seq is not None:
            # Update this device's seq
            cur.execute("""
                INSERT INTO device_queue_seqs (user_id, device_id, seq)
                VALUES (?, ?, ?)
                ON CONFLICT(user_id, device_id) DO UPDATE SET seq = ?
            """, (user_id, device_id, seq, seq))

            # Update position and mark this device as active
            cur.execute("""
                INSERT INTO user_playback_state (user_id, queue_index, updated_at, active_device_id, active_device_seq)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET queue_index = ?, updated_at = ?, active_device_id = ?, active_device_seq = ?
            """, (user_id, index, datetime.utcnow(), device_id, seq, index, datetime.utcnow(), device_id, seq))

            if own_conn:
                cur.execute("COMMIT")
            return {'success': True, 'skipped': False}

        # Legacy path: no device tracking, just update
        cur.execute("""
            INSERT INTO user_playback_state (user_id, queue_index, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET queue_index = ?, updated_at = ?
        """, (user_id, index, datetime.utcnow(), index, datetime.utcnow()))

        if own_conn:
            cur.execute("COMMIT")
        return {'success': True, 'skipped': False}
    except Exception as e:
        if own_conn:
            try:
                cur.execute("ROLLBACK")
            except:
                pass
        raise


@api_method('queue_sort', require='user')
def queue_sort(sort_by='artist', order='asc', details=None):
    """Sort the queue by a field."""
    conn = get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    # Autocommit mode: the read-sort-rebuild below must be atomic or a
    # concurrent reader sees a half-rebuilt (empty/partial) queue.
    cur.execute("BEGIN IMMEDIATE")
    try:
        return _queue_sort_locked(cur, user_id, sort_by, order)
    except Exception:
        try:
            cur.execute("ROLLBACK")
        except Exception:
            pass
        raise


def _queue_sort_locked(cur, user_id, sort_by, order):
    _close_gaps(cur, user_id)

    # Get current playing song UUID before sorting
    cur.execute("""
        SELECT queue_index FROM user_playback_state WHERE user_id = ?
    """, (user_id,))
    state = cur.fetchone()
    current_index = state['queue_index'] if state else 0

    cur.execute("""
        SELECT song_uuid FROM user_queue WHERE user_id = ? AND position = ?
    """, (user_id, current_index))
    current_song = cur.fetchone()
    current_uuid = current_song['song_uuid'] if current_song else None

    # Count which occurrence of this UUID we're at (1st, 2nd, 3rd, etc.)
    # This handles duplicate songs in the queue correctly
    current_occurrence = 0
    if current_uuid:
        cur.execute("""
            SELECT COUNT(*) FROM user_queue
            WHERE user_id = ? AND song_uuid = ? AND position <= ?
        """, (user_id, current_uuid, current_index))
        current_occurrence = cur.fetchone()[0]  # 1-based count

    sort_map = {
        'title': 's.title',
        'artist': 's.artist, s.album, s.disc_number, s.track_number',
        'album': 's.album, s.disc_number, s.track_number',
        'track': 's.artist, s.album, s.disc_number, s.track_number',
        'year': 's.year',
        'duration': 's.duration_seconds',
        'random': 'RANDOM()',
    }
    order_by = sort_map.get(sort_by, 's.artist, s.album, s.disc_number, s.track_number')
    if order.lower() == 'desc' and sort_by != 'random':
        order_by = ', '.join(f'{column} DESC' for column in order_by.split(', '))

    cur.execute(f"""
        SELECT q.song_uuid
        FROM user_queue q
        JOIN songs s ON q.song_uuid = s.uuid
        WHERE q.user_id = ?
        ORDER BY {order_by}
    """, (user_id,))

    songs = [row['song_uuid'] for row in cur.fetchall()]

    # Update positions
    _write_queue(cur, user_id, songs)

    # Find new index of current song (handling duplicates)
    new_index = 0
    if current_uuid and current_uuid in songs:
        # Find the nth occurrence of this UUID in the sorted list
        occurrence_count = 0
        for i, uuid in enumerate(songs):
            if uuid == current_uuid:
                occurrence_count += 1
                if occurrence_count == current_occurrence:
                    new_index = i
                    break
        else:
            # If exact occurrence not found, use last occurrence
            for i in range(len(songs) - 1, -1, -1):
                if songs[i] == current_uuid:
                    new_index = i
                    break

    # Update queue_index to point to the same song
    cur.execute("""
        UPDATE user_playback_state SET queue_index = ?, updated_at = ?
        WHERE user_id = ?
    """, (new_index, datetime.utcnow(), user_id))

    result = {'success': True, 'newIndex': new_index, **_changed(cur, user_id)}
    cur.execute("COMMIT")
    return result


@api_method('queue_save_as_playlist', require='user')
def queue_save_as_playlist(name, description='', is_public=False, details=None):
    """Save the current queue as a new playlist."""
    conn = get_db()
    cur = conn.cursor()
    user_id = details['user_id']

    if not name or not name.strip():
        raise ValueError('Playlist name is required')

    final_name = name.strip()

    # Handle duplicate names by appending (2), (3), etc.
    cur.execute("""
        SELECT name FROM playlists WHERE user_id = ? AND name LIKE ?
    """, (user_id, final_name + '%'))
    existing = [row['name'] for row in cur.fetchall()]

    if final_name in existing:
        counter = 2
        while f"{final_name} ({counter})" in existing:
            counter += 1
        final_name = f"{final_name} ({counter})"

    # Create playlist
    cur.execute("""
        INSERT INTO playlists (user_id, name, description, is_public)
        VALUES (?, ?, ?, ?)
    """, (user_id, final_name, description or '', 1 if is_public else 0))
    playlist_id = cur.lastrowid

    # Preserve the full queue order INCLUDING duplicates - a playlist may
    # legitimately contain the same song more than once, so saving a queue that
    # repeats a song must keep every copy.
    cur.execute("""
        SELECT song_uuid FROM user_queue WHERE user_id = ? ORDER BY position
    """, (user_id,))
    songs = cur.fetchall()

    # Add songs to playlist
    for i, song in enumerate(songs):
        cur.execute("""
            INSERT INTO playlist_songs (playlist_id, song_uuid, position)
            VALUES (?, ?, ?)
        """, (playlist_id, song['song_uuid'], i))

    return {'playlist_id': playlist_id, 'name': final_name, 'songs_added': len(songs)}
