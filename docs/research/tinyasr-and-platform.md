# TinyASR Engine, WhisperAI-Class Feature Parity & Cross-Platform Shim Specification

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

> **Document Status:** Authoritative Wave 0 Engineering Spec
> **Verified Upstream Source:** `github.com/dkaraush/tinyasr` (`main` @ commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`, 2026-12-29, Apache-2.0)
> **Model Registry:** `https://huggingface.co/TelegramMessenger/TinyASR` (Apache-2.0; Silero VAD MIT)
> **Target Platforms:** macOS (Apple Silicon + Intel), Linux (x86_64/ARM64, X11 + Wayland), Windows (x64 + ARM64)
> **Architecture Role:** Engine & OS-boundary contract for a Blood-first desktop dictation & transcription app linking `libtinyasr.a` + `libplatform_shim.a`.

---

## 1. TinyASR Engine & Exact C ABI Specification

### 1.1 Crate & Architecture Overview

Verified from [`Cargo.toml`](https://raw.githubusercontent.com/dkaraush/tinyasr/main/Cargo.toml) and [`src/lib.rs`](https://raw.githubusercontent.com/dkaraush/tinyasr/main/src/lib.rs):

- **Package:** `tinyasr = "0.1.0"`, `edition = "2024"` (**requires Rust >= 1.85**), `license = "Apache-2.0"`.
- **Crate types:** `["rlib", "staticlib"]`.
- **Dependencies:** **Zero external Rust crates** (`[dependencies]` is empty). Silero VAD ONNX parsing (`src/onnx.rs`, `src/vad.rs`), Zipformer2/Zapformer INT4 inference (`src/model.rs`, `src/zapformer.rs`), Whisper-tiny INT4 spoken LID (`src/lid/`), Aho-Corasick context biasing (`src/context.rs`), and paragraphing (`src/tinypar.rs`) are all self-contained pure Rust.
- **Cargo features:** `default = ["std"]`, `std = []`, `c-api = []`.
- **Release profile:** `opt-level = 3`, `lto = "thin"`, `codegen-units = 1`, `panic = "abort"`.
- **API & Model Format Version:** `tinyasr_version() == 10` (supports `TZF1`–`TZF7`, Zapformer `arch=1`, Silero VAD v5/v6, `tinypar` `TPAR4` int4-g64, `tinylid` 4-bit Whisper-tiny encoder).
- **Runtime SIMD Dispatch (`src/kernels.rs`):** Automatic runtime CPU feature detection (`is_x86_feature_detected!` / `is_aarch64_feature_detected!`) with `#[target_feature]` kernels:
  - **x86_64:** AVX-512 VNNI → AVX-VNNI → AVX2+FMA → AVX → scalar.
  - **aarch64:** `i8mm` → `dotprod` (`sdot`) → NEON.
  - **Result:** Distributable portable binaries need **no** `-C target-cpu=native` flag; optimal kernels activate automatically at runtime.
- **Footprint & Speed (upstream README):** ~30–38 MiB gzipped per ASR language pack, ~100–120 MiB RAM steady-state, ~155× realtime on Apple Silicon (M5 Pro, 4 threads, `beam=4` full-context pass), ~2–3 MiB constant audio RAM for hour-long file transcriptions via sliding window.

### 1.2 Audio Format & Compression Invariants

| Component | Exact Input Format | Resampling / Notes |
| --- | --- | --- |
| `tinyasr_session_push` | Mono `float` (`f32`), **16,000 Hz**, normalized `[-1.0, 1.0]` | Host must downmix + resample to 16 kHz. Internal frame unit = `FR = 640` samples (40 ms); streaming chunk = `tinyasr_chunk_ms(m)` (typically 320 ms). |
| `tinyasr_file_push` | Mono `float` (`f32`), **16,000 Hz**, normalized `[-1.0, 1.0]` | Arbitrary chunk sizes accepted; trailing partial 40 ms frame zero-padded on `tinyasr_file_finish`. |
| `tinylid_detect` / `tinylid_speech` | Mono `float` (`f32`), **16,000 Hz**, normalized `[-1.0, 1.0]` | Uses first 30 s of voiced speech (after Silero VAD if bound via `tinylid_set_vad`). |
| `tinylid_predict` / `tinylid_predict_parallel` / `tinylid_log_mel` | Mono `float` (`f32`), `sample_rate` in `1_000..=768_000` Hz (`src/lid/mod.rs::RATES`), `[-1.0, 1.0]` | Internally resampled to 16 kHz; uses first 30 s only. Returns `-1` if `sample_rate` is outside `[1000, 768000]`. |
| Model files (`.tzf`, `.onnx`, `.tpar`, `.bin`) | **Uncompressed raw bytes** | Upstream distributes `.gz` files; the desktop app **must gunzip** on download/install before calling `tinyasr_load*`, `tinyasr_set_para*`, `tinylid_load`, or `tinylid_set_vad`. |

### 1.3 Exact C API Signatures (`include/tinyasr.h`)

Verified verbatim against [`include/tinyasr.h`](https://raw.githubusercontent.com/dkaraush/tinyasr/main/include/tinyasr.h) and [`src/ffi.rs`](https://raw.githubusercontent.com/dkaraush/tinyasr/main/src/ffi.rs):

```c
#include <stddef.h>
#include <stdint.h>

typedef struct tinyasr_models  tinyasr_models;
typedef struct tinyasr_session tinyasr_session;
typedef struct tinyasr_file    tinyasr_file;

typedef void (*tinyasr_task)(void *ctx, size_t i);
typedef void (*tinyasr_parallel_for)(void *user, size_t n, tinyasr_task task, void *ctx);

/* Version & model lifecycle */
uint32_t        tinyasr_version(void); /* returns 10 */
tinyasr_models *tinyasr_load(const uint8_t *asr, size_t asr_len,
                             const uint8_t *vad, size_t vad_len,
                             char *err, size_t err_len);
tinyasr_models *tinyasr_load_file(const char *asr_path, const char *vad_path,
                                  char *err, size_t err_len); /* std builds only */
int             tinyasr_set_para(tinyasr_models *m, const uint8_t *para, size_t para_len,
                                 char *err, size_t err_len);
int             tinyasr_set_para_file(tinyasr_models *m, const char *para_path,
                                      char *err, size_t err_len); /* std builds only */
void            tinyasr_free(tinyasr_models *m);

/* Model metadata & threading */
uint32_t        tinyasr_chunk_ms(const tinyasr_models *m); /* 0 for NULL */
uint32_t        tinyasr_lang_count(const tinyasr_models *m); /* 0 for NULL */
const char     *tinyasr_lang(const tinyasr_models *m, uint32_t i); /* NULL if NULL/OOB */
void            tinyasr_set_threads(tinyasr_models *m, uint32_t threads);
void            tinyasr_set_parallel_for(tinyasr_models *m, tinyasr_parallel_for parallel_for,
                                         void *user, uint32_t threads);

/* Live streaming + second-pass session */
tinyasr_session *tinyasr_session_new(const tinyasr_models *m, const char *lang,
                                     double (*clock)(void), uint32_t beam, int low_cpu,
                                     char *err, size_t err_len);
const char      *tinyasr_session_push(tinyasr_session *s, const float *pcm, size_t n);
const char      *tinyasr_session_finish(tinyasr_session *s);
const char      *tinyasr_session_lang(const tinyasr_session *s);
void             tinyasr_session_set_context(tinyasr_session *s, const char *title,
                                             const char *description, const char *caption,
                                             float score);
void             tinyasr_session_free(tinyasr_session *s);

/* Recorded file chunked full-context transcription */
tinyasr_file    *tinyasr_file_new(const tinyasr_models *m, const char *lang,
                                  uint32_t beam, char *err, size_t err_len);
void             tinyasr_file_set_context(tinyasr_file *f, const char *title,
                                          const char *description, const char *caption,
                                          float score);
void             tinyasr_file_push(tinyasr_file *f, const float *pcm, size_t n);
void             tinyasr_file_finish(tinyasr_file *f);
const char      *tinyasr_file_lang(const tinyasr_file *f);
const char      *tinyasr_file_next(tinyasr_file *f);
float            tinyasr_file_progress(const tinyasr_file *f); /* 0..1; -1 for NULL */
float            tinyasr_file_position(const tinyasr_file *f); /* seconds; -1 for NULL */
void             tinyasr_file_free(tinyasr_file *f);
```

### 1.4 Exact C API Signatures (`include/tinylid.h`)

Verified verbatim against [`include/tinylid.h`](https://raw.githubusercontent.com/dkaraush/tinyasr/main/include/tinylid.h) and [`src/lid/ffi.rs`](https://raw.githubusercontent.com/dkaraush/tinyasr/main/src/lid/ffi.rs) (compiled into the **same** `libtinyasr.a`):

```c
#include <stddef.h>
#include <stdint.h>

typedef struct TinylidModel TinylidModel;

typedef void (*tinylid_task)(void *ctx, size_t i);
typedef void (*tinylid_parallel_for)(void *user, size_t n, tinylid_task task, void *ctx);

TinylidModel *tinylid_load(const uint8_t *model, size_t len);
void          tinylid_free(TinylidModel *m);

uint32_t      tinylid_num_languages(const TinylidModel *m);
const char   *tinylid_language(const TinylidModel *m, uint32_t i);

void          tinylid_set_threads(TinylidModel *m, uint32_t threads);
void          tinylid_set_parallel_for(TinylidModel *m, tinylid_parallel_for parallel_for,
                                       void *user, uint32_t threads);
int32_t       tinylid_set_vad(TinylidModel *m, const uint8_t *vad, size_t len); /* 0 ok, -1 err */

int32_t       tinylid_predict(const TinylidModel *m, const float *audio, size_t n,
                              uint32_t sample_rate, int32_t exact, float *probs_out);
int32_t       tinylid_predict_parallel(const TinylidModel *m, const float *audio, size_t n,
                                       uint32_t sample_rate, int32_t exact, float *probs_out);
int32_t       tinylid_detect(const TinylidModel *m, const float *audio, size_t n,
                             const char *candidates, char *lang_out, size_t lang_len,
                             float *p_out); /* 1 found, 0 no speech/no match, -1 invalid args */
int32_t       tinylid_restrict(const TinylidModel *m, const float *probs,
                               const char *langs, float *out); /* 0 ok, -1 err */
int64_t       tinylid_speech(const TinylidModel *m, const float *audio, size_t n,
                             float *out); /* samples written, or -1 */
int32_t       tinylid_log_mel(const TinylidModel *m, const float *audio, size_t n,
                              uint32_t sample_rate, float *out); /* out[80 * 3000] */
/* Note: tinylid_alloc / tinylid_dealloc exist only under #ifdef __wasm__. */
```

### 1.5 Memory Ownership, Lifetimes & Threading Contract

1. **Buffer copying on load:** `tinyasr_load`, `tinyasr_set_para`, `tinylid_load`, and `tinylid_set_vad` parse and copy/pack weights internally; the caller may immediately free the input byte buffers after the call returns.
2. **Low-RAM disk streaming:** On desktop (`std` builds), **always prefer `tinyasr_load_file` and `tinyasr_set_para_file`** over reading the `.tzf` into a heap buffer and calling `tinyasr_load`. `tinyasr_load_file` streams one tensor at a time (`Model::from_file`), avoiding doubling peak RAM (~40–50 MiB saved during load).
3. **Parent-outlives-child invariant:** `tinyasr_models *m` stores an immutable `'static`-cast reference inside `CSession` and `CFile` (`src/ffi.rs`). The host **must** free every `tinyasr_session` and `tinyasr_file` created from `m` before calling `tinyasr_free(m)`.
4. **Configuration-before-use invariant:** `tinyasr_set_para*`, `tinyasr_set_threads`, and `tinyasr_set_parallel_for` take `*mut Models` and **must** only be called while zero sessions/files are active on `m`. Likewise, `tinylid_set_vad`, `tinylid_set_threads`, and `tinylid_set_parallel_for` **must** be called right after `tinylid_load` before sharing `TinylidModel` across threads.
5. **Returned JSON buffer lifetime (critical for Blood FFI):** `tinyasr_session_push`, `tinyasr_session_finish`, and `tinyasr_file_next` return a `const char *` pointing to `CSession.out` / `CFile.out` (`Vec<u8>`, NUL-terminated UTF-8 JSON). The pointer is invalidated on the **next** call to that same session/file or upon `*_free`. The caller must copy or parse it before issuing the next call.
6. **Returned language-code lifetime:** Pointers from `tinyasr_lang`, `tinyasr_session_lang`, `tinyasr_file_lang`, and `tinylid_language` remain valid for the lifetime of the parent model (`tinyasr_models` or `TinylidModel`).
7. **Null-object tolerance:** Every `tinyasr_*` function handles `NULL` object pointers safely without crashing (`NULL` for pointer returns, `0` for `chunk_ms`/`lang_count`/`set_para*`, `-1.0` for `file_progress`/`file_position`).
8. **Thread safety & performance-core pinning:**
   - One `tinyasr_models` or `TinylidModel` can safely serve multiple concurrent sessions/files/predictions on different threads.
   - Individual `tinyasr_session` and `tinyasr_file` objects are **not** thread-safe; serialize calls per instance on a dedicated worker thread.
   - **macOS:** Prefer `tinyasr_set_parallel_for` + `tinylid_set_parallel_for` backed by Apple GCD (`dispatch_apply_f(n, DISPATCH_APPLY_AUTO, ctx, task)`), with `threads = sysctlbyname("hw.perflevel0.physicalcpu")` (P-cores only; mixing P+E cores slows down barrier-synchronized steps).
   - **Windows / Linux:** Use `tinyasr_set_threads(m, P)` where `P = min(physical_perf_cores, 4..8)`. On hybrid Intel/AMD Linux CPUs, pin the worker thread to highest-capacity cores before the first parallel step (TinyASR worker threads inherit affinity).

### 1.6 Streaming, VAD, EOU, Language ID, Context Biasing & Paragraphing Semantics

- **One Language Per Recognition (API v10):**
  - `tinyasr_session_new` and `tinyasr_file_new` require **exactly one** language code (case-insensitive, `-` and `_` interchangeable). Passing `NULL`, `""`, or a comma list (`"en,ru"`) fails with an error message in `err` pointing to `tinylid_detect`.
  - If a plain base code like `"uz"` is passed to a pack with script variants (`["uz-Latn", "uz-Latin-Russian", "uz-Cyrl"]`), TinyASR picks the **first** variant (`uz-Latn`). Always pass the explicit variant (`uz-Cyrl`, `ku-Sorani`, `zh-Hant`, `sr_latn`, `no-Nynorsk`, `hi-Deva`, `ja-Hira`, `ar-EG`, etc.) when user preferences specify a script/dialect.
  - **Auto-LID workflow:**
    1. Load `tinylid.bin`, bind Silero VAD via `tinylid_set_vad(lid, vad_bytes, vad_len)`.
    2. For **file transcription**, run `tinylid_detect(lid, first_60s_pcm, n, candidates_csv, lang_out, 32, &p)` before opening `tinyasr_file_new`.
    3. For **live dictation** in "Auto-Detect" mode: buffer initial audio while running the default/preferred pack for instant preview, run `tinylid_detect` once `>= 1.5–2.5 s` of voiced speech (via `tinylid_speech`) is captured; if detected language differs with high confidence (e.g. `p >= 0.70`) and maps to another installed pack, transparently switch session and replay the buffered PCM (`<= 3 s`) into the detected language's session.
  - `tinylid_speech` VAD thresholds (`src/lid/mod.rs`): 512-sample chunks (32 ms), `VAD_ON = 0.5`, `VAD_OFF = 0.35`, `VAD_MIN_SPEECH = 250 ms`, `VAD_MIN_SILENCE = 100 ms`, `VAD_PAD = 200 ms`.
- **Two-Pass Live Session Event Schema (`src/ffi.rs`):**
  Every `tinyasr_session_push` and `tinyasr_session_finish` returns a JSON array of zero or more events:
  ```json
  [
    {"type": "partial", "open": [{"text": "Hello", "start": 0.12, "end": 0.44}], "tail": [{"text": "world", "start": 0.48, "end": 0.76}]},
    {"type": "eou", "at": 1.04, "p": 0.934},
    {"type": "commit", "words": [{"text": "Hello,", "start": 0.12, "end": 0.44}, {"text": "world.", "start": 0.48, "end": 0.76}]},
    {"type": "replace", "words": [{"text": "Hello,", "start": 0.12, "end": 0.44}, {"text": "\n\n", "start": 0.76, "end": 0.76, "join": true}]}
  ]
  ```
  - `partial.open`: re-decoded with full context + `beam` (default `4` when passing `beam = 0`; `1` = greedy). Re-decodes refresh every `0.32 s` (`REFRESH = 5120`) and at short pauses (`PAUSE = 8` frames = `0.32 s`), throttled automatically to `< ~1/3` real time via `clock`.
  - `partial.tail`: greedy streaming Zipformer output after `open` (newest, lowest latency, highest volatility).
  - `eou`: End-of-Turn probability evaluated after `0.24 s` (`PAD = 6` frames) of silence; `p > 0.5` finalizes the sentence; if `p <= 0.5` during a pause or at `finish`, the last open word ends with `"..."` to signal mid-thought continuation. Without an `eou_head` in the model, sentences finalize after `1.6 s`–`3.0 s` silence or forced cut at `CAP = 20 s`.
  - `commit`: immutable finalized words; append to committed transcript.
  - `replace`: emitted **only on `tinyasr_session_finish`** when `tinypar` is loaded and total text `>= 300` Unicode chars (`MIN_PARA_CHARS`). Replaces all previously committed words of the session with full-context paragraph-formatted words (`"\n"` / `"\n\n"` tokens with `"join": true`).
  - `word.join`: when `true`, emit `word.text` with **no preceding space** (used for CJK characters, Khmer syllables, and `tinypar` line/paragraph breaks `"\n"`, `"\n\n"`).
- **File Transcription (`tinyasr_file_*`):**
  - Loop: `tinyasr_file_push(f, chunk, n)` → drain `while ((json = tinyasr_file_next(f)) != NULL) { ... }` → at EOF call `tinyasr_file_finish(f)` → drain `tinyasr_file_next(f)` until `NULL`.
  - Each `tinyasr_file_next` returns a JSON array of `Word` objects (`[{"text","start","end","join"?:true}, ...]`). With `tinypar` loaded, `Transcription` buffers ~4 pieces of lookahead (`src/file.rs`) to insert `"\n"` / `"\n\n"` smoothly.
- **Context Biasing (`tinyasr_session_set_context` / `tinyasr_file_set_context`):**
  - Builds an Aho-Corasick automaton over BPE token IDs (`MAX_PHRASES = 32` in `src/context.rs`) for full-context beam search (`beam > 1`).
  - Automatically filters common 1-BPE-piece words across all 75 languages using the loaded model's vocabulary; boosts multi-piece rare words, proper nouns, technical identifiers, and custom dictionary entries.
  - Source weights baked into `src/ffi.rs`: `title = 2.0`, `caption = 1.3`, `description = 1.0`.
  - *Implementation note:* Passing `score <= 0.0` falls back to `DEFAULT_CONTEXT_SCORE = 1.3` in `src/context.rs` (note: `include/tinyasr.h` comment says `1.5`, actual Rust constant is `1.3`).
  - **High-leverage mapping for our app:** Pass `title` = custom dictionary high-priority terms / active contact or file name; `caption` = active app / IDE workspace symbol names; `description` = secondary vocabulary / recent user corrections!

### 1.7 Verified HuggingFace Model Catalog (`TelegramMessenger/TinyASR`)

Direct download URL pattern:
`https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/<filename>`

#### Auxiliary Runtime Models (Required / Recommended Core: **6.53 MB** total gzipped)

| File | Bytes (gz) | Size | SHA-256 (LFS OID) | Purpose |
| --- | ---: | ---: | --- | --- |
| `silero_vad.onnx.gz` | 1,936,861 | 1.85 MiB | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` | Required Silero VAD v5/v6 for `tinyasr_load*` & `tinylid_set_vad` (MIT) |
| `tinylid.bin.gz` | 3,877,996 | 3.70 MiB | `40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876` | 78-language spoken LID (4-bit Whisper-tiny encoder) |
| `tinypar.tpar.gz` | 714,826 | 0.68 MiB | `cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50` | Optional all-languages paragraph & line-break model (`>=300` chars) |

#### All 38 Quantized INT4 ASR Language Packs (`models/*.tzf.gz`, 75 Languages + Script/Dialect Variants)

| Pack (`models/...`) | Bytes (gz) | MiB | Language Codes (`tinyasr_lang`) | SHA-256 (LFS OID prefix) |
| --- | ---: | ---: | --- | --- |
| `en-ru-uk.tzf.gz` | 33,400,935 | 31.85 | `en`, `ru`, `uk` | `5215d4e6c90b9c11...` |
| `en-es-it-pt.tzf.gz` | 32,201,841 | 30.71 | `en`*, `es`, `it`, `pt` (*web maps `es,it,pt`) | `7f2dcfcf16abd076...` |
| `fr-de.tzf.gz` | 32,274,593 | 30.78 | `fr`, `de` | `bad824503ae2250a...` |
| `nl-sv-no-da-is-af.tzf.gz` | 38,278,216 | 36.50 | `nl`, `sv`, `no-Bokmål`, `no-Nynorsk`, `da`, `is`, `af` | `f3953e13b986071c...` |
| `pl-cs-sk.tzf.gz` | 31,813,763 | 30.34 | `pl`, `cs`, `sk` | `66ecf9a7b787e9dc...` |
| `bg-sr-hr-bs-sl-mk.tzf.gz` | 36,792,910 | 35.09 | `bg`, `sr`, `sr_latn`, `hr`, `bs`, `sl`, `mk` | `5a0818f88129b4ca...` |
| `hu-fi-et.tzf.gz` | 37,774,766 | 36.02 | `hu`, `fi`, `et` | `1a9748a89206e1dd...` |
| `ro-sq.tzf.gz` | 36,809,390 | 35.10 | `ro`, `sq` | `3ded1e7a2330cf38...` |
| `lt-lv.tzf.gz` | 36,807,639 | 35.10 | `lt`, `lv` | `908d833e27a77289...` |
| `el.tzf.gz` | 35,845,004 | 34.18 | `el` | `d3f8672c1908d2bc...` |
| `be.tzf.gz` | 36,771,925 | 35.07 | `be` | `550c75a2e67f7d9a...` |
| `tr-az.tzf.gz` | 31,313,496 | 29.86 | `tr`, `az` | `8c24de3262e4615c...` |
| `ar.tzf.gz` | 31,288,180 | 29.84 | `ar`, `ar-EG`, `ar-Levantine`, `ar-Gulf`, `ar-IQ`, `ar-MA`, `ar-DZ`, `ar-TN`, `ar-LY`, `ar-SD`, `ar-YE`, `ar-MR` | `ab77dcb6a17fd2b4...` |
| `he.tzf.gz` | 37,799,563 | 36.05 | `he` | `dcda824d137c6908...` |
| `fa.tzf.gz` | 35,815,690 | 34.16 | `fa` (v2 Zapformer, ZWNJ-preserving; replaces legacy `en-fa.tzf.gz`) | `88dce8f9af55e337...` |
| `en-fa.tzf.gz` | 30,111,631 | 28.72 | `en`, `fa` (legacy v1 Zipformer; prefer `fa.tzf.gz`) | `026ec5da9f9eede7...` |
| `ku.tzf.gz` | 36,787,158 | 35.08 | `ku-Kurmanji`, `ku-Sorani` | `142e1985f19571e7...` |
| `ka-hy.tzf.gz` | 36,813,389 | 35.11 | `ka`, `hy` | `28977ea8f4dae349...` |
| `uz.tzf.gz` | 34,192,838 | 32.61 | `uz-Latn`, `uz-Latin-Russian`, `uz-Cyrl` | `28593eb4d9490707...` |
| `kk-ky.tzf.gz` | 37,766,858 | 36.02 | `kk`, `ky` | `9af0bc3bb49824d7...` |
| `tt-ba.tzf.gz` | 37,754,681 | 36.01 | `tt`, `ba` | `3417ec872ce7cd9f...` |
| `tg.tzf.gz` | 36,742,394 | 35.04 | `tg` | `362f72d70df36b7c...` |
| `tk.tzf.gz` | 36,778,359 | 35.07 | `tk` | `17c8a03f92f6a80f...` |
| `mn.tzf.gz` | 36,715,471 | 35.01 | `mn` | `4ad0c074a4996f2e...` |
| `zh.tzf.gz` | 37,248,428 | 35.52 | `zh-Hans`, `zh-Hant` | `533cd1ccf30fc6f4...` |
| `yue.tzf.gz` | 39,728,127 | 37.89 | `yue` | `8e7cce5aed5c5469...` |
| `ja.tzf.gz` | 38,764,152 | 36.97 | `ja`, `ja-Hira`, `ja-Kana` | `a45ae9ceefd835f4...` |
| `ko.tzf.gz` | 37,771,646 | 36.02 | `ko` | `90628502ceb88b0d...` |
| `vi.tzf.gz` | 36,794,068 | 35.09 | `vi` | `57435cb0ccc03aab...` |
| `id-ms.tzf.gz` | 31,307,736 | 29.86 | `id`, `ms` | `5f4dc3a9a59b4ffb...` |
| `th-lo.tzf.gz` | 36,804,870 | 35.10 | `th`, `lo` | `0293cfe94a3a344c...` |
| `en-km.tzf.gz` | 30,127,841 | 28.73 | `km` (plus inline `en`) | `3c967ecf85208ef8...` |
| `my.tzf.gz` | 35,838,550 | 34.18 | `my` | `d0deec7b8c745e5f...` |
| `hi-mr-ur.tzf.gz` | 31,845,582 | 30.37 | `hi`, `hi-Deva`, `mr`, `mr-Deva`, `ur` | `e3e961db0dfb0fc7...` |
| `bn.tzf.gz` | 35,834,382 | 34.17 | `bn` (dedicated higher-accuracy pack) | `acf676cdf33b9707...` |
| `gu-bn-pa-si-or-as.tzf.gz` | 38,290,793 | 36.52 | `gu`, `bn`, `pa`, `si`, `or`, `as` | `5199fb8981ed0197...` |
| `ta-te-kn-ml.tzf.gz` | 38,749,394 | 36.95 | `ta`, `te`, `kn`, `ml` | `650a602c38c3472f...` |
| `am.tzf.gz` | 36,730,123 | 35.03 | `am` | `51a75b6df8bdc1b1...` |

*(Full 64-hex SHA-256 checksums for verification are published in the HuggingFace LFS tree API `https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/models` and `checkpoints/manifest.json`.)*

### 1.8 Build & Link Commands (macOS / Linux / Windows)

```bash
# Prerequisite: Rust >= 1.85 (Cargo.toml edition = "2024")
git clone --depth 1 --filter=blob:none --sparse https://github.com/dkaraush/tinyasr.git vendor/tinyasr
cd vendor/tinyasr
git sparse-checkout set src include Cargo.toml LICENSE README.md
cargo build --release --features c-api
```

*(Using `--sparse` avoids cloning ~1.4 GB of LFS model files into git; the app downloads only the user's selected `.tzf.gz` packs from HuggingFace at runtime.)*

| Target | Output Static Lib | Link Flags (for Blood / C / Clang / MSVC linker) |
| --- | --- | --- |
| **macOS** (`aarch64-apple-darwin`, `x86_64-apple-darwin`) | `target/release/libtinyasr.a` | `-Lvendor/tinyasr/target/release -ltinyasr -lSystem -lc -lm` (add `-framework Dispatch` / libSystem already provides `dispatch_apply_f`) |
| **Linux** (`x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`) | `target/release/libtinyasr.a` | `-Lvendor/tinyasr/target/release -ltinyasr -lpthread -ldl -lm -lc -lgcc_s` |
| **Windows MSVC** (`x86_64-pc-windows-msvc`, `aarch64-pc-windows-msvc`) | `target/release/tinyasr.lib` | `tinyasr.lib kernel32.lib advapi32.lib bcrypt.lib ntdll.lib userenv.lib ws2_32.lib` |
| **Windows GNU** (`x86_64-pc-windows-gnu`) | `target/release/libtinyasr.a` | `-Lvendor/tinyasr/target/release -ltinyasr -lkernel32 -ladvapi32 -lbcrypt -lntdll -luserenv -lws2_32` |

*(Always confirm exact native static libs per Rust toolchain via `cargo rustc --release --features c-api -- --print native-static-libs`.)*

---

## 2. Competitive Benchmark & WhisperAI-Class Feature Checklist

### 2.1 Desktop Dictation Competitive Landscape

| Capability | WhisperAI (`whisperai.com`) | Superwhisper | Wispr Flow | MacWhisper | Handy (`cjpais/Handy`) | OpenWhispr | **Our TinyASR App Target** |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Offline-First / Privacy** | Cloud sync + local Mac/Win | Offline + optional cloud | Cloud-only | 100% local | 100% local (MIT) | Local + optional cloud/BYOK | **100% offline core**, zero mandatory cloud, optional local/BYOK LLM |
| **Model Download Size** | Cloud / ~150MB–1.5GB | 150MB–1.5GB (Whisper/Parakeet) | Cloud | 150MB–3GB | 150MB–1.5GB | 150MB–1.5GB | **~30–38 MiB/pack** (10–40× smaller!) |
| **Platforms** | macOS, Windows, Chrome | macOS, Windows, iOS | macOS, Win, iOS, Android | macOS only | macOS, Win, Linux | macOS, Win, Linux, mobile | **macOS, Linux (X11+Wayland), Windows** |
| **Live Streaming + 2nd Pass** | Dictation + cleanup | Push-to-talk / toggle | Real-time cloud | Secondary (file focus) | Post-stop paste | Post-stop + streaming | **True live streaming + 2nd-pass beam=4 refinement + EOU** |
| **Languages & Auto-ID** | 30+ dictation / 100+ trans. | Whisper 99 | 100+ | 100+ | Whisper/Parakeet | Whisper/Parakeet | **75 languages + script/dialect variants + `tinylid` 78-lang VAD-gated auto-ID** |
| **AI Modes / App Awareness** | Auto filler/self-correction | Custom AI Modes (Code/Email) | Tone + app-aware + team dict | Post-transcription prompts | Basic | Agent mode + screen context | **App-aware context profiles + deterministic offline cleanup + optional local/BYOK LLM** |
| **Meetings & File Import** | Bot-free calls + 5GB files | Audio/video drop | Limited (dictation focus) | Best-in-class files + diarization | File import | Bot-free calls + diarization + MCP | **Bot-free dual-stream meetings + chunked hour-long file import (`tinyasr_file_*`)** |
| **UI Flexibility** | Fixed floating bar | Minimal HUD | Floating bar | Full studio window | Minimal pill + tray | Floating + Notes studio | **User-selectable live-switchable UI presets + Studio Workspace** |

### 2.2 Authoritative WhisperAI-Class Feature Checklist

Every feature below maps directly to TinyASR capabilities or the Blood + Platform Shim architecture:

1. **Global System-Wide Dictation (P0 — MVP)**
   - Works in any focused text field across IDEs, browsers, terminals, email, chat, and office suites.
   - Four trigger modes: **Hold-to-Talk** (push & release), **Tap-to-Toggle**, **Double-Tap Modifier** (e.g. double-tap Right Option / Right Ctrl / Fn), and **Hybrid** (short tap toggles, hold >300 ms acts as push-to-talk).
   - Instant **Cancel** hotkey (`Esc` while recording) discards buffer without pasting; **Undo Last Dictation** hotkey removes last injected text.
   - Non-activating floating HUD overlay (never steals focus from target window).
2. **Live Streaming Preview + Two-Pass Accuracy (P0 — MVP)**
   - Immediate word-by-word live preview via `tinyasr_session_push` (`partial.open` high-confidence + `partial.tail` live volatile text).
   - End-of-Turn (`eou`) visual cue (`"..."` when speaker pauses mid-thought) and automatic sentence finalization (`commit`).
   - Automatic full-context paragraph formatting (`tinypar`, `replace` event on `finish` when `>= 300` chars).
   - Configurable paste timing: **Insert on Commit/Stop** (default, safest across all apps) vs **Live Stream Insert** (optional per-app for editors).
3. **75-Language Auto-ID & Script Control (P0 — MVP)**
   - Bundled `tinylid.bin` (3.7 MiB) + `silero_vad.onnx` (1.85 MiB) for instant offline spoken language ID over user-enabled candidate languages.
   - Quick language switcher in HUD + per-app default language override + explicit script/dialect selector (e.g. `zh-Hans`/`zh-Hant`, `uz-Latn`/`uz-Cyrl`, `sr`/`sr_latn`, `ku-Kurmanji`/`ku-Sorani`, `ar-*`, `ja`/`ja-Hira`/`ja-Kana`, `no-Bokmål`/`no-Nynorsk`, `hi`/`hi-Deva`).
   - Full RTL rendering support (`ar`, `fa`, `he`, `ur`, `ku-Sorani`).
4. **Filler Removal, Self-Correction & Optional AI Cleanup (P1)**
   - **Tier 0 (Raw TinyASR):** Built-in punctuation, capitalization, ITN, and `tinypar` paragraphs — 0 ms extra latency.
   - **Tier 1 (Deterministic Offline Post-Processor in Blood):** Locale-aware filler stripping ("um", "uh", "like, you know"), spoken punctuation commands ("new paragraph", "bullet point"), smart spacing/join handling, and simple self-correction patterns ("scratch that", "no wait") — <1 ms latency, 100% offline.
   - **Tier 2 (Optional Local LLM / BYOK Rewrite Modes):** Opt-in OpenAI-compatible local endpoint (Ollama / llama.cpp) or BYOK API key for "Polished Email", "Concise Slack", "Code Prompt", "Translate", and "Meeting Summary" modes. Zero telemetry, strictly opt-in.
5. **Custom Dictionary, Hotword Biasing & Voice Snippets (P1)**
   - **Acoustic/Decoder Biasing (Native TinyASR):** Feeds user dictionary terms, proper nouns, and active project identifiers straight into `tinyasr_session_set_context` / `tinyasr_file_set_context` (Aho-Corasick BPE shallow fusion, up to 32 highest-priority terms) so rare words are recognized *during* beam search, not just regex-patched afterward.
   - **Post-Recognition Replacements & Snippets:** Exact/phonetic replacement table (e.g., `"clawed code"` → `"Claude Code"`) + voice-triggered text expansion snippets (e.g., `"insert my calendar link"` → URL, `"sign off"` → signature block) with cursor placeholders.
6. **App-Aware Context Profiles (P1)**
   - Uses active-app detection (`bundle_id` / exe name / `WM_CLASS` + optional window title) to automatically switch profile:
     - **Code / IDE** (VS Code, Cursor, JetBrains, Xcode, Neovim): preserve casing/camelCase, inject open file/symbol context into `set_context`, disable aggressive sentence rewrites.
     - **Terminal** (Terminal, iTerm2, Ghostty, WezTerm, Windows Terminal): use `Ctrl+Shift+V` paste on Linux, single-line command mode, no trailing newline auto-submit!
     - **Chat** (Slack, Discord, Telegram, Messages): casual punctuation, optional strip trailing period.
     - **Email / Docs** (Mail, Gmail, Notion, Obsidian, Word): enable `tinypar` paragraphing, formal cleanup tier.
     - **Meetings** (Zoom, Meet, Teams, FaceTime): offer 1-click bot-free dual-stream meeting recording banner.
7. **Bot-Free Meeting / System Audio & File Import (P1–P2)**
   - **Bot-Free Meeting Recorder:** Captures mic (Channel A: "Me") + system loopback audio (Channel B: "Remote") simultaneously into separate 16 kHz mono streams → independent `tinyasr_file` / `tinyasr_session` pipelines merged chronologically by word timestamps (gives clean 2-speaker attribution without needing a meeting bot or heavy diarization model!).
   - **Audio/Video File Import:** Drag-and-drop WAV/MP3/M4A/FLAC/OGG/MP4/MKV/WEBM (decoded via pure-Rust `symphonia` or optional system media decoder / bundled FFmpeg fallback) fed incrementally into `tinyasr_file_push` with progress bar (`tinyasr_file_progress`), constant ~2–3 MiB RAM, word-level timestamps, and SRT / VTT / Markdown / TXT / JSON export.
8. **Local History, Search & Privacy Controls (P1)**
   - Local SQLite database (`FTS5` full-text search) storing timestamp, app context, language, duration, raw + cleaned transcript, optional audio retention policy (keep 7d / 30d / text-only / never save).
   - **Incognito / Ephemeral Mode:** Disables history persistence and audio caching for sensitive sessions.
   - Multi-format export (TXT, Markdown, JSON with word timestamps, SRT, VTT, CSV).
9. **1-Click Model Manager (P0 — MVP)**
   - Curated catalog backed by `TelegramMessenger/TinyASR` with OS-locale auto-recommendation (e.g., auto-suggest `en-ru-uk.tzf.gz` + `silero_vad.onnx.gz` + `tinylid.bin.gz` + `tinypar.tpar.gz` = ~38.4 MiB total).
   - Resumable HTTPS download with streaming progress, SHA-256 verification against manifest, atomic `.gz` decompression to `.tzf`/`.onnx`/`.bin`/`.tpar`, disk usage breakdown, and 1-click delete/re-verify.

---

## 3. Minimal Cross-Platform C/Rust Platform Shim Design (`libplatform_shim.a`)

### 3.1 Architectural Boundary

To keep **Blood** as the primary application/core language (state machine, dictation orchestration, post-processing, snippets, context profiles, SQLite/history logic, WebView JSON-RPC host) while avoiding brittle OS-specific bindings inside Blood, all OS-native I/O lives in a single thin, auditable Rust static library (`crates/platform_shim`, `crate-type = ["staticlib"]`) exporting a flat C99 ABI (`include/platform_shim.h`).

```
┌──────────────────────────────────────────────────────────────────────┐
│                       Blood Application Core                         │
│  Orchestrator · State Machine · Snippets/Cleanup · Profiles · Store  │
└───────────────┬──────────────────────────────────────┬───────────────┘
                │ C ABI (tinyasr.h + tinylid.h)        │ C ABI (platform_shim.h)
                ▼                                      ▼
┌───────────────────────────────┐    ┌─────────────────────────────────┐
│  libtinyasr.a (zero-dep Rust) │    │  libplatform_shim.a (thin Rust) │
│  Zipformer/Zapformer INT4     │    │  1. Audio (Mic + Loopback)      │
│  Silero VAD · TinyLID · Par   │    │  2. Global Dynamic Hotkeys      │
└───────────────────────────────┘    │  3. Clipboard-Safe Injection    │
                                     │  4. Active-App Detection        │
                                     │  5. System Tray + HUD Window    │
                                     │  6. Permissions & OS Paths      │
                                     └─────────────────────────────────┘
```

### 3.2 Subsystem Design Across macOS, Linux, and Windows

#### Subsystem 1: Audio Capture (Mic + Bot-Free System Loopback)
- **Microphone capture:** `cpal` (CoreAudio on macOS, WASAPI on Windows, PipeWire/PulseAudio/ALSA on Linux).
- **Real-time callback safety:** Audio callback thread does **zero heap allocations, zero mutex locks, zero FFI callbacks**. It converts sample format → mono `f32` `[-1, 1]`, runs a lightweight streaming resampler (polyphase sinc / `rubato` or linear-interpolated FIR pre-allocated on stream start) to **16,000 Hz**, computes peak/RMS + 16-band spectrum energy into atomics for HUD visualization, and pushes samples into a lock-free SPSC ring buffer (`ringbuf`, e.g. 16 s capacity = 1 MiB) drained by Blood/worker thread.
- **Device hot-swap & selection:** Enumerate input devices (`ps_audio_list_devices`), follow OS default input changes cleanly without hanging the audio stream.
- **System / Meeting loopback audio (opt-in when starting Meeting mode):**
  - **macOS >= 14.2:** CoreAudio Process Tap (`AudioHardwareCreateProcessTap` + aggregate device) — requires `NSAudioCaptureUsageDescription` (**no** Screen Recording TCC prompt!).
  - **macOS 13.0–14.1 fallback:** `ScreenCaptureKit` (`SCStream` audio-only configuration, video disabled) — requested only when user explicitly starts Meeting Recording.
  - **Windows:** WASAPI Loopback (`IAudioClient::Initialize` with `AUDCLNT_STREAMFLAGS_LOOPBACK` on default render endpoint) — zero extra permissions.
  - **Linux:** PipeWire monitor stream / PulseAudio `<default_sink>.monitor` source via `cpal`/PipeWire — zero root permissions.

#### Subsystem 2: Global Dynamic Hotkeys (Hold / Toggle / Double-Tap / Chords + Conflict Detection)
Standard OS hotkey APIs (`RegisterHotKey` on Win32, `RegisterEventHotKey` on Carbon) **cannot** detect key-up release (needed for Hold-to-Talk), standalone modifiers (`Fn`, `Right Option`, `Right Ctrl`), or double-tap modifiers. Therefore:

| Platform | Native Hook Mechanism | Capabilities & Fallback |
| --- | --- | --- |
| **macOS** | `CGEventTapCreate` on dedicated `CFRunLoop` thread (`kCGEventKeyDown`, `kCGEventKeyUp`, `kCGEventFlagsChanged`). Listen-only tap (`kCGEventTapOptionListenOnly`) when only Input Monitoring is granted; default active tap (`kCGEventTapOptionDefault`) when Accessibility is granted (allows swallowing chord keys so target app doesn't receive stray chars). | Full support for `Fn`/Globe, Left/Right `Opt`/`Cmd`/`Ctrl`/`Shift`, hold-release, double-tap, chords. |
| **Windows** | `SetWindowsHookExW(WH_KEYBOARD_LL, ...)` on dedicated Win32 message-loop thread (`GetMessageW`). Distinguishes `VK_LMENU`/`VK_RMENU`, `VK_LCONTROL`/`VK_RCONTROL`, extended scancodes, key-down/up. | Full support for hold-release, modifier-only, double-tap, chords, and chord suppression (return non-zero). |
| **Linux (X11)** | `XInput2` (`XI_RawKeyPress` / `XI_RawKeyRelease`) on root window + optional `XGrabKey` for chord suppression. | Full support for hold-release, modifier-only, double-tap, chords. |
| **Linux (Wayland)** | Primary: **XDG Desktop Portal `org.freedesktop.portal.GlobalShortcuts`** (`CreateSession` → `BindShortcuts` → `Activated`/`Deactivated` signals; supported by GNOME 48+, KDE Plasma 5.27+, Hyprland). Secondary fallback (explicit user opt-in only): `evdev` or compositor IPC (`swaymsg`/`hyprctl`) + CLI trigger (`--toggle` via Unix socket for custom DE keybindings). **Never silently probe `/dev/input`.** | Native Wayland hold (`Activated`/`Deactivated`) + toggle; graceful CLI socket fallback for compositors without Portal support. |

- **Unified State Machine (implemented once in shim/Blood):**
  - `HOLD`: emit `PRESSED` on match; emit `RELEASED` on first key/modifier release.
  - `TOGGLE`: emit `TOGGLE` on key-down (or clean modifier tap release).
  - `DOUBLE_TAP`: track modifier down→up (`<220 ms`, zero intervening non-modifier keys) followed by second down within `double_tap_ms` (default `280 ms`); abort cleanly if another key is pressed (so `Opt+C` never triggers double-tap!).
  - `HYBRID`: press starts recording immediately; release `<300 ms` latches into `TOGGLE` mode; release `>=300 ms` stops (`HOLD` mode).
- **OS Conflict Detection (`ps_hotkey_check_conflict`):**
  - Ships a curated per-OS reserved/high-conflict table (macOS: `Cmd+Space` Spotlight, `Ctrl+Space` Input Source, `Cmd+Tab`, `Cmd+Q`, `Fn` double-press macOS Dictation; Windows: `Win+H` Windows Voice Typing, `Win+Space`, `Alt+Tab`, `Ctrl+Shift+Esc`; Linux: `Super`, `Alt+F4`, `Ctrl+Alt+T`, `Ctrl+Alt+L`) returning `{severity: NONE | WARN | BLOCKED, conflict_label}` + optional runtime probe (`RegisterHotKey` dry-run on Windows / `XGrabKey` test on X11) so the UI Shortcut Recorder warns users before saving.

#### Subsystem 3: Universal Text Injection & Clipboard-Safe Paste
1. **Tier A — Direct Accessibility Insertion (macOS optional fast-path):** When `AXUIElementCopyAttributeValue(focused, kAXSelectedTextAttribute)` is settable (native Cocoa apps, some editors), set selected text directly — **zero clipboard touch, instant**. Verify readback or fall through to Tier B for Electron/Chromium/terminals where AX write is ignored.
2. **Tier B — Clipboard-Safe Paste (Universal Default across macOS / Windows / Linux):**
   - **Snapshot** all current clipboard items/formats (not just plain text — preserve images/RTF/HTML/file URLs) plus clipboard sequence/change count (`NSPasteboard.changeCount` on macOS, `GetClipboardSequenceNumber` on Windows).
   - **Write** UTF-8 transcript tagged as transient/concealed so clipboard managers (Raycast, Paste, Alfred, Maccy, Windows Clipboard History `Win+V`, Klipper) **ignore** it:
     - **macOS:** Add empty data markers for `org.nspasteboard.TransientType`, `org.nspasteboard.ConcealedType`, and `org.nspasteboard.AutoGeneratedType`.
     - **Windows:** Register and attach `ExcludeClipboardContentFromMonitorProcessing` (`DWORD 1`) and `CanIncludeInClipboardHistory` (`DWORD 0`).
   - **Synthesize paste keystroke:**
     - **macOS:** `CGEventCreateKeyboardEvent` (`kVK_ANSI_V`, keycode `9` with `kCGEventFlagMaskCommand`) posted via `CGEventPost(kCGAnnotatedSessionEventTap, ...)`.
     - **Windows:** `SendInput` with `VK_CONTROL` + `'V'` (or `VK_SHIFT + VK_INSERT` for legacy consoles). Detect UIPI elevation mismatch (`GetWindowThreadProcessId` → `OpenProcessToken` integrity check): if target is elevated Admin and app is medium integrity, skip futile `SendInput` and return `PS_INJECT_COPIED_ELEVATED` so HUD shows *"Copied — press Ctrl+V (Admin window)"*.
     - **Linux X11:** `XTestFakeKeyEvent` sending `Ctrl+V`, or **`Ctrl+Shift+V`** when active `WM_CLASS` matches a known terminal (`alacritty`, `kitty`, `ghostty`, `wezterm`, `gnome-terminal`, `konsole`, `foot`, `xterm`).
     - **Linux Wayland:** Attempt `zwp_virtual_keyboard_v1` (wlroots/Hyprland/Sway) or XDG `RemoteDesktop` portal if authorized; otherwise cleanly leave transcript in clipboard and return `PS_INJECT_COPIED_WAYLAND` for instant user `Ctrl+V`.
   - **Restore clipboard** after adaptive delay (`150–250 ms` configurable), **only if** clipboard sequence/change count still matches our write (never clobber if the user copied something manually during the delay).
3. **Tier C — Direct Unicode Typing Fallback:** Windows `SendInput` (`KEYEVENTF_UNICODE` UTF-16 surrogates) or macOS `CGEventKeyboardSetUnicodeString` for short strings (`<= 64` chars) in apps that block paste (e.g. certain password/remote-desktop prompts), strictly opt-in.

#### Subsystem 4: Active-App Detection
| Platform | API | Permissions Needed | Extracted Metadata |
| --- | --- | --- | --- |
| **macOS** | `NSWorkspace.sharedWorkspace.frontmostApplication` (+ optional `AXUIElement` `kAXTitleAttribute` if Accessibility already granted) | **Zero** for app ID/name/PID; Accessibility only for window title | `bundle_id` (`com.microsoft.VSCode`), `app_name`, `pid`, optional `window_title` |
| **Windows** | `GetForegroundWindow` → `GetWindowThreadProcessId` → `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` → `QueryFullProcessImageNameW` + `GetWindowTextW` | **Zero** (standard user) | `exe_name` (`Code.exe`), `app_name`, `pid`, `window_title`, `is_elevated` |
| **Linux (X11)** | `_NET_ACTIVE_WINDOW` on root → `WM_CLASS` + `_NET_WM_NAME` | **Zero** | `wm_class`, `app_name`, `pid`, `window_title` |
| **Linux (Wayland)** | Optional `zwlr_foreign_toplevel_manager_v1` / compositor IPC; degrades gracefully to empty/default profile | **Zero** | Best-effort `app_id` + `title` or `"unknown"` |

#### Subsystem 5: System Tray & Non-Activating Floating HUD
- **System Tray:** `NSStatusItem` (macOS monochrome template icon), `Shell_NotifyIconW` (Windows DPI-aware tray), D-Bus `StatusNotifierItem` / `libayatana-appindicator` (Linux). Supports live icon state swaps (`IDLE`, `LISTENING`, `PROCESSING`, `MEETING`, `ERROR`) and dynamic menu items.
- **Floating HUD Window (Non-Activating):**
  - **macOS:** `NSPanel` with `NSWindowStyleMaskNonactivatingPanel | NSWindowStyleMaskBorderless`, `level = NSFloatingWindowLevel` (or `NSStatusWindowLevel`), `collectionBehavior = CanJoinAllSpaces | FullScreenAuxiliary`, `ignoresMouseEvents` toggled dynamically (click-through when compact pill, interactive on hover).
  - **Windows:** Layered borderless window with `WS_EX_NOACTIVATE | WS_EX_TOPMOST | WS_EX_TOOLWINDOW` (+ `WS_EX_TRANSPARENT` when click-through).
  - **Linux:** Wayland `zwlr_layer_shell_v1` (`OVERLAY` layer, `keyboard_interactivity = NONE`) or X11 `_NET_WM_WINDOW_TYPE_DOCK` / `_NET_WM_STATE_ABOVE` + `_NET_WM_STATE_SKIP_TASKBAR` with `WM_HINTS.input = False`.

#### Subsystem 6: Privacy-Safe Permissions & Zero TCC Folder Scanning

**Strict Non-Negotiable Security & Privacy Invariants:**
1. **Zero macOS TCC Folder Probing:** The app and shim **must never** `stat`, `readdir`, `opendir`, or recursively scan `~/Desktop`, `~/Documents`, `~/Downloads`, `~/Movies`, `~/Music`, `~/Pictures`, `~/Library/Mail`, Contacts, Calendars, or Photos. All user files (audio/video import, transcript export) are accessed **exclusively** via user-initiated native file pickers (`NSOpenPanel` / `NSSavePanel` / XDG FileChooser / Win32 `IFileOpenDialog`) or explicit drag-and-drop.
2. **Strict App-Owned Storage Paths:**
   - **macOS:** `~/Library/Application Support/<AppID>/` (models, SQLite DB, config), `~/Library/Caches/<AppID>/` (partial downloads).
   - **Linux:** `$XDG_DATA_HOME/<app-slug>/`, `$XDG_CONFIG_HOME/<app-slug>/`, `$XDG_CACHE_HOME/<app-slug>/`.
   - **Windows:** `%LOCALAPPDATA%\<AppName>\` (models, cache), `%APPDATA%\<AppName>\` (config, DB).
3. **Zero Gatekeeper Weakening:** Never recommend or execute `xattr -cr`, `spctl --master-disable`, or unsigned ad-hoc workarounds. Ship Apple Developer ID signed + notarized binaries with Hardened Runtime and minimal entitlements (`com.apple.security.device.audio-input`, `com.apple.security.network.client` for model downloads only).
4. **Just-In-Time Permission Escalation:**
   - **On launch:** Request **zero** permissions automatically.
   - **Onboarding Step 1:** Request Microphone (`AVCaptureDevice.requestAccess` on macOS; verify capture on Windows/Linux).
   - **Onboarding Step 2 (Global Dictation):** Check `AXIsProcessTrusted()` / `CGPreflightListenEventAccess()` on macOS; explain clearly why Accessibility/Input Monitoring is needed and open exact System Settings deep links (`x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility`, `Privacy_ListenEvent`, `Privacy_Microphone`; Windows `ms-settings:privacy-microphone`). If denied, gracefully degrade to **Copy-to-Clipboard** mode instead of failing!
   - **On Meeting Start Only:** Request macOS Process Tap (`NSAudioCaptureUsageDescription`) or ScreenCaptureKit audio permission only when user clicks "Record Meeting".

### 3.3 Minimal C99 Platform Shim Surface (`include/platform_shim.h`)

Flat C ABI with opaque handles, POD structs, integer status codes, and caller-provided buffers (trivial to bind from Blood FFI):

```c
#ifndef PLATFORM_SHIM_H
#define PLATFORM_SHIM_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

typedef struct ps_ctx ps_ctx;

/* Status / result codes */
enum {
    PS_OK                    =  0,
    PS_ERR_INVALID_ARG       = -1,
    PS_ERR_PERMISSION_DENIED = -2,
    PS_ERR_DEVICE_UNAVAIL    = -3,
    PS_ERR_UNSUPPORTED       = -4,
    PS_ERR_INTERNAL          = -5,
    PS_INJECT_COPIED_ELEVATED = 1, /* Windows UIPI: copied to clipboard */
    PS_INJECT_COPIED_WAYLAND  = 2  /* Wayland policy: copied to clipboard */
};

/* Permission kinds & states */
enum { PS_PERM_MIC = 0, PS_PERM_ACCESSIBILITY = 1, PS_PERM_INPUT_MONITOR = 2, PS_PERM_SYSTEM_AUDIO = 3 };
enum { PS_PERM_UNKNOWN = 0, PS_PERM_GRANTED = 1, PS_PERM_DENIED = 2, PS_PERM_NOT_REQUIRED = 3 };

/* Hotkey trigger modes & events */
enum { PS_HK_HOLD = 0, PS_HK_TOGGLE = 1, PS_HK_DOUBLE_TAP = 2, PS_HK_HYBRID = 3 };
enum { PS_HK_EV_PRESSED = 1, PS_HK_EV_RELEASED = 2, PS_HK_EV_TOGGLE = 3, PS_HK_EV_CANCEL = 4 };
enum { PS_CONFLICT_NONE = 0, PS_CONFLICT_WARN = 1, PS_CONFLICT_BLOCKED = 2 };

/* Tray icon states */
enum { PS_TRAY_IDLE = 0, PS_TRAY_LISTENING = 1, PS_TRAY_PROCESSING = 2, PS_TRAY_MEETING = 3, PS_TRAY_ERROR = 4 };

typedef struct {
    uint32_t id;          /* action ID (dictate, cancel, meeting, studio, etc.) */
    uint32_t keycode;     /* cross-platform HID/USB usage code; 0 = modifier-only */
    uint32_t modifiers;   /* bitmask: L/R Ctrl, Alt/Opt, Shift, Meta/Cmd, Fn */
    uint8_t  mode;        /* PS_HK_* */
    uint16_t tap_ms;      /* double-tap / hybrid threshold (default 280) */
} ps_hotkey_spec;

typedef struct {
    uint32_t action_id;
    uint8_t  event_kind;  /* PS_HK_EV_* */
    uint64_t timestamp_ms;
} ps_hotkey_event;

typedef struct {
    float rms;            /* 0..1 */
    float peak;           /* 0..1 */
    float bands[16];      /* 16 normalized frequency bands for HUD waveform */
} ps_audio_levels;

/* Lifecycle & monotonic clock (also usable as tinyasr_session_new clock callback) */
ps_ctx  *ps_init(const char *app_id);
void     ps_shutdown(ps_ctx *ctx);
double   ps_monotonic_sec(void);
int32_t  ps_app_data_dir(ps_ctx *ctx, char *out, size_t out_len); /* zero TCC probing */
int32_t  ps_app_cache_dir(ps_ctx *ctx, char *out, size_t out_len);

/* Permissions (just-in-time, non-blocking query + explicit prompt/deep-link) */
int32_t  ps_perm_status(ps_ctx *ctx, int32_t perm_kind);
int32_t  ps_perm_request(ps_ctx *ctx, int32_t perm_kind);
int32_t  ps_perm_open_settings(ps_ctx *ctx, int32_t perm_kind);

/* Audio capture (outputs 16 kHz mono f32 [-1, 1] directly matching TinyASR) */
int32_t  ps_audio_list_devices_json(ps_ctx *ctx, char *out, size_t out_len);
int32_t  ps_audio_start_mic(ps_ctx *ctx, const char *device_id_or_null);
int32_t  ps_audio_stop_mic(ps_ctx *ctx);
size_t   ps_audio_read_mic(ps_ctx *ctx, float *pcm_out, size_t max_samples);
int32_t  ps_audio_get_levels(ps_ctx *ctx, ps_audio_levels *out);
int32_t  ps_audio_start_loopback(ps_ctx *ctx); /* meeting remote audio */
int32_t  ps_audio_stop_loopback(ps_ctx *ctx);
size_t   ps_audio_read_loopback(ps_ctx *ctx, float *pcm_out, size_t max_samples);

/* Global dynamic hotkeys & conflict check */
int32_t  ps_hotkey_set(ps_ctx *ctx, const ps_hotkey_spec *spec);
int32_t  ps_hotkey_clear(ps_ctx *ctx, uint32_t action_id);
int32_t  ps_hotkey_poll(ps_ctx *ctx, ps_hotkey_event *out); /* 1 if event dequeued, 0 if empty */
int32_t  ps_hotkey_check_conflict(ps_ctx *ctx, const ps_hotkey_spec *spec,
                                  char *reason_out, size_t reason_len); /* returns PS_CONFLICT_* */

/* Universal text injection & active-app context */
int32_t  ps_inject_text(ps_ctx *ctx, const char *utf8_text, uint32_t restore_delay_ms,
                        int32_t prefer_direct_ax, int32_t terminal_shift_paste);
int32_t  ps_active_app_json(ps_ctx *ctx, char *out, size_t out_len);

/* System tray & native file picker (zero folder scanning) */
int32_t  ps_tray_set_state(ps_ctx *ctx, int32_t tray_state, const char *tooltip_utf8);
int32_t  ps_tray_poll_command(ps_ctx *ctx, uint32_t *cmd_id_out);
int32_t  ps_dialog_open_audio_file(ps_ctx *ctx, char *path_out, size_t path_len);
int32_t  ps_dialog_save_file(ps_ctx *ctx, const char *default_name, char *path_out, size_t path_len);

#ifdef __cplusplus
}
#endif
#endif
```

---

## 4. Verification Summary & Engineering Risks

- **Verified Upstream Symbols:** All 25 `tinyasr_*` symbols (`include/tinyasr.h`, `src/ffi.rs`) and 13 native `tinylid_*` symbols (`include/tinylid.h`, `src/lid/ffi.rs`) verified directly against `dkaraush/tinyasr@c2e03f26442ab2e4b9e14c3919a85eede2f86d84`.
- **Verified Model Catalog:** All 41 files (`38 × *.tzf.gz` + `silero_vad.onnx.gz` + `tinylid.bin.gz` + `tinypar.tpar.gz`) verified with exact byte sizes and SHA-256 LFS OIDs from `https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/models`.
- **Key Integration Gotchas Captured Early:**
  1. `Cargo.toml` uses **Rust Edition 2024** (pin CI/dev Rust toolchain `>= 1.85`).
  2. Model files from HuggingFace are **gzipped**; TinyASR expects **uncompressed** bytes/files.
  3. TinyASR v10 rejects `NULL`/`""`/multi-language lists in `tinyasr_session_new` & `tinyasr_file_new` — always pass a single code (resolved via `tinylid_detect` when auto-detecting).
  4. JSON pointers returned by `tinyasr_session_push`/`finish` and `tinyasr_file_next` are overwritten on the next call — Blood FFI must copy immediately.
  5. `tinyasr_session_finish` with `tinypar` emits a `replace` event for transcripts `>= 300` chars; handle both `commit` and `replace` cleanly.
  6. Wayland global shortcuts & paste restrictions vary by compositor — XDG GlobalShortcuts Portal + clipboard-ready fallback + CLI socket ensures Linux works smoothly everywhere without root or `/dev/input` hacks.
