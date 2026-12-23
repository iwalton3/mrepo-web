#!/bin/sh
# Builds site/modviz.wasm from libxmp (vendored 4.6.2 + Debian's patches + modviz-count.patch,
# all already applied) and src/.
# Needs clang, lld and wasi-libc (Debian: lld-19 wasi-libc libclang-rt-19-dev-wasm32).
set -eu
cd "$(dirname "$0")"
OBJ=build
mkdir -p "$OBJ" site

# libxmp's own core source list. Depackers and ProWizard are left out: both go through
# temp files (no filesystem here), and the collection is only mod/xm/it/s3m.
SRCS=$(awk '/^set\(LIBXMP_SRC_LIST /{on=1; next} on && /^\)/{on=0} on{print "libxmp/" $1}' \
    libxmp/libxmp-sources.cmake)

CFLAGS="--target=wasm32-wasi -O2 -DLIBXMP_STATIC -DLIBXMP_NO_DEPACKERS -DLIBXMP_NO_PROWIZARD -D_REENTRANT
        -Ilibxmp/include -Ilibxmp/src -w"
objs=""
for c in $SRCS src/modviz.c; do
    o="$OBJ/$(echo "$c" | tr / _).o"
    if [ ! -e "$o" ] || [ "$c" -nt "$o" ]; then
        clang $CFLAGS -c "$c" -o "$o"
    fi
    objs="$objs $o"
done
# A reactor (library, no main); its exports are the export_name attributes in modviz.c.
clang --target=wasm32-wasi -O2 -mexec-model=reactor -Wl,--strip-all \
    -o site/modviz.wasm $objs
ls -l site/modviz.wasm
