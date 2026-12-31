# Bloodhush Local Performance & Footprint Benchmarks

> **Measured Date:** `2026-12-31T10:36:50Z` | **Commit:** `c780ff1` | **Binary:** `bloodhush 1.0.0 (tinyasr API v10, blood 0.0.28)`  
> **Hardware:** `Apple M5 Max` (`Mac17,6`, `18` cores: `6P + 12E`, `48 GiB` RAM, `macOS 27.3.1` build `26C91`)
> **Reproduce:** `./scripts/benchmark.sh` — 100% locally measured, zero fabricated numbers.

## Headline Measured Results

- **Native Binary:** `out/bloodhush` = **`4,826,982 B`** (**`4.60 MiB`** / **`4.83 MB`**), **`0` non-system dylibs** (`otool -L` links Apple OS frameworks & `/usr/lib` only).
- **Full Core AI Stack (VAD + `en-ru-uk` + TinyLID + TinyPAR):** **`38.08 MiB`** (`39.93 MB`) `.gz` download / **`43.60 MiB`** (`45.71 MB`) unpacked on disk.
- **Cold Start & Idle RAM:** `--self-test` median **`5.83 ms`** (5 runs); `--ui-server` first HTTP 200 `state.getSnapshot` in **`52.6 ms`** at **`12.95 MiB`** idle RSS (fresh empty `HOME`), or **`51.7 ms`** / **`76.95 MiB`** idle RSS with `en-ru-uk` + VAD + TinyPAR autoloaded.
- **CPU-Only Offline Speed (CLI end-to-end incl. disk model load):** Short (`5.38s`) **`159 ms`** (`33.9×` RT, `93.0 MiB` peak RSS); Medium (`28.24s`) **`403 ms`** (`70.1×` RT, `117.5 MiB`); Long (`59.53s`, TinyPAR active -> `2` paragraphs) **`820 ms`** (`72.6×` RT, `125.4 MiB`) at `--beam 4`, or **`677 ms`** (**`88.0×` RT**) at `--beam 1`.
- **Aho-Corasick Context Biasing (`--context "TinyASR Zipformer WKWebView Blood"`):** WER drops from **`41.18%`** to **`5.88%`** (**`-35.30 pp`**, `85.7%` relative error reduction); compound technical-term recall jumps from **`0/3`** to **`3/3`** (`WKWebView`, `TinyASR`, `Zipformer` restored verbatim).

## 1. Hardware & Test Environment

| Property | Measured Value |
| --- | --- |
| Hardware Model (`sysctl hw.model`) | `Mac17,6` |
| CPU (`machdep.cpu.brand_string`) | `Apple M5 Max` (`arm64`) |
| Cores (`hw.ncpu` / `perflevel0` / `perflevel1`) | `18` total (`6` P-cores, `12` E-cores) |
| Unified Memory (`hw.memsize`) | `48.00 GiB` (`51,539,607,552 B`) |
| OS (`sw_vers`) | `macOS 27.3.1` (`26C91`) |
| Bloodhush Version & Commit | `bloodhush 1.0.0 (tinyasr API v10, blood 0.0.28)` (`c780ff1`) |

## 2. Binary, Library & Model Disk Footprint

### Binaries & Dynamic Dependencies (`otool -L`)

| Artifact | Exact Bytes | Binary MiB | Decimal MB | Total Linked Libs | Non-System Dylibs |
| --- | ---: | ---: | ---: | ---: | ---: |
| `out/bloodhush` (native executable) | `4,826,982` | `4.60` | `4.83` | `21` | **`0`** |
| `out/liblede_core.dylib` (Blood C ABI) | `267,663` | `0.26` | `0.27` | `1` | **`0`** |

### Model Disk Sizes (Catalog `.gz` Download vs. Unpacked on Disk)

| Model | Role | `.gz` Bytes | `.gz` MiB | Unpacked Bytes | Unpacked MiB | Unpacked MB |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `silero_vad.onnx` | Silero VAD (required voice activity detector) | `1,936,861` | `1.85` | `2,204,103` | `2.10` | `2.20` |
| `en-ru-uk.tzf` | English, Russian, Ukrainian INT4 Zipformer2 pack | `33,400,935` | `31.85` | `38,257,705` | `36.49` | `38.26` |
| `tinylid.bin` | TinyLID (78-language spoken language identification) | `3,877,996` | `3.70` | `4,443,098` | `4.24` | `4.44` |
| `tinypar.tpar` | TinyPAR (all-language auto-paragraph segmentation) | `714,826` | `0.68` | `809,036` | `0.77` | `0.81` |
| **Core Stack Total** (`silero_vad` + `en-ru-uk` + `tinylid` + `tinypar`) | Complete offline ASR + VAD + Auto-LID + Paragraphing | **`39,930,618`** | **`38.08`** | **`45,713,942`** | **`43.60`** | **`45.71`** |

## 3. Cold Startup & Idle Server Footprint

All `--ui-server` measurements use an isolated temporary `HOME` directory and terminate the server cleanly immediately after sampling `ps -o rss=` (500 ms settle).

| Benchmark | Runs | Median Wall | Min..Max Wall | Idle / Peak RSS (MiB) | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| `./out/bloodhush --self-test` | `5` | **`5.83 ms`** | `5.27..6.88 ms` | `7.03` (peak) | Full TinyASR v10 + shim + 41-pack catalog + `state.getSnapshot` |
| `./out/bloodhush --ui-server` (empty `HOME`) | `3` | **`52.61 ms`** | `49.90..53.14 ms` | **`12.95`** (`12.95..12.98`) | Time to first HTTP 200 `POST /rpc` `state.getSnapshot` (`94` langs), no models loaded |
| `./out/bloodhush --ui-server` (models autoloaded) | `3` | **`51.69 ms`** | `51.05..51.78 ms` | **`76.95`** (`76.88..77.03`) | Same HTTP 200 check with `en-ru-uk` + Silero VAD + TinyPAR resident in RAM |

## 4. Bloodhush Offline Transcription Speed, Peak RSS & WER

> **Important Measurement Note:** Every CLI `--transcribe` invocation is a fresh process that **includes disk/page-cache model load + Silero VAD + Zipformer inference + optional TinyPAR/TinyLID + teardown** (`1` untimed warmup + `3` measured runs). Peak RSS is exact `/usr/bin/time -l` `maximum resident set size` (`bytes / 1,048,576`).

| Scenario | Audio | Median Wall | Min..Max Wall | RTF | Speed (`× RT`) | Peak RSS | Peak Footprint | WER | Word Acc | Notes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `short_beam4` | `5.38s` | **`158.8 ms`** | `156.9..160.3 ms` | `0.0295` | **`33.9×`** | `93.0 MiB` | `86.1 MiB` | `0.00%` | `100.00%` | default P-cores |
| `short_beam1` | `5.38s` | **`143.2 ms`** | `140.8..146.3 ms` | `0.0266` | **`37.6×`** | `90.5 MiB` | `83.6 MiB` | `0.00%` | `100.00%` | default P-cores |
| `short_lang_auto` | `5.38s` | **`181.6 ms`** | `180.9..183.1 ms` | `0.0338` | **`29.6×`** | `102.0 MiB` | `95.0 MiB` | `0.00%` | `100.00%` | TinyLID: `en` (62%) |
| `medium_beam4` | `28.24s` | **`402.6 ms`** | `398.3..406.6 ms` | `0.0143` | **`70.1×`** | `117.5 MiB` | `110.4 MiB` | `2.78%` | `97.22%` | default P-cores |
| `medium_beam1` | `28.24s` | **`304.2 ms`** | `302.8..318.4 ms` | `0.0108` | **`92.8×`** | `113.0 MiB` | `105.9 MiB` | `2.78%` | `97.22%` | default P-cores |
| `medium_lang_auto` | `28.24s` | **`480.3 ms`** | `469.1..494.7 ms` | `0.0170` | **`58.8×`** | `124.6 MiB` | `117.2 MiB` | `2.78%` | `97.22%` | TinyLID: `en` (87%) |
| `long_beam4_tinypar` | `59.53s` | **`819.6 ms`** | `811.8..830.1 ms` | `0.0138` | **`72.6×`** | `125.4 MiB` | `118.1 MiB` | `0.67%` | `99.33%` | 2 para, 999 chars |
| `long_beam4_nopara` | `59.53s` | **`813.1 ms`** | `800.5..821.2 ms` | `0.0137` | **`73.2×`** | `119.0 MiB` | `111.7 MiB` | `0.67%` | `99.33%` | 1 para, 998 chars |
| `long_beam1_tinypar` | `59.53s` | **`676.6 ms`** | `671.3..681.4 ms` | `0.0114` | **`88.0×`** | `128.0 MiB` | `120.7 MiB` | `0.67%` | `99.33%` | 3 para, 1000 chars |
| `long_lang_auto` | `59.53s` | **`890.2 ms`** | `886.7..898.1 ms` | `0.0149` | **`66.9×`** | `135.2 MiB` | `127.7 MiB` | `0.67%` | `99.33%` | TinyLID: `en` (88%); 2 para, 999 chars |
| `long_low_cpu` | `59.53s` | **`1377.0 ms`** | `1372.4..1418.1 ms` | `0.0231` | **`43.2×`** | `110.1 MiB` | `103.1 MiB` | `0.67%` | `99.33%` | 3 para, 1000 chars; 1-thread greedy |
| `context_tech_baseline` | `7.33s` | **`185.9 ms`** | `182.8..205.8 ms` | `0.0254` | **`39.4×`** | `96.7 MiB` | `89.8 MiB` | `41.18%` | `58.82%` | no `--context` |
| `context_tech_biased` | `7.33s` | **`201.2 ms`** | `185.6..237.6 ms` | `0.0274` | **`36.4×`** | `95.9 MiB` | `88.9 MiB` | `5.88%` | `94.12%` | `--context` active |

### Derived Component & Steady-State Notes

- **Marginal inference throughput (excluding fixed CLI model-load overhead):** Comparing `long` (`59.53s`) vs `short` (`5.38s`) yields **`~81.9×` realtime** at `--beam 4` and **`~101.5×` realtime** at `--beam 1` on CPU.
- **TinyPAR overhead (`long.wav`, `999` chars >= 300 threshold):** Segments `1` raw wall of text (`--no-para`) into **`2` natural paragraphs** for **`+6.5 ms`** median wall-time and **`+6.37 MiB`** peak RSS.
- **TinyLID overhead (`--lang auto`):** Adds **`+22.8 ms`** on `short.wav` (`en` @ `62%`) and **`+70.6 ms`** on `long.wav` (`en` @ `88%`).

## 5. Aho-Corasick Context Biasing A/B (`context_tech.wav`)

- **Audio:** `context_tech.wav` (`7.33s`, `17` words)
- **Context Flag:** `--context "TinyASR Zipformer WKWebView Blood"` (default `--context-score 1.3`)
- **Reference:** `We built our desktop dictation tool in Blood using WKWebView and TinyASR with a quantized Zipformer transducer.`
- **Baseline (no `--context`):** `We built our desktop dictation tool in blood using WKWe view and tiny ASR with the quantized zip former transducer.`
- **Biased (`--context`):** `We built our desktop dictation tool in blood using WKWebView and TinyASR with the quantized Zipformer transducer.`

| Metric | Baseline (No `--context`) | With `--context` | Delta |
| --- | ---: | ---: | ---: |
| Normalized WER | `41.18%` (7/17 edits) | **`5.88%`** (1/17 edits) | **`-35.30 pp`** (`-85.7%` rel.) |
| Compound Tech Terms (`WKWebView`, `TinyASR`, `Zipformer`) | `0/3` | **`3/3`** | `+3` |
| Exact Case-Sensitive Target Terms (`+ Blood`) | `0/4` | **`3/4`** | `+3` |
| Median Wall-Clock | `185.9 ms` | `201.2 ms` | `+15.3 ms` |

## 6. Same-Hardware Local STT Alternatives Audit

Checked local PATH without installing any new packages (`command -v whisper-cli whisper-cpp whisper mlx_whisper faster-whisper`):

| Tool | Installed Locally? | Status / Local Models Found |
| --- | --- | --- |
| `whisper-cli` | **Yes** (`/opt/homebrew/bin/whisper-cli`) | `whisper.cpp version: 1.9.6` — no local `ggml-*.bin` found |
| `whisper-cpp` | No | Not installed locally |
| `whisper` | **Yes** (`/opt/homebrew/bin/whisper`) | CLI present, zero local .pt models in ~/.cache/whisper (skipped to avoid downloading packages/weights). |
| `mlx_whisper` | No | Not installed locally |
| `faster-whisper` | No | Not installed locally |

## 7. Exact Reproduction Commands

```bash
# Full reproducible suite (generates WAV fixtures & downloads TinyASR core models if absent)
./scripts/benchmark.sh

# Reuse existing models & WAV fixtures explicitly
./scripts/benchmark.sh --model-dir /path/to/models --audio-dir /path/to/audio

# Validate outputs
bash -n scripts/benchmark.sh
python3 -c 'import json; json.load(open("docs/benchmarks/results.json"))'
```
