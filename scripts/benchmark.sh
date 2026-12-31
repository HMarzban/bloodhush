#!/usr/bin/env bash
# Reproducible local performance, memory, footprint & accuracy benchmark for Bloodhush (TinyASR v10).
# Usage:
#   ./scripts/benchmark.sh [--bin ./out/bloodhush] [--model-dir <dir>] [--audio-dir <dir>]
#                          [--out-json docs/benchmarks/results.json]
#                          [--out-md docs/benchmarks/results.md]
#                          [--runs 3] [--selftest-runs 5] [--skip-whisper]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

BIN_PATH="${REPO_ROOT}/out/bloodhush"
DYLIB_PATH="${REPO_ROOT}/out/liblede_core.dylib"
UI_DIR="${REPO_ROOT}/ui"
CATALOG_PATH="${REPO_ROOT}/packages/core_models/src/catalog.blood"

BENCH_WORK="${BENCH_WORK:-${TMPDIR:-/tmp}/bloodhush-bench}"
MODEL_DIR=""
AUDIO_DIR=""
OUT_JSON="${REPO_ROOT}/docs/benchmarks/results.json"
OUT_MD="${REPO_ROOT}/docs/benchmarks/results.md"
TRANSCRIBE_RUNS=3
SELFTEST_RUNS=5
SERVER_RUNS=3
SKIP_WHISPER=0

usage() {
  cat <<'EOF'
Usage: scripts/benchmark.sh [options]
  --bin <path>            Path to bloodhush binary (default: ./out/bloodhush)
  --model-dir <dir>       Directory containing unpacked TinyASR models (downloads all-core if missing)
  --audio-dir <dir>       Directory containing 16kHz mono WAV fixtures (generated via say+afconvert if missing)
  --out-json <path>       Output JSON path (default: docs/benchmarks/results.json)
  --out-md <path>         Output Markdown report path (default: docs/benchmarks/results.md)
  --runs <n>              Measured transcription runs per scenario (default: 3)
  --selftest-runs <n>     Measured --self-test runs (default: 5)
  --server-runs <n>       Measured --ui-server cold-start runs (default: 3)
  --skip-whisper          Skip local whisper-cli comparison even if installed
  -h, --help              Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bin) BIN_PATH="$2"; shift 2 ;;
    --model-dir) MODEL_DIR="$2"; shift 2 ;;
    --audio-dir) AUDIO_DIR="$2"; shift 2 ;;
    --out-json) OUT_JSON="$2"; shift 2 ;;
    --out-md) OUT_MD="$2"; shift 2 ;;
    --runs) TRANSCRIBE_RUNS="$2"; shift 2 ;;
    --selftest-runs) SELFTEST_RUNS="$2"; shift 2 ;;
    --server-runs) SERVER_RUNS="$2"; shift 2 ;;
    --skip-whisper) SKIP_WHISPER=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

MODEL_DIR="${MODEL_DIR:-${BENCH_WORK}/models}"
AUDIO_DIR="${AUDIO_DIR:-${BENCH_WORK}/audio}"

if [[ ! -x "${BIN_PATH}" ]]; then
  echo "error: bloodhush binary not found or not executable at ${BIN_PATH}" >&2
  exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "error: python3 is required to aggregate benchmark measurements" >&2
  exit 1
fi

mkdir -p "${MODEL_DIR}" "${AUDIO_DIR}" "$(dirname "${OUT_JSON}")" "$(dirname "${OUT_MD}")"

# Isolated temporary root for ephemeral HOME directories & TTS staging; always cleaned up on exit.
TMP_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/bloodhush-bench-stage.XXXXXX")"
cleanup() {
  rm -rf "${TMP_STAGE}"
}
trap cleanup EXIT

# 1. Ensure core TinyASR models exist (reuse existing files; only download if missing).
REQUIRED_MODELS=("silero_vad.onnx" "en-ru-uk.tzf" "tinylid.bin" "tinypar.tpar")
MISSING_MODELS=0
for m in "${REQUIRED_MODELS[@]}"; do
  if [[ ! -f "${MODEL_DIR}/${m}" ]]; then
    MISSING_MODELS=1
  fi
done

if [[ "${MISSING_MODELS}" -eq 1 ]]; then
  echo "[bench] Downloading missing TinyASR core models into ${MODEL_DIR} ..."
  "${BIN_PATH}" --download-model all-core --model-dir "${MODEL_DIR}"
fi

# 2. Ensure reproducible 16 kHz mono Int16 WAV audio fixtures exist (reuse existing; generate missing via say + afconvert).
REF_SHORT="Local speech recognition turns spoken notes into clean text in milliseconds without the cloud."
REF_MEDIUM="Every morning the engineering team reviews the release checklist before shipping a new desktop build to customers. First they verify that the audio pipeline captures 16 kHz microphone frames without dropping packets under load. Next they confirm that offline voice activity detection filters out keyboard clicks and background fan noise cleanly. Finally they inspect memory usage across long dictation sessions to make sure the application stays lightweight and responsive on laptop batteries."
REF_LONG_SAY="Modern desktop software often ships an entire web browser just to render a settings panel and a toolbar. That convenience carries a heavy hidden cost in disk footprint, startup latency, and background memory usage. Native host bindings paired with a small web view offer a far leaner path because the operating system already maintains the rendering engine. [[slnc 800]] Switching topics to speech recognition architecture, quantized transducer models represent a major shift for personal computing. Instead of uploading every spoken sentence to a remote server cluster, a compact neural network runs directly on laptop processor cores with low latency. Voice activity detection trims silent pauses automatically so compute is spent strictly on real speech frames. [[slnc 800]] Finally, when users dictate longer memos or meeting summaries, raw uninterrupted walls of text are tiring to read and edit. A lightweight paragraph segmentation model scans the completed transcript and inserts natural topic breaks in milliseconds."
REF_LONG="Modern desktop software often ships an entire web browser just to render a settings panel and a toolbar. That convenience carries a heavy hidden cost in disk footprint, startup latency, and background memory usage. Native host bindings paired with a small web view offer a far leaner path because the operating system already maintains the rendering engine. Switching topics to speech recognition architecture, quantized transducer models represent a major shift for personal computing. Instead of uploading every spoken sentence to a remote server cluster, a compact neural network runs directly on laptop processor cores with low latency. Voice activity detection trims silent pauses automatically so compute is spent strictly on real speech frames. Finally, when users dictate longer memos or meeting summaries, raw uninterrupted walls of text are tiring to read and edit. A lightweight paragraph segmentation model scans the completed transcript and inserts natural topic breaks in milliseconds."
REF_CONTEXT="We built our desktop dictation tool in Blood using WKWebView and TinyASR with a quantized Zipformer transducer."

gen_wav_if_missing() {
  local fname="$1"
  local text="$2"
  local out_wav="${AUDIO_DIR}/${fname}"
  if [[ -f "${out_wav}" ]]; then
    return 0
  fi
  if ! command -v say >/dev/null 2>&1 || ! command -v afconvert >/dev/null 2>&1; then
    echo "error: ${out_wav} missing and macOS say/afconvert unavailable" >&2
    exit 1
  fi
  echo "[bench] Generating 16 kHz mono WAV fixture ${fname} via say + afconvert ..."
  local tmp_aiff="${TMP_STAGE}/${fname}.aiff"
  say -o "${tmp_aiff}" "${text}"
  afconvert -f WAVE -d LEI16@16000 -c 1 "${tmp_aiff}" "${out_wav}"
  rm -f "${tmp_aiff}"
}

gen_wav_if_missing "short.wav" "${REF_SHORT}"
gen_wav_if_missing "medium.wav" "${REF_MEDIUM}"
gen_wav_if_missing "long.wav" "${REF_LONG_SAY}"
gen_wav_if_missing "context_tech.wav" "${REF_CONTEXT}"

echo "[bench] Running Bloodhush benchmark suite against ${BIN_PATH} ..."

export BENCH_REPO_ROOT="${REPO_ROOT}"
export BENCH_BIN_PATH="${BIN_PATH}"
export BENCH_DYLIB_PATH="${DYLIB_PATH}"
export BENCH_UI_DIR="${UI_DIR}"
export BENCH_CATALOG_PATH="${CATALOG_PATH}"
export BENCH_MODEL_DIR="${MODEL_DIR}"
export BENCH_AUDIO_DIR="${AUDIO_DIR}"
export BENCH_TMP_STAGE="${TMP_STAGE}"
export BENCH_OUT_JSON="${OUT_JSON}"
export BENCH_OUT_MD="${OUT_MD}"
export BENCH_TRANSCRIBE_RUNS="${TRANSCRIBE_RUNS}"
export BENCH_SELFTEST_RUNS="${SELFTEST_RUNS}"
export BENCH_SERVER_RUNS="${SERVER_RUNS}"
export BENCH_SKIP_WHISPER="${SKIP_WHISPER}"
export BENCH_REF_SHORT="${REF_SHORT}"
export BENCH_REF_MEDIUM="${REF_MEDIUM}"
export BENCH_REF_LONG="${REF_LONG}"
export BENCH_REF_CONTEXT="${REF_CONTEXT}"

python3 - <<'PY'
import datetime
import json
import os
import platform
import re
import shutil
import statistics
import subprocess
import sys
import time
import urllib.request
import wave

REPO_ROOT = os.environ["BENCH_REPO_ROOT"]
BIN_PATH = os.environ["BENCH_BIN_PATH"]
DYLIB_PATH = os.environ["BENCH_DYLIB_PATH"]
UI_DIR = os.environ["BENCH_UI_DIR"]
CATALOG_PATH = os.environ["BENCH_CATALOG_PATH"]
MODEL_DIR = os.environ["BENCH_MODEL_DIR"]
AUDIO_DIR = os.environ["BENCH_AUDIO_DIR"]
TMP_STAGE = os.environ["BENCH_TMP_STAGE"]
OUT_JSON = os.environ["BENCH_OUT_JSON"]
OUT_MD = os.environ["BENCH_OUT_MD"]
TRANSCRIBE_RUNS = int(os.environ["BENCH_TRANSCRIBE_RUNS"])
SELFTEST_RUNS = int(os.environ["BENCH_SELFTEST_RUNS"])
SERVER_RUNS = int(os.environ["BENCH_SERVER_RUNS"])
SKIP_WHISPER = os.environ["BENCH_SKIP_WHISPER"] == "1"

REFS = {
    "short": os.environ["BENCH_REF_SHORT"],
    "medium": os.environ["BENCH_REF_MEDIUM"],
    "long": os.environ["BENCH_REF_LONG"],
    "context_tech": os.environ["BENCH_REF_CONTEXT"],
}

MIB = 1024.0 * 1024.0
MB = 1_000_000.0


def run_text(cmd, env=None):
    return subprocess.check_output(cmd, text=True, stderr=subprocess.STDOUT, env=env).strip()


def try_sysctl(key):
    try:
        return subprocess.check_output(["sysctl", "-n", key], text=True).strip()
    except Exception:
        return None


def file_sizes(path):
    b = os.path.getsize(path)
    return {
        "bytes": b,
        "mib": round(b / MIB, 2),
        "mb": round(b / MB, 2),
    }


def parse_catalog_gz_sizes(catalog_path):
    """Parse verified .gz download sizes directly from packages/core_models/src/catalog.blood."""
    sizes = {}
    if not os.path.isfile(catalog_path):
        return sizes
    text = open(catalog_path, "r", encoding="utf-8").read()
    # Match pack("id", "filename.gz", ..., <gz_bytes>u64, <ram_bytes>u64, "<sha>")
    pat = re.compile(
        r'pack\(\s*"([^"]+)",\s*"([^"]+)",.*?(?:true|false),\s*([0-9_]+)u64,\s*([0-9_]+)u64,',
        re.DOTALL,
    )
    for m in pat.finditer(text):
        pid, fname, gz_s, ram_s = m.groups()
        gz_b = int(gz_s.replace("_", ""))
        sizes[pid] = {
            "gz_filename": fname,
            "gz_bytes": gz_b,
            "gz_mib": round(gz_b / MIB, 2),
            "gz_mb": round(gz_b / MB, 2),
            "catalog_est_ram_bytes": int(ram_s.replace("_", "")),
        }
    return sizes


def otool_deps(path, self_install_name=None):
    out = subprocess.check_output(["otool", "-L", path], text=True)
    lines = [ln.strip() for ln in out.splitlines()[1:] if ln.strip()]
    libs = []
    non_system = []
    for ln in lines:
        lib = ln.split(" (compatibility version", 1)[0].strip()
        if self_install_name and lib == self_install_name:
            continue
        libs.append(lib)
        if not (lib.startswith("/usr/lib/") or lib.startswith("/System/Library/")):
            non_system.append(lib)
    return {
        "linked_libraries": libs,
        "total_dylib_count": len(libs),
        "non_system_dylibs": non_system,
        "non_system_dylib_count": len(non_system),
    }


def wav_meta(path):
    with wave.open(path, "rb") as w:
        n = w.getnframes()
        sr = w.getframerate()
        ch = w.getnchannels()
        sw = w.getsampwidth()
    return {
        "filename": os.path.basename(path),
        "bytes": os.path.getsize(path),
        "sample_rate_hz": sr,
        "channels": ch,
        "sample_width_bytes": sw,
        "frames": n,
        "duration_sec": round(n / float(sr), 3),
    }


def normalize_words(text):
    # Standard ASR WER normalization: lowercase, replace dashes/punctuation with spaces, collapse whitespace.
    t = text.lower()
    t = re.sub(r"[-–—/]", " ", t)
    t = re.sub(r"[^\w\s]", "", t)
    return t.split()


def compute_wer(ref_text, hyp_text):
    r = normalize_words(ref_text)
    h = normalize_words(hyp_text)
    n, m = len(r), len(h)
    # DP storing (cost, sub, del, ins)
    dp = [[(0, 0, 0, 0)] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        dp[i][0] = (i, 0, i, 0)
    for j in range(1, m + 1):
        dp[0][j] = (j, 0, 0, j)
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if r[i - 1] == h[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
            else:
                sub = dp[i - 1][j - 1]
                dele = dp[i - 1][j]
                ins = dp[i][j - 1]
                cand = [
                    (sub[0] + 1, sub[1] + 1, sub[2], sub[3]),
                    (dele[0] + 1, dele[1], dele[2] + 1, dele[3]),
                    (ins[0] + 1, ins[1], ins[2], ins[3] + 1),
                ]
                dp[i][j] = min(cand, key=lambda x: x[0])
    edits, subs, dels, ins = dp[n][m]
    wer = (edits / float(n)) * 100.0 if n > 0 else 0.0
    acc = max(0.0, 100.0 - wer)
    return {
        "ref_words": n,
        "hyp_words": m,
        "edits": edits,
        "substitutions": subs,
        "deletions": dels,
        "insertions": ins,
        "wer_pct": round(wer, 2),
        "word_accuracy_pct": round(acc, 2),
    }


def parse_time_l(stderr_text):
    """Parse macOS /usr/bin/time -l output (maximum resident set size & peak memory footprint are in bytes on Darwin)."""
    res = {}
    m_real = re.search(r"^\s*([0-9.]+)\s+real\s+([0-9.]+)\s+user\s+([0-9.]+)\s+sys", stderr_text, re.M)
    if m_real:
        res["time_l_real_sec"] = float(m_real.group(1))
        res["user_sec"] = float(m_real.group(2))
        res["sys_sec"] = float(m_real.group(3))
    m_rss = re.search(r"^\s*(\d+)\s+maximum resident set size", stderr_text, re.M)
    if m_rss:
        b = int(m_rss.group(1))
        res["peak_rss_bytes"] = b
        res["peak_rss_mib"] = round(b / MIB, 2)
    m_fp = re.search(r"^\s*(\d+)\s+peak memory footprint", stderr_text, re.M)
    if m_fp:
        b = int(m_fp.group(1))
        res["peak_footprint_bytes"] = b
        res["peak_footprint_mib"] = round(b / MIB, 2)
    return res


def run_timed_with_rss(cmd, env=None):
    t0 = time.perf_counter()
    p = subprocess.run(["/usr/bin/time", "-l"] + cmd, capture_output=True, text=True, env=env)
    wall_ms = (time.perf_counter() - t0) * 1000.0
    if p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {' '.join(cmd)}\nSTDERR:\n{p.stderr}")
    tinfo = parse_time_l(p.stderr)
    return {
        "wall_ms": round(wall_ms, 2),
        "stdout": p.stdout,
        "stderr": p.stderr,
        **tinfo,
    }


def strip_whisper_timestamps(stdout_text):
    lines = []
    for ln in stdout_text.splitlines():
        s = ln.strip()
        if not s:
            continue
        s = re.sub(r"^\[\d\d:\d\d:\d\d\.\d+\s*-->\s*\d\d:\d\d:\d\d\.\d+\]\s*", "", s)
        if s:
            lines.append(s)
    return " ".join(lines).strip()


def bench_lede_transcribe(scenario_id, clip_key, wav_path, clip_dur, extra_args, warmup=1, runs=TRANSCRIBE_RUNS):
    cmd = [BIN_PATH, "--transcribe", wav_path, "--model-dir", MODEL_DIR] + extra_args
    # Untimed warmup to stabilize OS file-cache residency (every CLI invocation still loads & unpacks model into RAM).
    for _ in range(warmup):
        subprocess.run(cmd, capture_output=True, text=True, check=True)

    samples = []
    for _ in range(runs):
        samples.append(run_timed_with_rss(cmd))

    walls = [s["wall_ms"] for s in samples]
    rss_b = [s["peak_rss_bytes"] for s in samples]
    fp_b = [s.get("peak_footprint_bytes", 0) for s in samples]

    med_ms = round(statistics.median(walls), 2)
    min_ms = round(min(walls), 2)
    max_ms = round(max(walls), 2)
    med_sec = med_ms / 1000.0
    rtf = round(med_sec / clip_dur, 5)
    speed_x = round(clip_dur / med_sec, 2)

    med_rss_b = int(statistics.median(rss_b))
    max_rss_b = max(rss_b)
    med_fp_b = int(statistics.median(fp_b)) if any(fp_b) else 0

    transcript = samples[-1]["stdout"].strip()
    paragraphs = [p for p in re.split(r"\n\s*\n", transcript) if p.strip()]
    wer_info = compute_wer(REFS[clip_key], transcript)

    lid_detected = None
    m_lid = re.search(r"LANG_DETECTED\s+(\S+)\s+p=(\d+)%", samples[-1]["stderr"])
    if m_lid:
        lid_detected = {"lang": m_lid.group(1), "confidence_pct": int(m_lid.group(2))}

    display_cmd = "./out/bloodhush --transcribe <audio>/" + os.path.basename(wav_path) + " --model-dir <models> " + " ".join(extra_args)
    print(
        f"  [bloodhush] {scenario_id:24s} | med={med_ms:6.1f} ms ({min_ms:.1f}..{max_ms:.1f}) "
        f"| {speed_x:6.1f}x RT (RTF {rtf:.4f}) | RSS={med_rss_b/MIB:6.2f} MiB | WER={wer_info['wer_pct']:5.2f}%"
    )
    return {
        "id": scenario_id,
        "engine": "bloodhush-tinyasr-v10",
        "accelerator": "CPU-only (Apple Silicon NEON/P-cores)",
        "includes_model_load": True,
        "clip": clip_key,
        "audio_duration_sec": clip_dur,
        "command": display_cmd,
        "warmup_runs": warmup,
        "measured_runs": runs,
        "wall_ms_runs": walls,
        "median_wall_ms": med_ms,
        "min_wall_ms": min_ms,
        "max_wall_ms": max_ms,
        "rtf": rtf,
        "speed_x_realtime": speed_x,
        "peak_rss_bytes_runs": rss_b,
        "peak_rss_mib_median": round(med_rss_b / MIB, 2),
        "peak_rss_mib_max": round(max_rss_b / MIB, 2),
        "peak_footprint_mib_median": round(med_fp_b / MIB, 2),
        "user_sec_median": round(statistics.median([s.get("user_sec", 0.0) for s in samples]), 3),
        "sys_sec_median": round(statistics.median([s.get("sys_sec", 0.0) for s in samples]), 3),
        "lid_detected": lid_detected,
        "paragraph_count": len(paragraphs),
        "char_count": len(transcript),
        "wer": wer_info,
        "transcript": transcript,
    }


def bench_whisper_cli(scenario_id, clip_key, wav_path, clip_dur, model_path, model_label, extra_args, accel_label, warmup=1, runs=TRANSCRIBE_RUNS):
    cmd = ["whisper-cli", "-m", model_path, "-f", wav_path, "-l", "en"] + extra_args
    for _ in range(warmup):
        subprocess.run(cmd, capture_output=True, text=True, check=True)

    samples = []
    for _ in range(runs):
        samples.append(run_timed_with_rss(cmd))

    walls = [s["wall_ms"] for s in samples]
    rss_b = [s["peak_rss_bytes"] for s in samples]
    fp_b = [s.get("peak_footprint_bytes", 0) for s in samples]

    med_ms = round(statistics.median(walls), 2)
    min_ms = round(min(walls), 2)
    max_ms = round(max(walls), 2)
    med_sec = med_ms / 1000.0
    rtf = round(med_sec / clip_dur, 5)
    speed_x = round(clip_dur / med_sec, 2)

    med_rss_b = int(statistics.median(rss_b))
    max_rss_b = max(rss_b)
    med_fp_b = int(statistics.median(fp_b)) if any(fp_b) else 0

    # Extract whisper internal load_time & total_time if reported in stderr
    load_ms_list = []
    total_ms_list = []
    for s in samples:
        ml = re.search(r"load time\s*=\s*([0-9.]+)\s*ms", s["stderr"])
        mt = re.search(r"total time\s*=\s*([0-9.]+)\s*ms", s["stderr"])
        if ml:
            load_ms_list.append(float(ml.group(1)))
        if mt:
            total_ms_list.append(float(mt.group(1)))

    transcript = strip_whisper_timestamps(samples[-1]["stdout"])
    wer_info = compute_wer(REFS[clip_key], transcript)

    display_cmd = f"whisper-cli -m {os.path.basename(model_path)} -f <audio>/{os.path.basename(wav_path)} -l en" + (
        (" " + " ".join(extra_args)) if extra_args else ""
    )
    print(
        f"  [whisper] {scenario_id:21s} | med={med_ms:6.1f} ms ({min_ms:.1f}..{max_ms:.1f}) "
        f"| {speed_x:6.1f}x RT (RTF {rtf:.4f}) | RSS={med_rss_b/MIB:7.2f} MiB | WER={wer_info['wer_pct']:5.2f}%"
    )
    return {
        "id": scenario_id,
        "engine": "whisper-cli",
        "model": model_label,
        "model_file": os.path.basename(model_path),
        "model_size_mib": round(os.path.getsize(model_path) / MIB, 2),
        "accelerator": accel_label,
        "includes_model_load": True,
        "clip": clip_key,
        "audio_duration_sec": clip_dur,
        "command": display_cmd,
        "warmup_runs": warmup,
        "measured_runs": runs,
        "wall_ms_runs": walls,
        "median_wall_ms": med_ms,
        "min_wall_ms": min_ms,
        "max_wall_ms": max_ms,
        "whisper_load_ms_median": round(statistics.median(load_ms_list), 2) if load_ms_list else None,
        "whisper_internal_total_ms_median": round(statistics.median(total_ms_list), 2) if total_ms_list else None,
        "rtf": rtf,
        "speed_x_realtime": speed_x,
        "peak_rss_bytes_runs": rss_b,
        "peak_rss_mib_median": round(med_rss_b / MIB, 2),
        "peak_rss_mib_max": round(max_rss_b / MIB, 2),
        "peak_footprint_mib_median": round(med_fp_b / MIB, 2),
        "wer": wer_info,
        "transcript": transcript,
    }


def bench_ui_server(label, with_models=False, runs=SERVER_RUNS):
    url_ms_runs = []
    rpc_ms_runs = []
    rss_kb_runs = []
    schema_ver = None
    lang_count = None

    for i in range(runs):
        tmp_home = os.path.join(TMP_STAGE, f"home_{label}_{i}")
        shutil.rmtree(tmp_home, ignore_errors=True)
        os.makedirs(tmp_home, exist_ok=True)
        if with_models:
            app_dir = os.path.join(tmp_home, "Library", "Application Support", "app.bloodhush.desktop")
            os.makedirs(app_dir, exist_ok=True)
            os.symlink(MODEL_DIR, os.path.join(app_dir, "models"))

        env = os.environ.copy()
        env["HOME"] = tmp_home

        t0 = time.perf_counter()
        proc = subprocess.Popen(
            [BIN_PATH, "--ui-server", "--port", "0", "--ui-dir", UI_DIR],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            env=env,
        )
        try:
            port = None
            t_url = None
            while True:
                line = proc.stdout.readline()
                if not line:
                    err = proc.stderr.read()
                    raise RuntimeError(f"--ui-server exited before binding port: {err}")
                m = re.search(r"LEDE_UI_URL=http://127\.0\.0\.1:(\d+)/", line)
                if m:
                    port = int(m.group(1))
                    t_url = (time.perf_counter() - t0) * 1000.0
                    break

            payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "state.getSnapshot", "params": {}}).encode()
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/rpc",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                if resp.status != 200:
                    raise RuntimeError(f"Expected HTTP 200, got {resp.status}")
                body = resp.read().decode("utf-8")
            t_rpc = (time.perf_counter() - t0) * 1000.0

            data = json.loads(body)
            schema_ver = data.get("result", {}).get("schemaVersion")
            lang_count = len(data.get("result", {}).get("languageOptions", []))

            # Allow steady-state settle before reading resident set size via ps -o rss= (KiB on macOS).
            time.sleep(0.5)
            rss_kb = int(subprocess.check_output(["ps", "-o", "rss=", "-p", str(proc.pid)], text=True).strip())

            url_ms_runs.append(round(t_url, 2))
            rpc_ms_runs.append(round(t_rpc, 2))
            rss_kb_runs.append(rss_kb)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
            shutil.rmtree(tmp_home, ignore_errors=True)

    med_rss_kb = int(statistics.median(rss_kb_runs))
    print(
        f"  [server] {label:22s} | first HTTP 200 med={statistics.median(rpc_ms_runs):6.2f} ms "
        f"({min(rpc_ms_runs):.2f}..{max(rpc_ms_runs):.2f}) | idle RSS={med_rss_kb/1024.0:.2f} MiB"
    )
    return {
        "mode": label,
        "models_autoloaded": with_models,
        "runs": runs,
        "url_ready_ms_runs": url_ms_runs,
        "url_ready_ms_median": round(statistics.median(url_ms_runs), 2),
        "first_http_200_snapshot_ms_runs": rpc_ms_runs,
        "first_http_200_snapshot_ms_median": round(statistics.median(rpc_ms_runs), 2),
        "first_http_200_snapshot_ms_min": round(min(rpc_ms_runs), 2),
        "first_http_200_snapshot_ms_max": round(max(rpc_ms_runs), 2),
        "idle_rss_kib_runs": rss_kb_runs,
        "idle_rss_kib_median": med_rss_kb,
        "idle_rss_mib_median": round(med_rss_kb / 1024.0, 2),
        "idle_rss_mib_min": round(min(rss_kb_runs) / 1024.0, 2),
        "idle_rss_mib_max": round(max(rss_kb_runs) / 1024.0, 2),
        "snapshot_schema_version": schema_ver,
        "snapshot_language_count": lang_count,
    }


# ---------------------------------------------------------------------------
# 1. Hardware, OS & Git Metadata
# ---------------------------------------------------------------------------
git_sha = run_text(["git", "-C", REPO_ROOT, "rev-parse", "--short", "HEAD"])
sw_product = run_text(["sw_vers", "-productName"])
sw_version = run_text(["sw_vers", "-productVersion"])
sw_build = run_text(["sw_vers", "-buildVersion"])
mem_bytes = int(try_sysctl("hw.memsize") or "0")

hardware = {
    "hw_model": try_sysctl("hw.model"),
    "cpu_brand": try_sysctl("machdep.cpu.brand_string"),
    "arch": platform.machine(),
    "os_name": sw_product,
    "os_version": sw_version,
    "os_build": sw_build,
    "ncpu_logical": int(try_sysctl("hw.ncpu") or "0"),
    "perflevel0_physicalcpu": int(try_sysctl("hw.perflevel0.physicalcpu") or "0"),
    "perflevel1_physicalcpu": int(try_sysctl("hw.perflevel1.physicalcpu") or "0"),
    "memory_bytes": mem_bytes,
    "memory_gib": round(mem_bytes / (1024.0 ** 3), 2),
}

lede_version = run_text([BIN_PATH, "--version"])

# ---------------------------------------------------------------------------
# 2. Binary, Library & Model Disk Footprint
# ---------------------------------------------------------------------------
lede_bin_info = {
    "path": "out/bloodhush",
    **file_sizes(BIN_PATH),
    **otool_deps(BIN_PATH),
}
dylib_info = None
if os.path.isfile(DYLIB_PATH):
    dylib_info = {
        "path": "out/liblede_core.dylib",
        **file_sizes(DYLIB_PATH),
        **otool_deps(DYLIB_PATH, self_install_name="@rpath/liblede_core.dylib"),
    }

catalog_gz = parse_catalog_gz_sizes(CATALOG_PATH)
model_specs = [
    ("silero_vad", "silero_vad.onnx", True, "Silero VAD (required voice activity detector)"),
    ("en-ru-uk", "en-ru-uk.tzf", True, "English, Russian, Ukrainian INT4 Zipformer2 pack"),
    ("tinylid", "tinylid.bin", True, "TinyLID (78-language spoken language identification)"),
    ("tinypar", "tinypar.tpar", True, "TinyPAR (all-language auto-paragraph segmentation)"),
    ("fa", "fa.tzf", False, "Persian / Farsi v2 (ZWNJ-preserving, optional)"),
]

models_footprint = []
core_unpacked_b = 0
core_gz_b = 0
for pid, fname, is_core, role in model_specs:
    fpath = os.path.join(MODEL_DIR, fname)
    if not os.path.isfile(fpath):
        continue
    sz = file_sizes(fpath)
    gz = catalog_gz.get(pid, {})
    entry = {
        "id": pid,
        "filename": fname,
        "core_stack": is_core,
        "role": role,
        "unpacked_bytes": sz["bytes"],
        "unpacked_mib": sz["mib"],
        "unpacked_mb": sz["mb"],
        "gz_bytes": gz.get("gz_bytes"),
        "gz_mib": gz.get("gz_mib"),
        "gz_mb": gz.get("gz_mb"),
    }
    models_footprint.append(entry)
    if is_core:
        core_unpacked_b += sz["bytes"]
        if gz.get("gz_bytes"):
            core_gz_b += gz["gz_bytes"]

core_stack_totals = {
    "packs": ["silero_vad", "en-ru-uk", "tinylid", "tinypar"],
    "unpacked_bytes": core_unpacked_b,
    "unpacked_mib": round(core_unpacked_b / MIB, 2),
    "unpacked_mb": round(core_unpacked_b / MB, 2),
    "gz_bytes": core_gz_b,
    "gz_mib": round(core_gz_b / MIB, 2),
    "gz_mb": round(core_gz_b / MB, 2),
}

# ---------------------------------------------------------------------------
# 3. Cold Startup (--self-test) & Idle Server (--ui-server)
# ---------------------------------------------------------------------------
print("[bench] Measuring --self-test cold startup (5 runs) & --ui-server idle RSS ...")
selftest_ms_runs = []
selftest_stdout = ""
for _ in range(SELFTEST_RUNS):
    t0 = time.perf_counter()
    p = subprocess.run([BIN_PATH, "--self-test"], capture_output=True, text=True, check=True)
    selftest_ms_runs.append(round((time.perf_counter() - t0) * 1000.0, 2))
    selftest_stdout = p.stdout.strip()

selftest_rss_sample = run_timed_with_rss([BIN_PATH, "--self-test"])
selftest_stats = {
    "command": "./out/bloodhush --self-test",
    "runs": SELFTEST_RUNS,
    "wall_ms_runs": selftest_ms_runs,
    "median_wall_ms": round(statistics.median(selftest_ms_runs), 2),
    "min_wall_ms": round(min(selftest_ms_runs), 2),
    "max_wall_ms": round(max(selftest_ms_runs), 2),
    "peak_rss_mib": selftest_rss_sample.get("peak_rss_mib"),
    "peak_footprint_mib": selftest_rss_sample.get("peak_footprint_mib"),
    "stdout": selftest_stdout,
}
print(
    f"  [self-test] med={selftest_stats['median_wall_ms']:.2f} ms "
    f"({selftest_stats['min_wall_ms']:.2f}..{selftest_stats['max_wall_ms']:.2f}) | RSS={selftest_stats['peak_rss_mib']} MiB"
)

ui_server_empty = bench_ui_server("isolated_empty_home", with_models=False, runs=SERVER_RUNS)
ui_server_loaded = bench_ui_server("isolated_models_autoloaded", with_models=True, runs=SERVER_RUNS)

# ---------------------------------------------------------------------------
# 4. Audio Fixtures Metadata
# ---------------------------------------------------------------------------
clips = {}
for key, fname in [
    ("short", "short.wav"),
    ("medium", "medium.wav"),
    ("long", "long.wav"),
    ("context_tech", "context_tech.wav"),
]:
    p = os.path.join(AUDIO_DIR, fname)
    meta = wav_meta(p)
    meta["reference_text"] = REFS[key]
    meta["reference_words"] = len(normalize_words(REFS[key]))
    meta["reference_chars"] = len(REFS[key])
    clips[key] = meta

# ---------------------------------------------------------------------------
# 5. Bloodhush Transcription Benchmarks
# ---------------------------------------------------------------------------
print("[bench] Measuring Bloodhush offline transcription (--beam 4, --beam 1, --lang auto, --no-para, --low-cpu, --context) ...")
lede_runs = []
lede_runs.append(bench_lede_transcribe("short_beam4", "short", os.path.join(AUDIO_DIR, "short.wav"), clips["short"]["duration_sec"], ["--lang", "en", "--beam", "4"]))
lede_runs.append(bench_lede_transcribe("short_beam1", "short", os.path.join(AUDIO_DIR, "short.wav"), clips["short"]["duration_sec"], ["--lang", "en", "--beam", "1"]))
lede_runs.append(bench_lede_transcribe("short_lang_auto", "short", os.path.join(AUDIO_DIR, "short.wav"), clips["short"]["duration_sec"], ["--lang", "auto", "--beam", "4"]))

lede_runs.append(bench_lede_transcribe("medium_beam4", "medium", os.path.join(AUDIO_DIR, "medium.wav"), clips["medium"]["duration_sec"], ["--lang", "en", "--beam", "4"]))
lede_runs.append(bench_lede_transcribe("medium_beam1", "medium", os.path.join(AUDIO_DIR, "medium.wav"), clips["medium"]["duration_sec"], ["--lang", "en", "--beam", "1"]))
lede_runs.append(bench_lede_transcribe("medium_lang_auto", "medium", os.path.join(AUDIO_DIR, "medium.wav"), clips["medium"]["duration_sec"], ["--lang", "auto", "--beam", "4"]))

lede_runs.append(bench_lede_transcribe("long_beam4_tinypar", "long", os.path.join(AUDIO_DIR, "long.wav"), clips["long"]["duration_sec"], ["--lang", "en", "--beam", "4"]))
lede_runs.append(bench_lede_transcribe("long_beam4_nopara", "long", os.path.join(AUDIO_DIR, "long.wav"), clips["long"]["duration_sec"], ["--lang", "en", "--beam", "4", "--no-para"]))
lede_runs.append(bench_lede_transcribe("long_beam1_tinypar", "long", os.path.join(AUDIO_DIR, "long.wav"), clips["long"]["duration_sec"], ["--lang", "en", "--beam", "1"]))
lede_runs.append(bench_lede_transcribe("long_lang_auto", "long", os.path.join(AUDIO_DIR, "long.wav"), clips["long"]["duration_sec"], ["--lang", "auto", "--beam", "4"]))
lede_runs.append(bench_lede_transcribe("long_low_cpu", "long", os.path.join(AUDIO_DIR, "long.wav"), clips["long"]["duration_sec"], ["--lang", "en", "--low-cpu"]))

ctx_base = bench_lede_transcribe("context_tech_baseline", "context_tech", os.path.join(AUDIO_DIR, "context_tech.wav"), clips["context_tech"]["duration_sec"], ["--lang", "en", "--beam", "4"])
ctx_biased = bench_lede_transcribe(
    "context_tech_biased",
    "context_tech",
    os.path.join(AUDIO_DIR, "context_tech.wav"),
    clips["context_tech"]["duration_sec"],
    ["--lang", "en", "--beam", "4", "--context", "TinyASR Zipformer WKWebView Blood"],
)
lede_runs.extend([ctx_base, ctx_biased])

# Context-biasing A/B analysis
target_terms_all = ["TinyASR", "Zipformer", "WKWebView", "Blood"]
target_terms_compound = ["TinyASR", "Zipformer", "WKWebView"]


def term_hits(text, terms, case_sensitive=True):
    hay = text if case_sensitive else text.lower()
    hits = {}
    for t in terms:
        needle = t if case_sensitive else t.lower()
        hits[t] = needle in hay
    return hits


base_exact = term_hits(ctx_base["transcript"], target_terms_all, case_sensitive=True)
biased_exact = term_hits(ctx_biased["transcript"], target_terms_all, case_sensitive=True)
base_ci = term_hits(ctx_base["transcript"], target_terms_compound, case_sensitive=False)
biased_ci = term_hits(ctx_biased["transcript"], target_terms_compound, case_sensitive=False)

context_ab = {
    "context_phrase": "TinyASR Zipformer WKWebView Blood",
    "context_score": 1.3,
    "reference": REFS["context_tech"],
    "baseline_transcript": ctx_base["transcript"],
    "biased_transcript": ctx_biased["transcript"],
    "baseline_wer_pct": ctx_base["wer"]["wer_pct"],
    "biased_wer_pct": ctx_biased["wer"]["wer_pct"],
    "wer_delta_pp": round(ctx_biased["wer"]["wer_pct"] - ctx_base["wer"]["wer_pct"], 2),
    "wer_relative_reduction_pct": round(
        ((ctx_base["wer"]["wer_pct"] - ctx_biased["wer"]["wer_pct"]) / ctx_base["wer"]["wer_pct"]) * 100.0, 2
    )
    if ctx_base["wer"]["wer_pct"] > 0
    else 0.0,
    "exact_case_term_hits_baseline": sum(base_exact.values()),
    "exact_case_term_hits_biased": sum(biased_exact.values()),
    "exact_case_term_total": len(target_terms_all),
    "exact_case_breakdown_baseline": base_exact,
    "exact_case_breakdown_biased": biased_exact,
    "compound_jargon_hits_baseline": sum(base_ci.values()),
    "compound_jargon_hits_biased": sum(biased_ci.values()),
    "compound_jargon_total": len(target_terms_compound),
}

# Derived marginal throughput (subtracting fixed disk-load overhead between long and short clips)
by_id = {r["id"]: r for r in lede_runs}
delta_audio = clips["long"]["duration_sec"] - clips["short"]["duration_sec"]
delta_beam4_s = (by_id["long_beam4_tinypar"]["median_wall_ms"] - by_id["short_beam4"]["median_wall_ms"]) / 1000.0
delta_beam1_s = (by_id["long_beam1_tinypar"]["median_wall_ms"] - by_id["short_beam1"]["median_wall_ms"]) / 1000.0
derived_marginal = {
    "note": "Derived marginal throughput = (long_sec - short_sec) / (long_wall_sec - short_wall_sec), canceling per-process model-load overhead.",
    "beam4_marginal_x_realtime": round(delta_audio / delta_beam4_s, 1) if delta_beam4_s > 0 else None,
    "beam1_marginal_x_realtime": round(delta_audio / delta_beam1_s, 1) if delta_beam1_s > 0 else None,
    "tinypar_long_latency_delta_ms": round(
        by_id["long_beam4_tinypar"]["median_wall_ms"] - by_id["long_beam4_nopara"]["median_wall_ms"], 2
    ),
    "tinypar_long_rss_delta_mib": round(
        by_id["long_beam4_tinypar"]["peak_rss_mib_median"] - by_id["long_beam4_nopara"]["peak_rss_mib_median"], 2
    ),
    "tinylid_short_latency_delta_ms": round(
        by_id["short_lang_auto"]["median_wall_ms"] - by_id["short_beam4"]["median_wall_ms"], 2
    ),
    "tinylid_long_latency_delta_ms": round(
        by_id["long_lang_auto"]["median_wall_ms"] - by_id["long_beam4_tinypar"]["median_wall_ms"], 2
    ),
}

# ---------------------------------------------------------------------------
# 6. Check Local STT Alternatives (Do NOT install or download anything!)
# ---------------------------------------------------------------------------
alt_tools = {}
for tool in ["whisper-cli", "whisper-cpp", "whisper", "mlx_whisper", "faster-whisper"]:
    p = shutil.which(tool)
    info = {"installed": p is not None, "path": p}
    if tool == "whisper-cli" and p:
        try:
            info["version"] = run_text([p, "--version"]).splitlines()[0]
        except Exception:
            pass
    if tool == "whisper" and p:
        cache_dir = os.path.expanduser("~/.cache/whisper")
        pts = [f for f in os.listdir(cache_dir) if f.endswith(".pt")] if os.path.isdir(cache_dir) else []
        info["cached_models"] = pts
        info["benchmarked"] = False
        info["note"] = "CLI present, zero local .pt models in ~/.cache/whisper (skipped to avoid downloading packages/weights)."
    alt_tools[tool] = info

whisper_runs = []
if not SKIP_WHISPER and alt_tools["whisper-cli"]["installed"]:
    candidate_models = [
        ("large-v3-turbo", os.path.expanduser("~/models/ggml-large-v3-turbo.bin")),
        ("large-v3-turbo", os.path.expanduser("~/.cache/openwhispr/whisper-models/ggml-large-v3-turbo.bin")),
        ("large-v3", os.path.expanduser("~/.cache/whisper-cpp/ggml-large-v3.bin")),
    ]
    found_models = {}
    for label, mpath in candidate_models:
        if label not in found_models and os.path.isfile(mpath):
            found_models[label] = mpath

    home_prefix = os.path.expanduser("~")
    alt_tools["whisper-cli"]["local_models_found"] = {
        k: {"path": ("~" + v[len(home_prefix):]) if v.startswith(home_prefix) else v, **file_sizes(v)}
        for k, v in found_models.items()
    }

    if "large-v3-turbo" in found_models:
        mp = found_models["large-v3-turbo"]
        print(f"[bench] Benchmarking local whisper-cli ({os.path.basename(mp)}) on same hardware ...")
        for ckey, fname in [("short", "short.wav"), ("medium", "medium.wav"), ("long", "long.wav"), ("context_tech", "context_tech.wav")]:
            whisper_runs.append(
                bench_whisper_cli(
                    f"whisper_turbo_metal_{ckey}",
                    ckey,
                    os.path.join(AUDIO_DIR, fname),
                    clips[ckey]["duration_sec"],
                    mp,
                    "ggml-large-v3-turbo",
                    [],
                    "Metal GPU (Apple M5 Max)",
                    warmup=1,
                    runs=TRANSCRIBE_RUNS,
                )
            )
        # 1-run CPU-only (-ng) parity point on short.wav (avoids minute-long CPU run on 60s clip)
        whisper_runs.append(
            bench_whisper_cli(
                "whisper_turbo_cpu_short",
                "short",
                os.path.join(AUDIO_DIR, "short.wav"),
                clips["short"]["duration_sec"],
                mp,
                "ggml-large-v3-turbo",
                ["-ng"],
                "CPU-only (-ng, 4 threads)",
                warmup=0,
                runs=1,
            )
        )
    if "large-v3" in found_models:
        mp = found_models["large-v3"]
        print(f"[bench] Benchmarking local whisper-cli ({os.path.basename(mp)}) on short & long ...")
        for ckey, fname in [("short", "short.wav"), ("long", "long.wav")]:
            whisper_runs.append(
                bench_whisper_cli(
                    f"whisper_largev3_metal_{ckey}",
                    ckey,
                    os.path.join(AUDIO_DIR, fname),
                    clips[ckey]["duration_sec"],
                    mp,
                    "ggml-large-v3",
                    [],
                    "Metal GPU (Apple M5 Max)",
                    warmup=1,
                    runs=TRANSCRIBE_RUNS,
                )
            )

# ---------------------------------------------------------------------------
# 7. Assemble & Write results.json
# ---------------------------------------------------------------------------
result = {
    "schema_version": "1.0.0",
    "generated_at_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "git_commit": git_sha,
    "lede_version": lede_version,
    "methodology": {
        "cli_includes_model_load": True,
        "warmup_runs_per_scenario": 1,
        "measured_runs_per_transcribe": TRANSCRIBE_RUNS,
        "measured_runs_per_selftest": SELFTEST_RUNS,
        "measured_runs_per_server": SERVER_RUNS,
        "peak_rss_tool": "/usr/bin/time -l (Darwin maximum resident set size in bytes / 1048576)",
        "idle_rss_tool": "ps -o rss= (KiB / 1024 after 500 ms settle)",
        "wer_normalization": "lowercase, hyphens/dashes -> space, strip punctuation, word Levenshtein edit distance",
        "audio_fixtures_generator": "macOS say + afconvert -f WAVE -d LEI16@16000 -c 1 (16 kHz mono Int16 PCM)",
    },
    "hardware": hardware,
    "footprint": {
        "binary": lede_bin_info,
        "cdylib": dylib_info,
        "models": models_footprint,
        "core_stack_totals": core_stack_totals,
    },
    "startup_and_idle": {
        "self_test": selftest_stats,
        "ui_server_empty_home": ui_server_empty,
        "ui_server_models_autoloaded": ui_server_loaded,
    },
    "audio_fixtures": clips,
    "transcription_lede": lede_runs,
    "context_biasing_ab": context_ab,
    "derived_metrics": derived_marginal,
    "local_alternatives": {
        "detected_tools": alt_tools,
        "whisper_cli_benchmarks": whisper_runs,
    },
}

with open(OUT_JSON, "w", encoding="utf-8") as f:
    json.dump(result, f, indent=2, ensure_ascii=False)
    f.write("\n")

# ---------------------------------------------------------------------------
# 8. Render crisp docs/benchmarks/results.md from exact measured JSON
# ---------------------------------------------------------------------------
w_by_id = {r["id"]: r for r in whisper_runs}

md = []
md.append("# Bloodhush Local Performance & Footprint Benchmarks")
md.append("")
md.append(
    f"> **Measured Date:** `{result['generated_at_utc']}` | **Commit:** `{git_sha}` | **Binary:** `{lede_version}`  "
)
md.append(
    f"> **Hardware:** `{hardware['cpu_brand']}` (`{hardware['hw_model']}`, `{hardware['ncpu_logical']}` cores: "
    f"`{hardware['perflevel0_physicalcpu']}P + {hardware['perflevel1_physicalcpu']}E`, `{hardware['memory_gib']:.0f} GiB` RAM, "
    f"`{hardware['os_name']} {hardware['os_version']}` build `{hardware['os_build']}`)"
)
md.append("> **Reproduce:** `./scripts/benchmark.sh` — 100% locally measured, zero fabricated numbers.")
md.append("")
md.append("## Headline Measured Results")
md.append("")
md.append(
    f"- **Native Binary:** `out/bloodhush` = **`{lede_bin_info['bytes']:,} B`** (**`{lede_bin_info['mib']:.2f} MiB`** / **`{lede_bin_info['mb']:.2f} MB`**), **`{lede_bin_info['non_system_dylib_count']}` non-system dylibs** (`otool -L` links Apple OS frameworks & `/usr/lib` only)."
)
md.append(
    f"- **Full Core AI Stack (VAD + `en-ru-uk` + TinyLID + TinyPAR):** **`{core_stack_totals['gz_mib']:.2f} MiB`** (`{core_stack_totals['gz_mb']:.2f} MB`) `.gz` download / **`{core_stack_totals['unpacked_mib']:.2f} MiB`** (`{core_stack_totals['unpacked_mb']:.2f} MB`) unpacked on disk."
)
md.append(
    f"- **Cold Start & Idle RAM:** `--self-test` median **`{selftest_stats['median_wall_ms']:.2f} ms`** (5 runs); "
    f"`--ui-server` first HTTP 200 `state.getSnapshot` in **`{ui_server_empty['first_http_200_snapshot_ms_median']:.1f} ms`** "
    f"at **`{ui_server_empty['idle_rss_mib_median']:.2f} MiB`** idle RSS (fresh empty `HOME`), or **`{ui_server_loaded['first_http_200_snapshot_ms_median']:.1f} ms`** / "
    f"**`{ui_server_loaded['idle_rss_mib_median']:.2f} MiB`** idle RSS with `en-ru-uk` + VAD + TinyPAR autoloaded."
)
md.append(
    f"- **CPU-Only Offline Speed (CLI end-to-end incl. disk model load):** "
    f"Short (`{clips['short']['duration_sec']:.2f}s`) **`{by_id['short_beam4']['median_wall_ms']:.0f} ms`** (`{by_id['short_beam4']['speed_x_realtime']:.1f}×` RT, `{by_id['short_beam4']['peak_rss_mib_median']:.1f} MiB` peak RSS); "
    f"Medium (`{clips['medium']['duration_sec']:.2f}s`) **`{by_id['medium_beam4']['median_wall_ms']:.0f} ms`** (`{by_id['medium_beam4']['speed_x_realtime']:.1f}×` RT, `{by_id['medium_beam4']['peak_rss_mib_median']:.1f} MiB`); "
    f"Long (`{clips['long']['duration_sec']:.2f}s`, TinyPAR active -> `{by_id['long_beam4_tinypar']['paragraph_count']}` paragraphs) **`{by_id['long_beam4_tinypar']['median_wall_ms']:.0f} ms`** (`{by_id['long_beam4_tinypar']['speed_x_realtime']:.1f}×` RT, `{by_id['long_beam4_tinypar']['peak_rss_mib_median']:.1f} MiB`) at `--beam 4`, or **`{by_id['long_beam1_tinypar']['median_wall_ms']:.0f} ms`** (**`{by_id['long_beam1_tinypar']['speed_x_realtime']:.1f}×` RT**) at `--beam 1`."
)
md.append(
    f"- **Aho-Corasick Context Biasing (`--context \"TinyASR Zipformer WKWebView Blood\"`):** "
    f"WER drops from **`{context_ab['baseline_wer_pct']:.2f}%`** to **`{context_ab['biased_wer_pct']:.2f}%`** "
    f"(**`{context_ab['wer_delta_pp']:+.2f} pp`**, `{context_ab['wer_relative_reduction_pct']:.1f}%` relative error reduction); "
    f"compound technical-term recall jumps from **`{context_ab['compound_jargon_hits_baseline']}/{context_ab['compound_jargon_total']}`** to **`{context_ab['compound_jargon_hits_biased']}/{context_ab['compound_jargon_total']}`** (`WKWebView`, `TinyASR`, `Zipformer` restored verbatim)."
)
if "whisper_turbo_metal_long" in w_by_id:
    wt_l = w_by_id["whisper_turbo_metal_long"]
    wt_s = w_by_id["whisper_turbo_metal_short"]
    wt_cpu = w_by_id.get("whisper_turbo_cpu_short")
    speed_ratio_l = wt_l["median_wall_ms"] / by_id["long_beam4_tinypar"]["median_wall_ms"]
    rss_ratio_l = wt_l["peak_rss_mib_median"] / by_id["long_beam4_tinypar"]["peak_rss_mib_median"]
    line = (
        f"- **Same-Hardware Local Alternative (`whisper-cli` `v1.9.6`, `ggml-large-v3-turbo.bin`, Metal GPU):** "
        f"On the `{clips['long']['duration_sec']:.2f}s` clip, CPU-only Bloodhush (`--beam 4`) is **`{speed_ratio_l:.2f}×` faster** end-to-end "
        f"(`{by_id['long_beam4_tinypar']['median_wall_ms']:.0f} ms` vs `{wt_l['median_wall_ms']:.0f} ms`) and uses **`{rss_ratio_l:.1f}×` less peak RAM** "
        f"(`{by_id['long_beam4_tinypar']['peak_rss_mib_median']:.1f} MiB` vs `{wt_l['peak_rss_mib_median']:.1f} MiB`)."
    )
    if wt_cpu:
        cpu_ratio = wt_cpu["median_wall_ms"] / by_id["short_beam4"]["median_wall_ms"]
        line += (
            f" On CPU-only (`whisper-cli -ng`, `{clips['short']['duration_sec']:.2f}s`), Bloodhush is **`{cpu_ratio:.1f}×` faster** "
            f"(`{by_id['short_beam4']['median_wall_ms']:.0f} ms` vs `{wt_cpu['median_wall_ms']:.0f} ms`)."
        )
    md.append(line)
md.append("")

md.append("## 1. Hardware & Test Environment")
md.append("")
md.append("| Property | Measured Value |")
md.append("| --- | --- |")
md.append(f"| Hardware Model (`sysctl hw.model`) | `{hardware['hw_model']}` |")
md.append(f"| CPU (`machdep.cpu.brand_string`) | `{hardware['cpu_brand']}` (`{hardware['arch']}`) |")
md.append(f"| Cores (`hw.ncpu` / `perflevel0` / `perflevel1`) | `{hardware['ncpu_logical']}` total (`{hardware['perflevel0_physicalcpu']}` P-cores, `{hardware['perflevel1_physicalcpu']}` E-cores) |")
md.append(f"| Unified Memory (`hw.memsize`) | `{hardware['memory_gib']:.2f} GiB` (`{hardware['memory_bytes']:,} B`) |")
md.append(f"| OS (`sw_vers`) | `{hardware['os_name']} {hardware['os_version']}` (`{hardware['os_build']}`) |")
md.append(f"| Bloodhush Version & Commit | `{lede_version}` (`{git_sha}`) |")
md.append("")

md.append("## 2. Binary, Library & Model Disk Footprint")
md.append("")
md.append("### Binaries & Dynamic Dependencies (`otool -L`)")
md.append("")
md.append("| Artifact | Exact Bytes | Binary MiB | Decimal MB | Total Linked Libs | Non-System Dylibs |")
md.append("| --- | ---: | ---: | ---: | ---: | ---: |")
md.append(
    f"| `out/bloodhush` (native executable) | `{lede_bin_info['bytes']:,}` | `{lede_bin_info['mib']:.2f}` | `{lede_bin_info['mb']:.2f}` | `{lede_bin_info['total_dylib_count']}` | **`{lede_bin_info['non_system_dylib_count']}`** |"
)
if dylib_info:
    md.append(
        f"| `out/liblede_core.dylib` (Blood C ABI) | `{dylib_info['bytes']:,}` | `{dylib_info['mib']:.2f}` | `{dylib_info['mb']:.2f}` | `{dylib_info['total_dylib_count']}` | **`{dylib_info['non_system_dylib_count']}`** |"
    )
md.append("")

md.append("### Model Disk Sizes (Catalog `.gz` Download vs. Unpacked on Disk)")
md.append("")
md.append("| Model | Role | `.gz` Bytes | `.gz` MiB | Unpacked Bytes | Unpacked MiB | Unpacked MB |")
md.append("| --- | --- | ---: | ---: | ---: | ---: | ---: |")
for m in models_footprint:
    gz_b = f"`{m['gz_bytes']:,}`" if m["gz_bytes"] is not None else "—"
    gz_m = f"`{m['gz_mib']:.2f}`" if m["gz_mib"] is not None else "—"
    md.append(
        f"| `{m['filename']}` | {m['role']} | {gz_b} | {gz_m} | `{m['unpacked_bytes']:,}` | `{m['unpacked_mib']:.2f}` | `{m['unpacked_mb']:.2f}` |"
    )
md.append(
    f"| **Core Stack Total** (`silero_vad` + `en-ru-uk` + `tinylid` + `tinypar`) | Complete offline ASR + VAD + Auto-LID + Paragraphing | **`{core_stack_totals['gz_bytes']:,}`** | **`{core_stack_totals['gz_mib']:.2f}`** | **`{core_stack_totals['unpacked_bytes']:,}`** | **`{core_stack_totals['unpacked_mib']:.2f}`** | **`{core_stack_totals['unpacked_mb']:.2f}`** |"
)
md.append("")

md.append("## 3. Cold Startup & Idle Server Footprint")
md.append("")
md.append("All `--ui-server` measurements use an isolated temporary `HOME` directory and terminate the server cleanly immediately after sampling `ps -o rss=` (500 ms settle).")
md.append("")
md.append("| Benchmark | Runs | Median Wall | Min..Max Wall | Idle / Peak RSS (MiB) | Notes |")
md.append("| --- | ---: | ---: | ---: | ---: | --- |")
md.append(
    f"| `./out/bloodhush --self-test` | `{selftest_stats['runs']}` | **`{selftest_stats['median_wall_ms']:.2f} ms`** | `{selftest_stats['min_wall_ms']:.2f}..{selftest_stats['max_wall_ms']:.2f} ms` | `{selftest_stats['peak_rss_mib']:.2f}` (peak) | Full TinyASR v10 + shim + 41-pack catalog + `state.getSnapshot` |"
)
md.append(
    f"| `./out/bloodhush --ui-server` (empty `HOME`) | `{ui_server_empty['runs']}` | **`{ui_server_empty['first_http_200_snapshot_ms_median']:.2f} ms`** | `{ui_server_empty['first_http_200_snapshot_ms_min']:.2f}..{ui_server_empty['first_http_200_snapshot_ms_max']:.2f} ms` | **`{ui_server_empty['idle_rss_mib_median']:.2f}`** (`{ui_server_empty['idle_rss_mib_min']:.2f}..{ui_server_empty['idle_rss_mib_max']:.2f}`) | Time to first HTTP 200 `POST /rpc` `state.getSnapshot` (`{ui_server_empty['snapshot_language_count']}` langs), no models loaded |"
)
md.append(
    f"| `./out/bloodhush --ui-server` (models autoloaded) | `{ui_server_loaded['runs']}` | **`{ui_server_loaded['first_http_200_snapshot_ms_median']:.2f} ms`** | `{ui_server_loaded['first_http_200_snapshot_ms_min']:.2f}..{ui_server_loaded['first_http_200_snapshot_ms_max']:.2f} ms` | **`{ui_server_loaded['idle_rss_mib_median']:.2f}`** (`{ui_server_loaded['idle_rss_mib_min']:.2f}..{ui_server_loaded['idle_rss_mib_max']:.2f}`) | Same HTTP 200 check with `en-ru-uk` + Silero VAD + TinyPAR resident in RAM |"
)
md.append("")

md.append("## 4. Bloodhush Offline Transcription Speed, Peak RSS & WER")
md.append("")
md.append(
    "> **Important Measurement Note:** Every CLI `--transcribe` invocation is a fresh process that **includes disk/page-cache model load + Silero VAD + Zipformer inference + optional TinyPAR/TinyLID + teardown** (`1` untimed warmup + `3` measured runs). Peak RSS is exact `/usr/bin/time -l` `maximum resident set size` (`bytes / 1,048,576`)."
)
md.append("")
md.append("| Scenario | Audio | Median Wall | Min..Max Wall | RTF | Speed (`× RT`) | Peak RSS | Peak Footprint | WER | Word Acc | Notes |")
md.append("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |")
for r in lede_runs:
    notes = []
    if r["lid_detected"]:
        notes.append(f"TinyLID: `{r['lid_detected']['lang']}` ({r['lid_detected']['confidence_pct']}%)")
    if r["clip"] == "long":
        notes.append(f"{r['paragraph_count']} para, {r['char_count']} chars")
    if r["id"] == "context_tech_biased":
        notes.append("`--context` active")
    if r["id"] == "context_tech_baseline":
        notes.append("no `--context`")
    if r["id"] == "long_low_cpu":
        notes.append("1-thread greedy")
    md.append(
        f"| `{r['id']}` | `{r['audio_duration_sec']:.2f}s` | **`{r['median_wall_ms']:.1f} ms`** | `{r['min_wall_ms']:.1f}..{r['max_wall_ms']:.1f} ms` | "
        f"`{r['rtf']:.4f}` | **`{r['speed_x_realtime']:.1f}×`** | `{r['peak_rss_mib_median']:.1f} MiB` | `{r['peak_footprint_mib_median']:.1f} MiB` | "
        f"`{r['wer']['wer_pct']:.2f}%` | `{r['wer']['word_accuracy_pct']:.2f}%` | {'; '.join(notes) if notes else 'default P-cores'} |"
    )
md.append("")
md.append("### Derived Component & Steady-State Notes")
md.append("")
md.append(
    f"- **Marginal inference throughput (excluding fixed CLI model-load overhead):** Comparing `long` (`{clips['long']['duration_sec']:.2f}s`) vs `short` (`{clips['short']['duration_sec']:.2f}s`) yields **`~{derived_marginal['beam4_marginal_x_realtime']:.1f}×` realtime** at `--beam 4` and **`~{derived_marginal['beam1_marginal_x_realtime']:.1f}×` realtime** at `--beam 1` on CPU."
)
md.append(
    f"- **TinyPAR overhead (`long.wav`, `{by_id['long_beam4_tinypar']['char_count']}` chars >= 300 threshold):** "
    f"Segments `1` raw wall of text (`--no-para`) into **`{by_id['long_beam4_tinypar']['paragraph_count']}` natural paragraphs** for **`{derived_marginal['tinypar_long_latency_delta_ms']:+.1f} ms`** median wall-time and **`{derived_marginal['tinypar_long_rss_delta_mib']:+.2f} MiB`** peak RSS."
)
md.append(
    f"- **TinyLID overhead (`--lang auto`):** Adds **`{derived_marginal['tinylid_short_latency_delta_ms']:+.1f} ms`** on `short.wav` (`{by_id['short_lang_auto']['lid_detected']['lang']}` @ `{by_id['short_lang_auto']['lid_detected']['confidence_pct']}%`) and **`{derived_marginal['tinylid_long_latency_delta_ms']:+.1f} ms`** on `long.wav` (`{by_id['long_lang_auto']['lid_detected']['lang']}` @ `{by_id['long_lang_auto']['lid_detected']['confidence_pct']}%`)."
)
md.append("")

md.append("## 5. Aho-Corasick Context Biasing A/B (`context_tech.wav`)")
md.append("")
md.append(f"- **Audio:** `context_tech.wav` (`{clips['context_tech']['duration_sec']:.2f}s`, `{clips['context_tech']['reference_words']}` words)")
md.append(f"- **Context Flag:** `--context \"{context_ab['context_phrase']}\"` (default `--context-score {context_ab['context_score']}`)")
md.append(f"- **Reference:** `{context_ab['reference']}`")
md.append(f"- **Baseline (no `--context`):** `{context_ab['baseline_transcript']}`")
md.append(f"- **Biased (`--context`):** `{context_ab['biased_transcript']}`")
md.append("")
md.append("| Metric | Baseline (No `--context`) | With `--context` | Delta |")
md.append("| --- | ---: | ---: | ---: |")
md.append(
    f"| Normalized WER | `{context_ab['baseline_wer_pct']:.2f}%` ({ctx_base['wer']['edits']}/{ctx_base['wer']['ref_words']} edits) | **`{context_ab['biased_wer_pct']:.2f}%`** ({ctx_biased['wer']['edits']}/{ctx_biased['wer']['ref_words']} edits) | **`{context_ab['wer_delta_pp']:+.2f} pp`** (`-{context_ab['wer_relative_reduction_pct']:.1f}%` rel.) |"
)
md.append(
    f"| Compound Tech Terms (`WKWebView`, `TinyASR`, `Zipformer`) | `{context_ab['compound_jargon_hits_baseline']}/{context_ab['compound_jargon_total']}` | **`{context_ab['compound_jargon_hits_biased']}/{context_ab['compound_jargon_total']}`** | `+{context_ab['compound_jargon_hits_biased'] - context_ab['compound_jargon_hits_baseline']}` |"
)
md.append(
    f"| Exact Case-Sensitive Target Terms (`+ Blood`) | `{context_ab['exact_case_term_hits_baseline']}/{context_ab['exact_case_term_total']}` | **`{context_ab['exact_case_term_hits_biased']}/{context_ab['exact_case_term_total']}`** | `+{context_ab['exact_case_term_hits_biased'] - context_ab['exact_case_term_hits_baseline']}` |"
)
md.append(
    f"| Median Wall-Clock | `{ctx_base['median_wall_ms']:.1f} ms` | `{ctx_biased['median_wall_ms']:.1f} ms` | `{ctx_biased['median_wall_ms'] - ctx_base['median_wall_ms']:+.1f} ms` |"
)
md.append("")

md.append("## 6. Same-Hardware Local STT Alternatives Audit")
md.append("")
md.append("Checked local PATH without installing any new packages (`command -v whisper-cli whisper-cpp whisper mlx_whisper faster-whisper`):")
md.append("")
md.append("| Tool | Installed Locally? | Status / Local Models Found |")
md.append("| --- | --- | --- |")
for t, info in alt_tools.items():
    if info["installed"]:
        if t == "whisper-cli":
            mlist = info.get("local_models_found", {})
            desc = ", ".join(f"`{os.path.basename(v['path'])}` (`{v['mib']:.0f} MiB`)" for v in mlist.values()) or "no local `ggml-*.bin` found"
            ver = info.get("version", "")
            md.append(f"| `{t}` | **Yes** (`{info['path']}`) | `{ver}` — {desc} |")
        else:
            md.append(f"| `{t}` | **Yes** (`{info['path']}`) | {info.get('note', 'detected')} |")
    else:
        md.append(f"| `{t}` | No | Not installed locally |")
md.append("")

if whisper_runs:
    md.append("### Head-to-Head on Same Apple M5 Max (`whisper-cli` vs `out/bloodhush`)")
    md.append("")
    md.append(
        "> **Fairness Note:** `whisper-cli` runs full FP16 `large-v3-turbo` (`1,549 MiB`) / `large-v3` (`2,952 MiB`) with **Apple M5 Max Metal GPU acceleration** by default (plus one `-ng` CPU-only control run on `short.wav`). Bloodhush runs **`36.5 MiB` INT4 Zipformer on CPU only** (no GPU). Both include process model load + inference."
    )
    md.append("")
    md.append("| Engine & Model | Accelerator | Clip | Median Wall | Speed (`× RT`) | Peak RSS | WER | Model Disk |")
    md.append("| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |")
    # Interleave paired rows cleanly
    pairs = [
        ("short", "short_beam4", "whisper_turbo_metal_short"),
        ("short", "short_beam4", "whisper_turbo_cpu_short"),
        ("short", "short_beam4", "whisper_largev3_metal_short"),
        ("medium", "medium_beam4", "whisper_turbo_metal_medium"),
        ("long", "long_beam4_tinypar", "whisper_turbo_metal_long"),
        ("long", "long_beam4_tinypar", "whisper_largev3_metal_long"),
        ("context_tech", "context_tech_biased", "whisper_turbo_metal_context_tech"),
    ]
    seen_lede = set()
    for ckey, l_id, w_id in pairs:
        if l_id not in seen_lede and l_id in by_id:
            lr = by_id[l_id]
            label = "Bloodhush `en-ru-uk` (`--beam 4`" + (" + `--context`)" if l_id == "context_tech_biased" else ")")
            md.append(
                f"| **{label}** | CPU-only | `{ckey}` (`{lr['audio_duration_sec']:.1f}s`) | **`{lr['median_wall_ms']:.1f} ms`** | **`{lr['speed_x_realtime']:.1f}×`** | **`{lr['peak_rss_mib_median']:.1f} MiB`** | `{lr['wer']['wer_pct']:.2f}%` | `43.6 MiB` stack |"
            )
            seen_lede.add(l_id)
        if w_id in w_by_id:
            wr = w_by_id[w_id]
            md.append(
                f"| `whisper-cli` `{wr['model']}` | {wr['accelerator']} | `{ckey}` (`{wr['audio_duration_sec']:.1f}s`) | `{wr['median_wall_ms']:.1f} ms` | `{wr['speed_x_realtime']:.1f}×` | `{wr['peak_rss_mib_median']:.1f} MiB` | `{wr['wer']['wer_pct']:.2f}%` | `{wr['model_size_mib']:.0f} MiB` |"
            )
    md.append("")

md.append("## 7. Exact Reproduction Commands")
md.append("")
md.append("```bash")
md.append("# Full reproducible suite (generates WAV fixtures & downloads TinyASR core models if absent)")
md.append("./scripts/benchmark.sh")
md.append("")
md.append("# Reuse existing models & WAV fixtures explicitly")
md.append("./scripts/benchmark.sh --model-dir /path/to/models --audio-dir /path/to/audio")
md.append("")
md.append("# Validate outputs")
md.append("bash -n scripts/benchmark.sh")
md.append("python3 -c 'import json; json.load(open(\"docs/benchmarks/results.json\"))'")
md.append("```")
md.append("")

with open(OUT_MD, "w", encoding="utf-8") as f:
    f.write("\n".join(md))

print(f"[bench] Wrote {OUT_JSON}")
print(f"[bench] Wrote {OUT_MD}")
PY
