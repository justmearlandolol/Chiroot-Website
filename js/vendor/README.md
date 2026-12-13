# Profile image tools

The static site has no bundler. The files below are unmodified files from the indicated npm releases, served from this origin **only inside a disposable image worker**. No remote code, worker framework, or extra runtime installation is needed.

- `gifsicle/`: the standalone Gifsicle CLI by Eddie Kohler, via `gifsicle-wasm@1.96.4`, `dist/gifsicle.{js,wasm}` (GPL-2.0-only, see `COPYING`). Corresponding source is distributed alongside the program: `source/builder.tar.gz` ([build scripts, wrapper & CI](https://github.com/ysamlan/gifsicle-bin/tree/6cc8db45526f0f805fae96c85fe9ce2fda442bba)) and `source/gifsicle.tar.gz` ([Gifsicle](https://github.com/kohler/gifsicle/tree/a08e0f6686d467bb8b9e4715b1f1835f12984fb0)). Extract the second archive into `vendor/gifsicle/` in the first, stripping its top directory. See `wasm/build.sh` in that tree for the Emscripten build. The worker invokes the CLI on virtual files, not a shared library.
- `oxipng/`: `@jsquash/oxipng@2.3.0`, single-threaded `codec/pkg/squoosh_oxipng{.js,_bg.wasm}` ([jSquash source](https://github.com/jamsinclair/jSquash/tree/68a7201e5b4d9703bf65670fb0284d16536dd145/packages/oxipng)). Apache-2.0 / MIT; see `LICENSE` and `LICENSE.codec.md`. Single-threaded WASM runs off the UI thread without cross-origin isolation.

Serve `.wasm` as `application/wasm`. The source archives and licenses are not requested by the app.
