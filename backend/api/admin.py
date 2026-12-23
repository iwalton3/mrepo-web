"""
Admin API module for mrepo.

Provides admin functions: music scanning, user management.
"""

from datetime import datetime

from ..app import api_method
from ..db import get_db, row_to_dict, rows_to_list
from ..music_search import prefix_range


@api_method('rebuild_search_index', require='admin')
def rebuild_search_index(details=None):
    """Rebuild the full-text search index."""
    success = _rebuild_fts_index()
    return {'success': success}


# Music Scanner/Import Methods

def _rebuild_fts_index():
    """Rebuild the full-text search index."""
    from ..db import get_db

    conn = get_db()
    cur = conn.cursor()

    try:
        # For external content FTS tables, this rebuilds the entire index
        cur.execute("INSERT INTO songs_fts(songs_fts) VALUES('rebuild')")
        conn.commit()
        return True
    except Exception:
        # FTS table may not exist or be configured differently
        return False


def _run_scan_in_background(paths, task_id):
    """Run the scan in a background thread."""
    from ..scanner import scan_paths
    from ..db import get_db

    try:
        result = scan_paths(paths, task_id)

        conn = get_db()
        cur = conn.cursor()
        cur.execute("""
            UPDATE scan_tasks
            SET status = 'completed', completed_at = ?,
                total_files = ?, processed_files = ?,
                new_songs = ?, updated_songs = ?
            WHERE id = ?
        """, (datetime.utcnow(), result['total'], result['processed'],
              result['new'], result['updated'], task_id))
        conn.commit()

        # Rebuild indexes after successful scan
        _rebuild_fts_index()

    except Exception as e:
        conn = get_db()
        cur = conn.cursor()
        cur.execute("""
            UPDATE scan_tasks
            SET status = 'failed', errors = ?, completed_at = ?
            WHERE id = ?
        """, (str(e), datetime.utcnow(), task_id))
        conn.commit()


@api_method('admin_start_scan', require='admin')
def admin_start_scan(paths=None, force=False, details=None):
    """Start a music library scan task."""
    import json
    import threading
    from flask import current_app

    conn = get_db()
    cur = conn.cursor()

    # Use configured paths if none provided
    if not paths:
        paths = current_app.config.get('MEDIA_PATHS', [])

    if not paths:
        raise ValueError('No media paths configured')

    # Check for existing running scan
    cur.execute("SELECT id FROM scan_tasks WHERE status = 'running'")
    running = cur.fetchone()
    if running:
        if force:
            # Mark stale scan as cancelled (e.g., after server restart)
            cur.execute("""
                UPDATE scan_tasks SET status = 'cancelled', completed_at = ?
                WHERE status = 'running'
            """, (datetime.utcnow(),))
        else:
            raise ValueError('A scan is already running. Use force=true to cancel it and start a new one.')

    # Create scan task
    cur.execute("""
        INSERT INTO scan_tasks (status, paths, started_at)
        VALUES ('running', ?, ?)
    """, (json.dumps(paths), datetime.utcnow()))

    task_id = cur.lastrowid

    # Start background scan in a separate thread
    thread = threading.Thread(
        target=_run_scan_in_background,
        args=(paths, task_id),
        daemon=True
    )
    thread.start()

    return {'taskId': task_id, 'status': 'running'}


@api_method('admin_scan_status', require='admin')
def admin_scan_status(task_id=None, details=None):
    """Get status of a scan task or the most recent one."""
    conn = get_db()
    cur = conn.cursor()

    if task_id:
        cur.execute("""
            SELECT * FROM scan_tasks WHERE id = ?
        """, (task_id,))
    else:
        cur.execute("""
            SELECT * FROM scan_tasks ORDER BY created_at DESC LIMIT 1
        """)

    row = cur.fetchone()

    if not row:
        return {'status': 'none'}

    return row_to_dict(row)


@api_method('admin_cancel_scan', require='admin')
def admin_cancel_scan(task_id=None, details=None):
    """Cancel a running scan task."""
    conn = get_db()
    cur = conn.cursor()

    if task_id:
        cur.execute("""
            UPDATE scan_tasks SET status = 'cancelled', completed_at = ?
            WHERE id = ? AND status = 'running'
        """, (datetime.utcnow(), task_id))
    else:
        cur.execute("""
            UPDATE scan_tasks SET status = 'cancelled', completed_at = ?
            WHERE status = 'running'
        """, (datetime.utcnow(),))

    return {'success': True, 'cancelled': cur.rowcount}


@api_method('admin_relocate_paths', require='admin')
def admin_relocate_paths(old_prefix, new_prefix, dry_run=True, details=None):
    """Update file paths when music is moved to a new location.

    Args:
        old_prefix: The old path prefix to replace (e.g., '/old/music/')
        new_prefix: The new path prefix (e.g., '/new/music/')
        dry_run: If True, only return count of affected files without updating

    Returns:
        Count of affected/updated songs
    """
    conn = get_db()
    cur = conn.cursor()

    if not old_prefix or not new_prefix:
        raise ValueError('Both old_prefix and new_prefix are required')

    # Count affected songs
    under_old, params = prefix_range('file', old_prefix)
    cur.execute(f"SELECT COUNT(*) FROM songs WHERE {under_old}", params)
    count = cur.fetchone()[0]

    if dry_run:
        return {'affected': count, 'dry_run': True}

    # Update paths
    cur.execute(f"""
        UPDATE songs
        SET file = ? || SUBSTR(file, ?)
        WHERE {under_old}
    """, [new_prefix, len(old_prefix) + 1] + params)

    return {'updated': cur.rowcount, 'dry_run': False}


@api_method('admin_find_missing', require='admin')
def admin_find_missing(limit=100, details=None):
    """Find songs whose files no longer exist on disk.

    Args:
        limit: Maximum number of missing songs to return

    Returns:
        List of missing songs with their metadata
    """
    from pathlib import Path

    conn = get_db()
    cur = conn.cursor()

    cur.execute("SELECT uuid, file, title, artist, album FROM songs")
    songs = cur.fetchall()

    missing = []
    for song in songs:
        file_path = Path(song['file'])
        if not file_path.exists():
            missing.append({
                'uuid': song['uuid'],
                'file': song['file'],
                'title': song['title'],
                'artist': song['artist'],
                'album': song['album']
            })
            if len(missing) >= limit:
                break

    return {
        'missing': missing,
        'count': len(missing),
        'total_scanned': len(songs),
        'truncated': len(missing) >= limit
    }


@api_method('admin_remove_missing', require='admin')
def admin_remove_missing(details=None):
    """Remove songs from database whose files no longer exist on disk.

    Returns:
        Count of removed songs
    """
    from pathlib import Path

    conn = get_db()
    cur = conn.cursor()

    cur.execute("SELECT uuid, file FROM songs")
    songs = cur.fetchall()

    removed = 0
    for song in songs:
        file_path = Path(song['file'])
        if not file_path.exists():
            cur.execute("DELETE FROM songs WHERE uuid = ?", (song['uuid'],))
            removed += 1

    return {'removed': removed, 'total_scanned': len(songs)}


@api_method('admin_get_stats', require='admin')
def admin_get_stats(details=None):
    """Get library statistics."""
    conn = get_db()
    cur = conn.cursor()

    stats = {}

    # Song counts
    cur.execute("SELECT COUNT(*) FROM songs")
    stats['totalSongs'] = cur.fetchone()[0]

    cur.execute("SELECT COUNT(DISTINCT artist) FROM songs WHERE artist IS NOT NULL")
    stats['totalArtists'] = cur.fetchone()[0]

    cur.execute("SELECT COUNT(DISTINCT album) FROM songs WHERE album IS NOT NULL")
    stats['totalAlbums'] = cur.fetchone()[0]

    cur.execute("SELECT COUNT(DISTINCT genre) FROM songs WHERE genre IS NOT NULL")
    stats['totalGenres'] = cur.fetchone()[0]

    cur.execute("SELECT COUNT(DISTINCT category) FROM songs WHERE category IS NOT NULL")
    stats['totalCategories'] = cur.fetchone()[0]

    # Total duration
    cur.execute("SELECT SUM(duration_seconds) FROM songs")
    total_seconds = cur.fetchone()[0] or 0
    stats['totalDuration'] = total_seconds
    stats['totalDurationFormatted'] = f"{int(total_seconds // 3600)}h {int((total_seconds % 3600) // 60)}m"

    # User counts
    cur.execute("SELECT COUNT(*) FROM users")
    stats['totalUsers'] = cur.fetchone()[0]

    cur.execute("SELECT COUNT(*) FROM playlists")
    stats['totalPlaylists'] = cur.fetchone()[0]

    cur.execute("SELECT COUNT(*) FROM play_history")
    stats['totalPlays'] = cur.fetchone()[0]

    # Recent activity
    cur.execute("""
        SELECT COUNT(*) FROM play_history
        WHERE played_at > datetime('now', '-7 days')
    """)
    stats['playsLastWeek'] = cur.fetchone()[0]

    return stats


@api_method('admin_get_config', require='admin')
def admin_get_config(details=None):
    """Get current configuration (sanitized)."""
    from flask import current_app
    from ..streaming import ffmpeg_available
    from ..config import get_config

    return {
        'mediaPaths': current_app.config.get('MEDIA_PATHS', []),
        'databasePath': current_app.config.get('DATABASE_PATH'),
        'ffmpegAvailable': ffmpeg_available(),
        'transcodeBitrate': current_app.config.get('TRANSCODE_BITRATE'),
        'allowRegistration': current_app.config.get('ALLOW_REGISTRATION', False),
        'aiEnabled': get_config('ai', 'enabled'),
        'aiServiceUrl': get_config('ai', 'service_url'),
    }


# AI Analysis Admin Methods

@api_method('admin_ai_status', require='admin')
def admin_ai_status(details=None):
    """Get AI service status and analysis statistics."""
    import requests
    from ..config import get_config

    conn = get_db()
    cur = conn.cursor()

    service_url = get_config('ai', 'service_url')
    explicitly_enabled = get_config('ai', 'enabled')

    result = {
        'enabled': explicitly_enabled,
        'serviceUrl': service_url,
        'serviceOnline': False,
        'indexedSongs': 0,
        'totalSongs': 0,
        'pendingAnalysis': 0,
        'currentJob': None,
    }

    # Get song counts
    cur.execute("SELECT COUNT(*) FROM songs")
    result['totalSongs'] = cur.fetchone()[0]

    cur.execute("SELECT COUNT(*) FROM ai_embeddings")
    result['indexedSongs'] = cur.fetchone()[0]

    result['pendingAnalysis'] = result['totalSongs'] - result['indexedSongs']

    # Get current/most recent job
    cur.execute("""
        SELECT * FROM ai_analysis_jobs
        ORDER BY created_at DESC LIMIT 1
    """)
    job = cur.fetchone()
    if job:
        result['currentJob'] = row_to_dict(job)

    # Check AI service health - auto-enable if service is reachable
    if service_url:
        try:
            response = requests.get(f"{service_url}/health", timeout=2.0)
            if response.status_code == 200:
                health_data = response.json()
                result['serviceOnline'] = True
                result['serviceInfo'] = health_data
                # Auto-enable if service is reachable (even if AI_ENABLED not set)
                result['enabled'] = True
        except requests.RequestException:
            pass

    return result


def _run_ai_analysis_in_background(job_id):
    """Run AI analysis in a background thread."""
    import requests
    from ..config import get_config

    conn = get_db()
    cur = conn.cursor()

    service_url = get_config('ai', 'service_url')
    batch_size = get_config('ai', 'batch_size') or 4
    timeout = get_config('ai', 'service_timeout') or 30.0

    try:
        # Get songs without embeddings
        cur.execute("""
            SELECT s.uuid, s.file FROM songs s
            LEFT JOIN ai_embeddings e ON s.uuid = e.song_uuid
            WHERE e.song_uuid IS NULL
        """)
        songs = cur.fetchall()

        total = len(songs)
        processed = 0

        # Update job with total count
        cur.execute("""
            UPDATE ai_analysis_jobs SET total_songs = ? WHERE id = ?
        """, (total, job_id))
        conn.commit()

        # Process in batches
        for i in range(0, len(songs), batch_size):
            # Check if job was cancelled
            cur.execute("SELECT status FROM ai_analysis_jobs WHERE id = ?", (job_id,))
            status = cur.fetchone()
            if status and status['status'] == 'cancelled':
                return

            batch = songs[i:i + batch_size]
            batch_data = [{'uuid': s['uuid'], 'path': s['file']} for s in batch]

            try:
                response = requests.post(
                    f"{service_url}/analyze/batch",
                    json={'songs': batch_data},
                    timeout=timeout * len(batch)
                )

                if response.status_code == 200:
                    result = response.json()
                    # Mark successful songs
                    for uuid in result.get('analyzed', []):
                        cur.execute("""
                            INSERT OR REPLACE INTO ai_embeddings
                            (song_uuid, embedding_version, analyzed_at)
                            VALUES (?, 'v1', datetime('now'))
                        """, (uuid,))

                    processed += len(result.get('analyzed', []))

            except requests.RequestException as e:
                # Log error but continue
                # NB: this table's column is error_message; the similarly
                # shaped scan_tasks table is the one with `errors`.
                cur.execute("""
                    UPDATE ai_analysis_jobs
                    SET error_message = COALESCE(error_message, '') || ?
                    WHERE id = ?
                """, (f"\n{str(e)}", job_id))

            # Update progress
            cur.execute("""
                UPDATE ai_analysis_jobs SET processed_songs = ? WHERE id = ?
            """, (processed, job_id))
            conn.commit()

        # Mark job complete
        cur.execute("""
            UPDATE ai_analysis_jobs
            SET status = 'completed', completed_at = datetime('now'),
                processed_songs = ?
            WHERE id = ?
        """, (processed, job_id))
        conn.commit()

    except Exception as e:
        cur.execute("""
            UPDATE ai_analysis_jobs
            SET status = 'failed', completed_at = datetime('now'), error_message = ?
            WHERE id = ?
        """, (str(e), job_id))
        conn.commit()


@api_method('admin_ai_start_analysis', require='admin')
def admin_ai_start_analysis(force=False, details=None):
    """Start AI analysis of songs without embeddings."""
    import threading
    from ..config import get_config

    # Auto-enable if service URL is configured (don't require AI_ENABLED=true)
    if not get_config('ai', 'service_url'):
        raise ValueError('AI service URL is not configured')

    conn = get_db()
    cur = conn.cursor()

    # Check for running job
    cur.execute("SELECT id FROM ai_analysis_jobs WHERE status = 'running'")
    running = cur.fetchone()
    if running:
        if force:
            cur.execute("""
                UPDATE ai_analysis_jobs SET status = 'cancelled', completed_at = datetime('now')
                WHERE status = 'running'
            """)
        else:
            raise ValueError('An AI analysis job is already running. Use force=true to cancel it.')

    # Create new job
    cur.execute("""
        INSERT INTO ai_analysis_jobs (status, created_at)
        VALUES ('running', datetime('now'))
    """)
    job_id = cur.lastrowid
    conn.commit()

    # Start background analysis
    thread = threading.Thread(
        target=_run_ai_analysis_in_background,
        args=(job_id,),
        daemon=True
    )
    thread.start()

    return {'jobId': job_id, 'status': 'running'}


@api_method('admin_ai_cancel_analysis', require='admin')
def admin_ai_cancel_analysis(job_id=None, details=None):
    """Cancel a running AI analysis job."""
    conn = get_db()
    cur = conn.cursor()

    if job_id:
        cur.execute("""
            UPDATE ai_analysis_jobs SET status = 'cancelled', completed_at = datetime('now')
            WHERE id = ? AND status = 'running'
        """, (job_id,))
    else:
        cur.execute("""
            UPDATE ai_analysis_jobs SET status = 'cancelled', completed_at = datetime('now')
            WHERE status = 'running'
        """)
    conn.commit()

    return {'success': True, 'cancelled': cur.rowcount}


@api_method('admin_ai_clear_embeddings', require='admin')
def admin_ai_clear_embeddings(details=None):
    """Clear all AI embeddings to force re-analysis."""
    import requests
    from ..config import get_config

    # Clear from main database
    conn = get_db()
    cur = conn.cursor()
    cur.execute("DELETE FROM ai_embeddings")
    db_count = cur.rowcount
    conn.commit()

    # Clear from AI service (FAISS index + metadata)
    ai_cleared = False
    ai_service_url = get_config('ai', 'service_url')
    if ai_service_url:
        try:
            result = requests.post(
                f"{ai_service_url}/clear",
                timeout=30.0
            )
            if result.status_code == 200:
                ai_cleared = result.json().get('cleared', False)
        except Exception as e:
            # Log but don't fail - main DB was cleared
            print(f"Warning: Failed to clear AI service embeddings: {e}")

    return {'cleared': db_count, 'ai_cleared': ai_cleared}
