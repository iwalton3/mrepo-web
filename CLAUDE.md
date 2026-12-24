# CLAUDE.md - mrepo Development Guide

## Overview

**mrepo** is a self-hosted PWA music streaming app with Flask backend (SQLite), VDX frontend framework, offline sync, and FFmpeg transcoding.

## Running Locally

```bash
source venv/bin/activate
pip install -r requirements.txt
cp config.example.yaml config.yaml  # Edit with your settings
python run.py --debug                # http://localhost:8080 - first visit shows setup wizard
```

## Key Locations

| To find... | Look in... |
|------------|------------|
| Radio algorithm (SCA, CLAP, rolling seed) | `backend/api/radio.py` |
| AI embedding service, CLAP model | `backend/ai_service/service.py` |
| Background library analysis job | `backend/ai_service/analyzer.py` |
| Search query parser (ai:, ai(), in:) | `backend/music_search.py` |
| Now playing / queue UI | `frontend/pages/now-playing.js` |
| Playlist management UI | `frontend/pages/playlists-page.js` |
| Search page with advanced syntax | `frontend/pages/quick-search-page.js` |
| Player state, audio effects, crossfade | `frontend/stores/player-store.js` |
| API client (apiCall wrapper) | `frontend/api/music-api.js` |
| Right-click song menu (Find Similar) | `frontend/components/song-context-menu.js` |
| Admin dashboard, AI controls | `frontend/pages/admin-page.js` |
| Docker setup | `docker/docker-compose.yml` |

## API Patterns

JSON-RPC style API at `/api/`:
```javascript
POST /api/ → { "method": "songs_list", "kwargs": { "limit": 50 }, "version": 2 }
Response   → { "success": true, "result": { "items": [...], "hasMore": true } }
```

Add methods with `@api_method(name, require='user')` decorator in `backend/api/`. Capabilities: `'user'`, `'admin'`, `None` (public). Access current user via `details['user']`.

**What a visitor can reach**: `backend/test_access.py` lists every public method and route; a new one has to be added there. A stream needs a session or the song's signature (`backend/signing.py`, `?s=`), and `frontend/api/song-links.js` puts it on the URL. A loop link's (`#/loopsong/<uuid>/?s=`) has no end. One from a shared playlist ends after `SHARED_SECONDS`; the page renews it by the playlist's link, which stops with *Stop Sharing*. A new caller of `getStreamUrl()` that may play a shared song calls `playlists.renewSig()` first; in the player `_refused()` catches what has ended all the same. A song's id is no secret, it is made from its path.

**Sessions**: `set_password()` in `backend/auth.py` ends the user's other sessions. `frontend/api/session.js` is the one place in the page that knows whether somebody is signed in; do not work it out elsewhere from an error's text. A visitor's songs have `share` on the row and go into the temporary queue (`_visitorsQueue()` in `player-store.js`); a signed-in user gets a shared playlist's songs as from the library (`getSongsByToken()`). Known, and left: Flask sends the session cookie again with every answer, so a slow answer that arrives after a password change can sign out the browser that made it (0 of 60 tried; the user signs in again). Changes and plays that wait offline go to whoever signs in next in that browser. A visitor's wait for nobody and are not kept: `pendingRecord()` in `offline-db.js`, which every one of them goes through, asks `everSignedIn()`. That goes by what the server said; a stored playlist that is `pending` proves nothing, as a visitor can make one offline. What an older version kept for a visitor stays, and nothing is said: it can not be told from a user's.

## Required Reading (VERY IMPORTANT)

**You MUST read these docs before starting work:**

| Before doing... | Read this first |
|-----------------|-----------------|
| Writing/modifying ANY frontend component | [frontend/lib/FRAMEWORK.md](frontend/lib/FRAMEWORK.md) |

## Frontend Framework (VDX)

Zero-dependency reactive framework. **[frontend/lib/FRAMEWORK.md](frontend/lib/FRAMEWORK.md)** contains component construction, event binding, templates, and reactivity patterns NOT repeated here.

**Key rules:**
- Use `on-*` for events (not onclick), `x-model` for two-way binding
- Use `when()` for conditionals, `each()` for lists, `memoEach()` for large lists
- Use `untracked()` for large arrays to avoid performance issues
- Array `.sort()` and `.reverse()` are safe (made atomic automatically)

## Look and Layout

- `frontend/theme.css` - colour tokens, icons, styling of the vendored `cl-*` controls (never edit `componentlib/` for looks)
- Icons are `<i class="mi mi-play"></i>` (names in `theme.css`), not emoji
- Icon colours: put `.hued` on the container. A transport gets `.player-bar`, coloured by its source (queue, `.radio`, `.temp`)
- Wide states of a toolbar (progress, offline) go in a `.status-line`, which takes its own row
- `frontend/components/music-shell.js` - sidebar / tablet rail / phone tabs, and the docked player
- `position: fixed` bars sit above the player: `bottom: calc(var(--dock-h) + 1rem)`
- `tests/e2e/layout.e2e.js` checks the pages in the menu at phone, tablet and desktop widths. Not: sign-in, Admin,
  loop song, share, 404, a single playlist or folder

**Themes** (`frontend/themes/<id>.css`, listed in `stores/theme-store.js`; the default is `theme.css` alone):
- To add one: a stylesheet scoped to `:root[data-theme="<id>"]`, an entry in `THEMES`, a `.swatch-<id>` in `settings-page.js`
- Set the tokens first; most of the app follows. `.player-bar` is every transport (`.plain` = colours only, no bar)
- `.title`, `.song-info`, `.progress-fill` are used by pages too: scope them to `.mini-player` / `.player-bar`
- `<player-readout>` is the time and level meter, hidden unless the theme shows it. The meter is real, and needs the
  Web Audio chain: `player.openTap()` builds it, so it is off by default on phones and never runs in a theme without a meter
- `frontend/fonts/` are generated by `gen-fonts.py`

## Tracker Modules

mod/xm/it/s3m play through libxmp in the service worker (`frontend/modules/`), as an ordinary seekable
stream; without a service worker the server transcodes them. The engine comes from mod-viz:
change it there, then `tools/sync-modviz.sh`. Its source is in `third_party/modviz/`.

## Database

SQLite with WAL mode. Migrations run automatically on startup (`db.py:_run_migrations`), in several workers at once: first a look that may write nothing, then, only if something is missing, the change under a lock. So a new migration in `_make_tables()` must write nothing when there is nothing to do, and must not catch its errors.

## AI Music Similarity System

**AI features require the optional CLAP service** (configured in config.yaml). Check availability via `admin_ai_status` endpoint.

### Components
- `backend/ai_service/service.py` - CLAP embedding service (loads model, generates embeddings)
- `backend/ai_service/analyzer.py` - Background job that scans library and generates embeddings
- `backend/api/ai.py` - AI API endpoints (similarity search, playlist generation)
- `backend/api/admin.py` - `admin_ai_status`, `admin_ai_start_analysis` for AI management

### Search Query Syntax
Advanced search in `backend/music_search.py` supports:

```
ai:"upbeat electronic"           # Semantic text search using CLAP embeddings
ai(a:Beatles)                    # Find similar songs to Beatles tracks
ai(uuid:abc123)                  # Find similar songs to a specific song UUID
in:playlist-name                 # Filter by playlist membership
c:j-pop AND ai:"happy anime"     # Combine category filter with semantic search
ai:"dreamy" -ai:"electronic"     # Semantic AND/NOT combinations
```

The parser creates AST nodes: `AITextSearch` for `ai:` and `AISubquerySearch` for `ai()`.

### Frontend AI Integration
- Context menu "Find Similar" uses `ai(uuid:...)` syntax (`frontend/components/song-context-menu.js`)
- Search page accepts all syntax (`frontend/pages/quick-search-page.js`): `SYNTAX` there decides that a text is a query for the song list, and has to know the fields of `FIELD_MAP`; `OPERATORS` has the forms of AND, OR, NOT, `-word` and quotes that can not be plain words. The parser reads them by the same rule, and `tests/harness/query-cases.json` tests both: a new form goes there first
- AI status checked via `aiEnabled` state; controls conditionally rendered

## Radio Algorithms

Two algorithms available (user preference: `radio_algorithm`):

### SCA (Stochastic Collector Algorithm) - Default
- Random selection from seeded pool
- **Rolling seed mode**: When pool < 200 songs, uses half-current + half-original regeneration
- See `sca_populate_queue()` and `_regenerate_rolling_seed_pool()` in `backend/api/radio.py`

### CLAP (AI Similarity)
- Uses AI embeddings to find similar songs to current playing
- Falls back to SCA if AI unavailable
- See `sca_populate_queue_ai()` in `backend/api/radio.py`

### Key Settings
- `radio_algorithm`: "sca" or "clap"
- `radio_diversity`: 0.0-1.0 (MMR diversity for AI results)
- `ROLLING_SEED_THRESHOLD = 200` (constant in radio.py)

## TypeScript Validation

```bash
cd frontend && npx tsc 2>&1 | grep -E "has no exported member|Cannot find module|is not a module"
```
Most errors are false positives. Import/export errors are valuable - run after adding exports or refactoring imports.

## Common Gotchas

### Reactive Proxies Can't Be Stored in IndexedDB
IndexedDB structured clone can't handle Proxy objects - use `JSON.parse(JSON.stringify(data))` to strip proxy wrapper first.

### Cache Update in Online Path
Offline-first operations that succeed online must ALSO update local cache (e.g., `offlineDb.saveQueueCache()`). A local store before a request goes through `keepHere()` in `offline-api.js`: online a full disk must not stop the request.

### Queue Positions Are Row Numbers
A queue position is the row's number among the visible rows, from 0. Every change answers with the order, and with the full rows of only the songs it brought in (`_changed()` in `backend/api/queue.py`; the radio's requests do not); `withQueue()` in `offline-api.js` puts the queue together. In the player every change goes through `_change()`. A song deleted from the library leaves a hidden row until the next write (`_close_gaps` in `backend/api/queue.py`).

`sync_change(op_id, op_type, payload)` makes one change by the code of the offline sync, once per number, and to the song it names. Online, Add, Remove, Move and Clear use it (`changeQueue()` in `offline-api.js`), and history entries sent by the sync; adding by filter, folder or playlist, Sort and the radio have calls of their own and no number. A new call that writes the queue has to be wrapped in `changing()`, or a read that it overlaps shows the queue from before it.

### findIndex vs findLastIndex for Duplicates
When adding items that may already exist, use `findLastIndex` to find the newly added one.

### API Method Names
API calls use method names directly: `apiCall('sync_push', {...})` not `apiCall('music.sync_push', {...})`.

### ReplayGain Timing with Crossfade
Configure Web Audio API ReplayGain nodes BEFORE calling `play()` on secondary audio.

## Offline Sync Architecture

**Transactional batch sync**: Client pushes operations via `sync_push`, then calls `sync_commit` to execute atomically. Server commits all or rolls back all.

**Temp ID resolution**: Operations on offline-created playlists use temp IDs (`pending-xxx`) that get resolved during commit via `temp_id_map`.

**`_conn` parameter pattern**: API methods accept optional `_conn` for transactional use - if provided, caller manages commit; if None, method auto-commits.

**Numbers**: every pending write has an `opId`; the server makes it once, also when it comes again in another batch.

**When**: waiting changes are sent when the app opens, when the connection comes back, after a temporary server error, when "work offline" is switched off, and from Settings.

**Known, and left**: an offline Clear, Play All or sort acts on whatever is there when it arrives, so a song added before the sync is through, or another device's newer queue, is lost. Songs added to a playlist while its offline creation is being sent do not get into it.

## Audio Player Patterns

- **A new song goes through `play()`, and only `_start()` starts the current element** (for `play()`, `resume()` and a rebuild). `_settle()` alone sets `isPlaying` and which element is silent, and `_applyVolumes()` both volumes. Do not set them elsewhere, and do not add a check for one case where `_settle()` can force the state.
- A press that chooses a song calls `_press()`, which also ends a Pause; `play()` never does. If it has to wait for the server, it starts the song only if `_pressed` is still its number.
- `queueIndex` is set in many places. While a song plays, `_settle()` corrects it to that song's row. Nothing corrects it for a paused one.
- **The current song loops near its end**, so that Android does not freeze the page when the next one is late. Once it comes round it is silent, and at 0.05 only on a phone or tablet in the background, where silence would stop the page (`silenceStopsUs()`); the same goes for a song that was skipped. Never reload or pause the old element before the new one is heard.
- **`_out` is the one record of the song on its way out** (null: there is none), and only `_dropOut()` ends it. Volumes, loop and mute follow from it in `_level()` and `_applyVolumes()`; do not work out from the elements whether an old song is still there.
- `_advancing`: whether the newest `play()`, Next or Previous is under way. An older one that never gets an answer has no say.
- A history entry (`el._entry`) belongs to the song on an element: it begins when the song is heard and is completed once.
- **The playing song has no row** (removed, or another queue came): the row that comes next is marked, and `_rowAfter()` gives it. A song that is there twice keeps its row after a change made here, as the server's answer has it; after another device's change the nearest copy is marked, which may be the other one. Only the mark moves, never the song that sounds.
- Known, and left: presses a few ms apart can show one song and play another, or leave it silent, and the next press puts it right; a system pause in the instant of a rebuild is lost; a next song that never arrives and never fails leaves the old one going round, silent or at 0.05, and Next gets out, Pause and Play do not; after five broken songs in a row the player stops.
- **Per-track vs global controls**: ReplayGain uses Web Audio API gain nodes; user volume uses HTML5 `audio.volume`
- **Web Audio only when crossfade or an effect needs it**: then `source → replayGainNode → fadeGain → mixer → EQ → destination`, for both elements. Without it `_applyVolumes()` turns the element itself down
- **Mobile latencyHint**: Use `'playback'` on mobile to prevent crackling
- **Lazy AnalyserNode**: Create only when visualizer is open (FFT runs even when not read)

## Database Gotchas

- **An album that is there more than once** goes into the queue once: when another folder has half of the fullest folder's titles or more, only the fullest is added, otherwise everything but the folders that mostly repeat it (`one_copy()` in `backend/music_search.py`, `frontend/offline/album-copies.js`; cases in `tests/harness/album-copies.json`). The discs of a set count as one folder: `Album/CD1` and `Album/CD2`, with songs that are directly in `Album`; `Album (Disc 1)` and `Album (Disc 2)`. Only for adding by filter: a folder is added as it is. Known, and left, as no album of 2 million songs has it: two copies of one disc next to each other (`CD1 - Retail`, `CD1 - Backup`) are both added; `Album` and `Album (Disc 2)` are two folders; so are a disc inside a disc (`CD1/CD2`) and its album, and `CD1` and its album at the very top of a tree or on a relative path; the page takes `ı`, `ẞ` and digits other than 0-9 otherwise than the server.
- **The instant search** is `backend/instant_search.py`; what it should answer is in `tests/harness/search-cases.json` (run `backend/test_instant_search.py`). Known, and left: startup does not make the index on `songs(file)` while another writer holds the database for over 30 s, and folder counts are slow until the next start; a title that only begins with the typed letters can be missing behind 400 better ranked songs (5 of 1,500 beginnings tried on 2 million songs, none in the first ten rows).
- **A text that can not be read as a query** (`(coins`, `Re:Zero`) finds its words, and nothing if it has none: `filter_sql()` and `words_sql()` in `backend/music_search.py`. It never becomes the whole library, in Radio neither; do not write that fallback out at a call. Known, and left, as rare among 1.4 million titles: what the parser has no place for ends the query without a word (`Earth ++ Fire` and `Earth) Fire` are `Earth`); a lone hyphen after AND or OR, or before `)`, is not skipped as elsewhere. Known, and left, how often is not counted: a quoted `ai:` prompt with a plain word after it can be split at an AND inside; a line break in an `ai:` prompt without quotes ends the AI search, and thousands of blanks in it take seconds; some control characters are blanks to the server only. **A fault, not intended, to be fixed on its own**: Radio does not ask the AI service, so Radio from an `ai:` search plays from the whole library.
- **A library to try queries on**: `python tests/harness/synthetic_library.py /dev/shm/library.db --songs 2000000`, made up and the same every time.
- **album_artist vs artist**: `artist` = track-level; `album_artist` = album-level. Group by `album_artist` to avoid fragmenting albums with featuring tracks.
- **NULLIF for empty strings**: Use `COALESCE(NULLIF(album_artist, ''), 'Unknown')` to treat empty string as NULL.

## Frontend Architecture

### Pages (`frontend/pages/`)
- `quick-search-page.js` - Search with advanced syntax (ai:, in:, field operators)
- `playlists-page.js` - Playlist management (create, rename, clone, extend with AI)
- `now-playing.js` - Current queue, drag-to-reorder, visualizer toggle
- `radio-page.js` - Radio mode controls, algorithm selection
- `admin-page.js` - Admin controls, AI status, library analysis
- `settings-page.js` - User preferences (playback, radio algorithm, UI)
- `browse-page.js` - Album/artist browsing
- `history-page.js` - Playback history

### State Management (`frontend/stores/`)
- `player-store.js` - Playback state, queue, audio pipeline (EQ, crossfade, ReplayGain)
- `eq-presets-store.js` - EQ preset management

### Offline Support (`frontend/offline/`)
- `offline-api.js` - Offline-aware API wrapper, AI status detection
- `offline-db.js` - IndexedDB for offline song/playlist cache
- `sync-manager.js` - Sync operations when back online

## Documentation

| Doc | Purpose |
|-----|---------|
| [frontend/lib/FRAMEWORK.md](frontend/lib/FRAMEWORK.md) | VDX framework patterns |
| [docs/bare-metal-install.md](docs/bare-metal-install.md) | Non-Docker installation |
| README.md | Docker setup, features overview |
