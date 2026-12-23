#!/usr/bin/env bash
# Copies the module engine from a mod-viz checkout. mod-viz is the original: change it there and
# run this, never edit the copies.
#
#   tools/sync-modviz.sh [path to mod-viz]        (default: $MODVIZ, then ~/Desktop/mod-viz)
#
#   third_party/modviz/   the complete source of modviz.wasm (libxmp + its C wrapper), and its build script
#   frontend/modules/     what the app loads: the wasm and the scripts around it
#
# Fails, leaving the tree as it was, if mod-viz has uncommitted changes to these files, if our
# changes to xmp-stream.js no longer apply, or if the wasm is not what the sources build
# (skipped with a warning where there is no clang for wasm32-wasi).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FROM="${1:-${MODVIZ:-$HOME/Desktop/mod-viz}}"
SOURCES=(web/build.sh web/src web/libxmp)
SCRIPTS=(web/site/xmp.js web/site/stamp.js web/site/xmp-stream.js web/site/modviz.wasm)

[ -f "$FROM/web/src/modviz.c" ] || { echo "error: no mod-viz checkout at $FROM" >&2; exit 1; }
FROM="$(cd "$FROM" && pwd)"  # we change directory below
if [ -n "$(git -C "$FROM" status --porcelain -- "${SOURCES[@]}" "${SCRIPTS[@]}")" ]; then
    echo "error: mod-viz has uncommitted changes to the engine; commit them there first" >&2
    git -C "$FROM" status --short -- "${SOURCES[@]}" "${SCRIPTS[@]}" >&2
    exit 1
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/sync-modviz.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
git -C "$FROM" archive HEAD "${SOURCES[@]}" "${SCRIPTS[@]}" | tar -x -C "$WORK"
cd "$WORK/web"

echo "==> applying our changes to xmp-stream.js"
patch --quiet --no-backup-if-mismatch site/xmp-stream.js "$REPO/third_party/modviz/xmp-stream.patch"

echo "==> checking that the sources build the wasm"
cp site/modviz.wasm shipped.wasm
# Whether this machine can build at all. If it can, a build that fails is the sources' fault
cat > probe.c <<'C'
#include <stdlib.h>
#include <string.h>
__attribute__((export_name("probe")))
char *probe(int n) { char *p = malloc(n); return p ? memset(p, 1, n) : p; }
C
if clang --target=wasm32-wasi -O2 -mexec-model=reactor -Wl,--strip-all -o probe.wasm probe.c > build.log 2>&1; then
    sh build.sh > build.log 2>&1 || {
        echo "error: the sources do not build:" >&2; tail -20 build.log >&2; exit 1; }
    cmp -s site/modviz.wasm shipped.wasm || {
        echo "error: the sources build a different modviz.wasm (another clang or wasi-libc?)" >&2; exit 1; }
    echo "    identical"
    VERIFIED="and rebuilt bit for bit from these sources"
else
    echo "    WARNING: could not build it here; not checked:" >&2
    tail -2 build.log >&2
    VERIFIED="(not rebuilt when synced)"
fi

DEST="$REPO/third_party/modviz"
rm -rf "$DEST/src" "$DEST/libxmp"
cp -r build.sh src libxmp "$DEST/"
cp site/xmp.js site/stamp.js site/xmp-stream.js "$REPO/frontend/modules/"
cp shipped.wasm "$REPO/frontend/modules/modviz.wasm"
cp libxmp/COPYING "$REPO/frontend/modules/COPYING-libxmp"
printf 'mod-viz %s\nmodviz.wasm sha256 %s\n%s\n' \
    "$(git -C "$FROM" log -1 --format='%h (%ad)' --date=short -- "${SOURCES[@]}" "${SCRIPTS[@]}")" \
    "$(sha256sum < shipped.wasm | cut -d' ' -f1)" "$VERIFIED" > "$DEST/VERSION"
cat "$DEST/VERSION"
echo "==> regenerating the cache manifest"
(cd "$REPO/frontend" && node spider-deps.js > /dev/null)
git -C "$REPO" status --short -- third_party frontend/modules frontend/cache-manifest.json
