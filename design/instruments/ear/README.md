# The real engine in the page

The vendored TinyASR (`native/host/vendor/tinyasr`, unchanged) as WebAssembly, and `../kit/ear.js` around it. A visitor speaks, the words are written in the page, no sound leaves it.

```bash
rustup target add wasm32-unknown-unknown
./build.sh     # website/ear/ear.wasm, in git. run it again after any change to the engine
./fetch.sh     # the two model files into website/ear/, checked against packages/core_models. not in git
PLAYWRIGHT=<playwright-core> node check.mjs                    # also BROWSER=firefox and BROWSER=webkit
node speed.mjs <ear.wasm> <model.tzf> <silero_vad.onnx> <clip.wav> 16 1 2 4 8 low   # machines up to 8 times slower
```

`../ear.html` is a plain page to try it by hand: serve the repository over http.

## How it works

- The microphone runs at its own rate (Firefox refuses any other). An audio worklet hands 40 ms pieces straight to a worker, which brings them to 16 kHz and feeds the engine. The page's own thread only gets words.
- One thread, 128-bit vectors, no `SharedArrayBuffer`, so no special headers are needed. The worker and the worklet are made from Blobs. A content security policy would have to allow `blob:` for `worker-src` and `script-src`, and `'wasm-unsafe-eval'`.
- `low_cpu` is on: half the work while you speak, the full search when a sentence ends. On a slow machine the engine drops its fast pass by itself and stays in step.
- The digest of every model file is checked on every load, from the network or the cache. The server must send `.gz` files as they are, without `Content-Encoding: gzip`, or the check refuses them.
- No sound is processed by the browser except gain, like in the app.

## The deploy

`website/ear/*.gz` is not in git, so the workflow has to run `design/instruments/ear/fetch.sh` before it uploads `website/`. A visit that uses the engine costs 33.7 MiB of traffic once. GitHub Pages has a soft limit of 100 GB a month: about 2,800 first uses. Load it only when somebody asks for it, and say how big it is.

`website/ear/LICENSE.txt` is the engine's license (Apache 2.0, also for the model). Silero VAD is MIT.
