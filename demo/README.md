# The demo

The app as static files, for GitHub Pages. There is no server: the service worker answers for it.

| File | What it does |
|---|---|
| `worker.js` | goes in front of the app's `sw.js`. Answers `POST api/` with `backend.js`, and `GET stream/<uuid>.wav` with a song that it computes while it is played. The song that is heard goes before the next one, or a slow phone has two to compute at once (`mayRun()`) |
| `backend.js` | the API in JavaScript, for one visitor called `guest`. What the visitor changes is kept in their browser (IndexedDB) |
| `note.html` | the note a first visitor sees |
| `../tools/build-demo.mjs` | builds the site. The app's own files are not changed; four are adapted on the way |

The music comes from the procedural-gm project, which computes instruments and voices from formulas. Its `node tools/library.mjs` makes the
folder that the build needs:

    node tools/build-demo.mjs --library ../procedural-gm/dist/library --out demo-dist --base /mrepo-web/
    node tests/demo/site.js ../procedural-gm/dist/library      # builds it, serves it like GitHub Pages and uses it like a visitor
    node tests/demo-backend.test.js                            # the stand-in backend against recorded answers of the real one
    node tests/demo/returning-visitor.js <old> <new>           # two builds made with --base /: when does somebody who was here before get the new one?

`--base` is the path it is served under. To try it by hand, serve `demo-dist` so that it appears at that path; opening the files directly does not
work, because service workers need http.

**When the server's API changes**, change `backend.js` too and record the real answers again:
`MREPO_PYTHON=venv/bin/python node tests/harness/record-demo-api.js`. `--check --seed 5 --steps 3000` compares a random run without recording.

A link to a song (Song Info, Permalink) works for everybody. Its page computes the whole song before it plays, which takes a while for a long one. A link to a shared playlist opens only in the browser that made it, since playlists live there.

Not in the demo: the Admin page, AI search and AI radio, changing the password, and anything shared between devices. A slow phone may not compute
the fullest orchestral pieces as fast as they play.
