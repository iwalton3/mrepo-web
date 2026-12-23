# Module engine

The source of `frontend/modules/modviz.wasm`, which plays tracker modules in the browser. Copied
from mod-viz, where it is maintained, by `tools/sync-modviz.sh`; `VERSION` says from which commit.
Don't edit it here.

- `libxmp/` - libxmp 4.6.2 with the patches listed beside it, already applied. MIT, see
  `libxmp/COPYING`; bundled decoders state their own terms at the top of their files.
- `src/modviz.c` - the C API the scripts call. This, and the scripts in `frontend/modules/`, are under
  this repository's licence (AGPLv3).
- `build.sh` - builds the wasm. Needs clang, lld and wasi-libc
  (Debian: `clang lld wasi-libc libclang-rt-19-dev-wasm32`), about 5 seconds.
- `xmp-stream.patch` - our changes to `xmp-stream.js`; the other scripts are used as they are

    cd third_party/modviz && sh build.sh && cmp site/modviz.wasm ../../frontend/modules/modviz.wasm
