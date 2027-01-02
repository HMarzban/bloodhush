#ifndef LEDE_HOST_H
#define LEDE_HOST_H

/*
 * Bloodhush Unified Native Host C99 ABI (liblede_host.a)
 *
 * Single Rust staticlib exporting:
 *   1. TinyASR v10 & TinyLID wrappers (lede_asr_*, lede_lid_*, plus tinyasr_version).
 *   2. Poll-only cross-platform OS shim (lede_shim_*): ZERO foreign-thread callbacks into Blood.
 *
 * Memory & FFI rules:
 *   - All audio PCM is mono float32 at 16,000 Hz in [-1.0, 1.0].
 *   - All text strings are UTF-8, NUL-terminated.
 *   - Buffer-writing functions accept (char *out, size_t out_len). When a buffer is too small,
 *     functions that accept `size_t *needed_out` return LEDE_ERR_BUF_TOO_SMALL (-2) and write
 *     the required length (including NUL terminator) to `*needed_out`.
 *   - Main-thread rule: lede_shim_pump_events, lede_shim_webview_*, lede_shim_tray_*,
 *     lede_shim_dialog_* MUST be called from the main UI thread.
 */

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* ---- Opaque handles ---- */
typedef struct lede_asr_models        lede_asr_models;
typedef struct lede_asr_session       lede_asr_session;
typedef struct lede_recording         lede_recording;
typedef struct lede_asr_media_decoder lede_asr_media_decoder;
typedef struct lede_lid_model         lede_lid_model;
typedef struct lede_shim_ctx          lede_shim_ctx;

/* ---- Status / result codes ---- */
enum {
    LEDE_OK                     =  0,
    LEDE_INJECT_CLIPBOARD_ONLY  =  1, /* Text placed on clipboard; auto-paste unavailable/denied */
    LEDE_INJECT_COPIED_ELEVATED =  2, /* Windows UIPI: target window is elevated */
    LEDE_INJECT_COPIED_WAYLAND  =  3, /* Wayland compositor policy: copied to clipboard */
    LEDE_INJECT_SECURE_INPUT    =  5, /* macOS Secure Input active: copied with TransientType */
    LEDE_INJECT_TRIED           =  6, /* macOS 27.3: Cmd+V pressed without a yes for this app, so macOS may ask; the text stays on the clipboard */
    LEDE_INJECT_OWN_WINDOW      =  7, /* macOS: this app itself is in front, or Finder without a text field; the text stays on the clipboard */
    LEDE_INJECT_LATER           =  8, /* A key went down again, see lede_internal_press_waits, or (X11) a key of ours is still down: nothing pressed, clipboard as before */
    LEDE_ERR_INVALID_ARG        = -1,
    LEDE_ERR_BUF_TOO_SMALL      = -2,
    LEDE_ERR_PERMISSION_DENIED  = -3,
    LEDE_ERR_DEVICE_UNAVAIL     = -4,
    LEDE_ERR_UNSUPPORTED        = -5,
    LEDE_ERR_IO                 = -6,
    LEDE_ERR_CORRUPT            = -7,
    LEDE_ERR_INTERNAL           = -8,
    LEDE_ERR_NETWORK            = -9,
    LEDE_ERR_NO_SPACE           = -10
};

/* ---- Inject flags ---- */
enum {
    LEDE_INJECT_FLAG_TERMINAL_SHIFT = 1u << 0,
    LEDE_INJECT_FLAG_KEEP_CLIPBOARD = 1u << 1,
    LEDE_INJECT_FLAG_RETURN         = 1u << 2  /* press Return after LEDE_OK, when the app had time to take the text */
};

/* ---- Platform IDs ---- */
enum {
    LEDE_PLATFORM_MACOS         = 1,
    LEDE_PLATFORM_LINUX         = 2,
    LEDE_PLATFORM_WINDOWS       = 3,
    LEDE_PLATFORM_LINUX_WAYLAND = 4
};

/* ---- Permission kinds & states ---- */
enum {
    LEDE_PERM_MIC           = 0,
    LEDE_PERM_ACCESSIBILITY = 1,
    LEDE_PERM_INPUT_MONITOR = 2,
    LEDE_PERM_SYSTEM_AUDIO  = 3
};

enum {
    LEDE_PERM_UNKNOWN      = 0,
    LEDE_PERM_GRANTED      = 1,
    LEDE_PERM_DENIED       = 2,
    LEDE_PERM_NOT_REQUIRED = 3,
    LEDE_PERM_CHOSEN_APPS  = 4  /* macOS 27.3: Accessibility for some apps only ("Choose Apps") */
};

/* ---- WebView targets ---- */
enum {
    LEDE_TARGET_ALL          = 0,
    LEDE_TARGET_STUDIO       = 1,
    LEDE_TARGET_HUD          = 2,
    LEDE_TARGET_VISIBLE_ONLY = 4 /* skips hidden/minimized Studio & hidden HUD */
};

/* ---- Microphone selection policies ---- */
enum {
    LEDE_MIC_POLICY_SYSTEM_DEFAULT = 0,
    LEDE_MIC_POLICY_PREFER_NON_BT  = 1, /* USB/TB -> Built-In -> fallback */
    LEDE_MIC_POLICY_EXPLICIT       = 2
};

/* ---- Audio capture health states ---- */
enum {
    LEDE_AUDIO_STATE_STOPPED    = 0,
    LEDE_AUDIO_STATE_CONNECTING = 1,
    LEDE_AUDIO_STATE_LIVE       = 2,
    LEDE_AUDIO_STATE_STALLED    = 3
};

/* ---- Native earcon cue IDs ---- */
enum {
    LEDE_EARCON_START  = 1,
    LEDE_EARCON_COMMIT = 2,
    LEDE_EARCON_CANCEL = 3,
    LEDE_EARCON_ERROR  = 4
};

/* ---- Login item registration states ---- */
enum {
    LEDE_LOGIN_NOT_REGISTERED    = 0,
    LEDE_LOGIN_ENABLED           = 1,
    LEDE_LOGIN_REQUIRES_APPROVAL = 2
};

/* ---- Codesign verification status ---- */
enum {
    LEDE_CODESIGN_UNSIGNED     = 0,
    LEDE_CODESIGN_ADHOC        = 1,
    LEDE_CODESIGN_DEVELOPER_ID = 2
};

/* ---- HUD anchor modes ---- */
enum {
    LEDE_HUD_ANCHOR_BOTTOM_CENTER = 0, /* glass-pill / caption-bar */
    LEDE_HUD_ANCHOR_MACBOOK_NOTCH = 1, /* notch-island flush at top display bezel */
    LEDE_HUD_ANCHOR_BOTTOM_END    = 2, /* kinetic-orb */
    LEDE_HUD_ANCHOR_SIDE_DOCK     = 3  /* studio-dock */
};

/* ---- Studio window chrome actions ---- */
enum {
    LEDE_WIN_ACTION_START_DRAG    = 0,
    LEDE_WIN_ACTION_TOGGLE_ZOOM   = 1,
    LEDE_WIN_ACTION_MINIMIZE      = 2,
    LEDE_WIN_ACTION_CLOSE_TO_TRAY = 3
};

/* ---- Tray states & commands ---- */
enum {
    LEDE_TRAY_IDLE       = 0,
    LEDE_TRAY_LISTENING  = 1,
    LEDE_TRAY_PROCESSING = 2,
    LEDE_TRAY_MEETING    = 3,
    LEDE_TRAY_ERROR      = 4
};

enum {
    LEDE_TRAY_CMD_OPEN_STUDIO      = 1,
    LEDE_TRAY_CMD_TOGGLE_DICTATION = 2,
    LEDE_TRAY_CMD_TOGGLE_HUD       = 3,
    LEDE_TRAY_CMD_QUIT             = 4,
    LEDE_TRAY_CMD_DICTATE_DOWN     = 5, /* the desktop's own shortcut went down (GlobalShortcuts portal) */
    LEDE_TRAY_CMD_DICTATE_UP       = 6, /* and was let go */
    LEDE_TRAY_CMD_END              = 7, /* the system ends the app (SIGTERM, WM_ENDSESSION): saves and ends, never refuses,
                                           opens no window. Only from this process, never over lede_shim_control_send */
    LEDE_TRAY_CMD_LOCKED           = 8  /* the screen was locked: a dictation ends, its text goes to History only; a meeting
                                           goes on. Only from this process too */
};

/* ---- Who listens for the dictation key while another app is in front ---- */
enum {
    LEDE_KEYS_NONE           = 0, /* nobody: dictation starts with the button */
    LEDE_KEYS_RAW            = 1, /* this app hears every key (macOS, X11): lede_shim_key_poll */
    LEDE_KEYS_DESKTOP_HOLD   = 2, /* the desktop tells down and up: LEDE_TRAY_CMD_DICTATE_DOWN / _UP */
    LEDE_KEYS_DESKTOP_TOGGLE = 3, /* the desktop runs `bloodhush --toggle` on a press, and never tells the release */
    LEDE_KEYS_DESKTOP_SETUP  = 4  /* the desktop can do 2 or 3, after the person said yes (lede_shim_key_setup) */
};

/* ---- Raw key event kinds & modifier bits (for Blood core_shortcuts FSM) ---- */
enum {
    LEDE_KEY_DOWN  = 1,
    LEDE_KEY_UP    = 2,
    LEDE_KEY_FLAGS = 3
};

enum {
    LEDE_MOD_LSHIFT = 1u << 0,
    LEDE_MOD_RSHIFT = 1u << 1,
    LEDE_MOD_LCTRL  = 1u << 2,
    LEDE_MOD_RCTRL  = 1u << 3,
    LEDE_MOD_LALT   = 1u << 4,
    LEDE_MOD_RALT   = 1u << 5,
    LEDE_MOD_LMETA  = 1u << 6,
    LEDE_MOD_RMETA  = 1u << 7,
    LEDE_MOD_FN     = 1u << 8
};

/* ---- Download states ---- */
enum {
    LEDE_DL_PENDING   = 0,
    LEDE_DL_RUNNING   = 1,
    LEDE_DL_VERIFYING = 2,
    LEDE_DL_DONE      = 3,
    LEDE_DL_FAILED    = 4,
    LEDE_DL_CANCELLED = 5
};

/* ---- Flat POD structs ---- */
typedef struct {
    float rms;       /* 0.0 .. 1.0 */
    float peak;      /* 0.0 .. 1.0 */
    float bands[16]; /* 16 log-spaced normalized spectrum bands for HUD waveform */
} lede_audio_levels;

typedef struct {
    uint8_t  kind;         /* LEDE_KEY_DOWN | LEDE_KEY_UP | LEDE_KEY_FLAGS */
    uint8_t  is_repeat;    /* 1 if OS key auto-repeat */
    uint16_t raw_keycode;  /* OS hardware keycode (macOS CGKeyCode / Win VK / X11) */
    uint32_t modifiers;    /* LEDE_MOD_* bitmask */
    uint64_t timestamp_ms; /* Monotonic timestamp in milliseconds */
} lede_key_event;

typedef struct {
    uint32_t state;            /* LEDE_DL_* */
    int32_t  error_code;       /* LEDE_OK or negative LEDE_ERR_* */
    uint64_t bytes_downloaded;
    uint64_t total_bytes;      /* 0 if server omitted Content-Length */
} lede_download_status;

/* =========================================================================
 * 1. TinyASR v10 & TinyLID Wrappers (backed by real dkaraush/tinyasr)
 * ========================================================================= */

uint32_t          tinyasr_version(void);
uint32_t          lede_asr_version(void);

lede_asr_models  *lede_asr_load(const uint8_t *asr, size_t asr_len,
                                const uint8_t *vad, size_t vad_len,
                                char *err, size_t err_len);
lede_asr_models  *lede_asr_load_file(const char *asr_path, const char *vad_path,
                                     char *err, size_t err_len);
int32_t           lede_asr_set_para(lede_asr_models *m, const uint8_t *para, size_t para_len,
                                    char *err, size_t err_len);
int32_t           lede_asr_set_para_file(lede_asr_models *m, const char *para_path,
                                         char *err, size_t err_len);
void              lede_asr_set_threads(lede_asr_models *m, uint32_t threads); /* 0 = auto P-cores */
uint32_t          lede_asr_perf_cores(void);
uint32_t          lede_asr_all_cores(void); /* without the second threads of a core, where that is known */
int32_t           lede_asr_busy(const lede_asr_models *m); /* 1 while a session or a recording uses them */
int32_t           lede_asr_use_gcd_pool(lede_asr_models *m, uint32_t threads); /* macOS GCD; fallback set_threads */
uint32_t          lede_asr_chunk_ms(const lede_asr_models *m);
uint32_t          lede_asr_lang_count(const lede_asr_models *m);
int32_t           lede_asr_lang(const lede_asr_models *m, uint32_t index,
                                char *out, size_t out_len);
/* How well a few seconds of sound read as lang: the log-probability of the likeliest text. -INFINITY without a text */
float             lede_asr_likelihood(const lede_asr_models *m, const char *lang, const float *pcm, size_t n);
void              lede_asr_free(lede_asr_models *m);

lede_asr_session *lede_asr_session_new(const lede_asr_models *m, const char *lang,
                                       uint32_t beam, int32_t low_cpu,
                                       char *err, size_t err_len);
void              lede_asr_session_set_context(lede_asr_session *s, const char *title,
                                               const char *description, const char *caption,
                                               const char *phrases_nl_utf8, float score);
int32_t           lede_asr_session_push(lede_asr_session *s, const float *pcm, size_t n,
                                        char *json_out, size_t json_out_len, size_t *needed_out);
int32_t           lede_asr_session_finish(lede_asr_session *s,
                                          char *json_out, size_t json_out_len, size_t *needed_out);
/* Lossless retry reader after LEDE_ERR_BUF_TOO_SMALL from push/finish */
int32_t           lede_asr_session_read_last_json(const lede_asr_session *s,
                                                  char *json_out, size_t json_out_len,
                                                  size_t *needed_out);
int32_t           lede_asr_session_lang(const lede_asr_session *s, char *out, size_t out_len);
void              lede_asr_session_free(lede_asr_session *s);

/* Loads an audio file into 16 kHz mono f32: decodes RIFF WAVE (16/24/32-bit PCM or f32, any
 * channels/sample rate) on all platforms, and falls back to macOS AudioToolbox on macOS for
 * MP3, M4A, AAC, FLAC, ALAC, AIFF, CAF, MP4, and MOV.
 * If pcm_out == NULL or max_samples == 0, sets *total_samples_out and returns LEDE_OK. */
int32_t           lede_asr_load_wav_16k(const char *wav_path, float *pcm_out, size_t max_samples,
                                        size_t *total_samples_out, char *err, size_t err_len);

/* Streaming 16 kHz mono f32 media decoder (WAV on all platforms; ExtAudioFile/AVAssetReader on macOS) */
lede_asr_media_decoder *lede_asr_media_open(const char *path, uint64_t *duration_ms_out,
                                            char *err, size_t err_len);
int64_t                 lede_asr_media_read(lede_asr_media_decoder *d, float *pcm_out,
                                            size_t max_samples, char *err, size_t err_len);
void                    lede_asr_media_close(lede_asr_media_decoder *d);

/* A recording, read and written down by `workers` threads at once. The app decides where to cut and which language to
 * write; nothing here waits, except lede_recording_state if asked to. See native/host/src/recording.rs. */
typedef struct {
    uint64_t read;      /* samples read so far; all of them when `ended` */
    uint64_t done;      /* samples written down, in whatever order */
    int32_t  ended;
    int32_t  finished;  /* every text was given out */
    uint32_t working;   /* threads at work now */
    int32_t  failed;    /* lede_recording_failure says why; what was written stays */
    uint64_t worked_ms; /* without pauses and the sleep of the computer */
    uint64_t lost;      /* samples of parts that could not be written, from the first of them to the end of the last */
    uint64_t lost_from;
    uint64_t lost_to;
} lede_recording_info;

/* Takes `media` over in every case. `lid` may be NULL. `hold`: samples kept at most, twice the longest part or more */
lede_recording   *lede_recording_open(lede_asr_media_decoder *media, const lede_lid_model *lid,
                                      uint32_t workers, uint64_t hold);
/* Before the first part */
void              lede_recording_context(const lede_recording *r, const char *title,
                                         const char *description, const char *caption,
                                         const char *phrases_nl_utf8, float score);
/* Waits up to wait_ms for something new */
int32_t           lede_recording_state(const lede_recording *r, uint32_t wait_ms, lede_recording_info *out);
void              lede_recording_failure(const lede_recording *r, char *out, size_t out_len);
/* Loudness since the last call, a value for every 100 ms. Returns how many */
int64_t           lede_recording_levels(const lede_recording *r, float *out, size_t max);
/* How likely is each of `langs` (comma-separated) between two samples? */
int32_t           lede_recording_hear(const lede_recording *r, uint64_t id, uint64_t from, uint64_t to,
                                      const char *langs);
/* An answer, in any order: how many probabilities, or -1 for no answer now. any: the likeliest language of all */
int32_t           lede_recording_heard(const lede_recording *r, uint64_t *id_out, uint64_t *voiced_out,
                                       float *probs_out, size_t probs_len, char *any_out, size_t any_len,
                                       float *any_prob_out);
/* Parts come in order and leave nothing out. follows: same language as the part before */
int32_t           lede_recording_write(const lede_recording *r, const lede_asr_models *m, uint64_t id,
                                       uint64_t from, uint64_t to, const char *lang, uint32_t beam,
                                       int32_t follows);
/* No further part will come */
void              lede_recording_complete(const lede_recording *r);
/* The next text in the order of the recording (words as JSON, timed from its beginning); 0 for none now. The text
 * stays when the buffer is too small */
int32_t           lede_recording_text(const lede_recording *r, char *json_out, size_t json_out_len,
                                      size_t *needed_out, char *lang_out, size_t lang_len, uint64_t *to_out);
void              lede_recording_pause(const lede_recording *r, int32_t paused);
/* Returns at once; the models are held until the last thread has stopped */
void              lede_recording_close(lede_recording *r);

/* TinyLID (78-language spoken language identification — full 13/13 tinylid.h coverage) */
lede_lid_model   *lede_lid_load(const uint8_t *model, size_t len);
lede_lid_model   *lede_lid_load_file(const char *model_path, char *err, size_t err_len);
int32_t           lede_lid_set_vad(lede_lid_model *m, const uint8_t *vad, size_t len);
int32_t           lede_lid_set_vad_file(lede_lid_model *m, const char *vad_path,
                                        char *err, size_t err_len);
void              lede_lid_set_threads(lede_lid_model *m, uint32_t threads); /* 0 = auto P-cores */
int32_t           lede_lid_use_gcd_pool(lede_lid_model *m, uint32_t threads);
uint32_t          lede_lid_num_languages(const lede_lid_model *m);
int32_t           lede_lid_language(const lede_lid_model *m, uint32_t index,
                                    char *out, size_t out_len);
int32_t           lede_lid_predict(const lede_lid_model *m, const float *audio, size_t n,
                                   uint32_t sample_rate, int32_t exact,
                                   float *probs_out, size_t probs_len);
int32_t           lede_lid_predict_parallel(const lede_lid_model *m, const float *audio, size_t n,
                                            uint32_t sample_rate, int32_t exact,
                                            float *probs_out, size_t probs_len);
int32_t           lede_lid_detect(const lede_lid_model *m, const float *pcm, size_t n,
                                  const char *candidates, char *lang_out, size_t lang_len,
                                  float *p_out);
/* All that the app asks about a stretch of sound, with one pass of the speech detector and one of the model. Returns the
 * number of speech samples; with fewer than min_voiced the model does not run. probs_out: how likely each of candidates
 * (comma-separated) is, in their order, then current asked about alone, so that what sounds like a close language counts
 * for it too, then the likeliest of all languages, which any_out names. */
int64_t           lede_lid_hear(const lede_lid_model *m, const float *pcm, size_t n, uint64_t min_voiced,
                                const char *candidates, const char *current, char *any_out, size_t any_len,
                                float *probs_out, size_t probs_len);
int32_t           lede_lid_restrict(const lede_lid_model *m, const float *probs, size_t probs_len,
                                    const char *langs, float *out, size_t out_len);
int64_t           lede_lid_speech(const lede_lid_model *m, const float *audio, size_t n,
                                  float *out, size_t out_len);
int32_t           lede_lid_log_mel(const lede_lid_model *m, const float *audio, size_t n,
                                   uint32_t sample_rate, float *out, size_t out_len);
void              lede_lid_free(lede_lid_model *m);

/* =========================================================================
 * 2. Poll-Only Cross-Platform OS Shim (zero foreign-thread callbacks)
 * ========================================================================= */

int32_t           lede_shim_ping(void); /* returns 1 */
int32_t           lede_shim_platform_id(void);
double            lede_shim_monotonic_sec(void);

lede_shim_ctx    *lede_shim_init(const char *app_id, const char *ui_dir);
/* Starts slow first-use system queries on worker threads (returns at once, opens no microphone). */
int32_t           lede_shim_prewarm(lede_shim_ctx *ctx);
void              lede_shim_shutdown(lede_shim_ctx *ctx);
int32_t           lede_shim_pump_events(lede_shim_ctx *ctx, uint32_t timeout_ms);

/* App-owned storage directories (strictly zero TCC folder probing).
 * lede_shim_app_data_dir allows ctx == NULL for read-only --doctor diagnostics. */
int32_t           lede_shim_app_data_dir(lede_shim_ctx *ctx, char *out, size_t out_len);
int32_t           lede_shim_app_cache_dir(lede_shim_ctx *ctx, char *out, size_t out_len);

/* Permissions (lede_shim_perm_status allows ctx == NULL for --doctor) */
int32_t           lede_shim_perm_status(lede_shim_ctx *ctx, int32_t perm_kind);
int32_t           lede_shim_perm_request(lede_shim_ctx *ctx, int32_t perm_kind);
int32_t           lede_shim_perm_open_settings(lede_shim_ctx *ctx, int32_t perm_kind);

/* WebView (Studio window + non-activating floating HUD) & poll-only IPC */
int32_t           lede_shim_webview_open_studio(lede_shim_ctx *ctx, int32_t width, int32_t height,
                                                const char *title_utf8);
int32_t           lede_shim_webview_show_studio(lede_shim_ctx *ctx, int32_t visible);
int32_t           lede_shim_webview_open_hud(lede_shim_ctx *ctx, int32_t x, int32_t y,
                                             int32_t width, int32_t height);
int32_t           lede_shim_webview_set_hud(lede_shim_ctx *ctx, int32_t visible,
                                            int32_t click_through, int32_t x, int32_t y,
                                            int32_t width, int32_t height);
int32_t           lede_shim_hud_set_anchor(lede_shim_ctx *ctx, int32_t anchor_mode);
int32_t           lede_shim_window_action(lede_shim_ctx *ctx, int32_t action);
int32_t           lede_shim_webview_send(lede_shim_ctx *ctx, int32_t target, const char *json_utf8);
int32_t           lede_shim_ipc_poll(lede_shim_ctx *ctx, char *out, size_t out_len,
                                     size_t *needed_out);

/* Optional local 127.0.0.1 HTTP/SSE JSON-RPC dev/QA bridge */
int32_t           lede_shim_http_start(lede_shim_ctx *ctx, uint16_t port_hint,
                                       uint16_t *actual_port_out);
int32_t           lede_shim_http_stop(lede_shim_ctx *ctx);
int32_t           lede_shim_http_respond(lede_shim_ctx *ctx, const char *req_id_json_or_null,
                                         const char *json_utf8);
int32_t           lede_shim_http_broadcast_event(lede_shim_ctx *ctx, const char *json_utf8);
int32_t           lede_shim_cleanup_upload(lede_shim_ctx *ctx, const char *path_utf8);

/* System tray */
int32_t           lede_shim_tray_init(lede_shim_ctx *ctx, const char *tooltip_utf8);
int32_t           lede_shim_tray_set_state(lede_shim_ctx *ctx, int32_t tray_state,
                                           const char *tooltip_utf8);
/* 1: a command, with the moment it came on the clock of lede_shim_monotonic_sec, in ms. 0: none. */
int32_t           lede_shim_tray_poll_command(lede_shim_ctx *ctx, uint32_t *cmd_id_out, uint64_t *at_ms_out);

/* Audio capture (16 kHz mono f32 [-1, 1] SPSC ring + 16-band spectrum/RMS) & native earcons.
 * lede_shim_audio_list_devices_json allows ctx == NULL for --doctor. */
int32_t           lede_shim_audio_list_devices_json(lede_shim_ctx *ctx, char *out, size_t out_len);
int32_t           lede_shim_audio_start_mic(lede_shim_ctx *ctx, const char *device_id_or_null,
                                            int32_t mic_policy, char *resolved_id_out,
                                            size_t resolved_len);
int32_t           lede_shim_audio_stop_mic(lede_shim_ctx *ctx);
int32_t           lede_shim_audio_capture_state(lede_shim_ctx *ctx);
size_t            lede_shim_audio_read_mic(lede_shim_ctx *ctx, float *pcm_out, size_t max_samples);
int32_t           lede_shim_audio_get_levels(lede_shim_ctx *ctx, lede_audio_levels *out);
int32_t           lede_shim_play_earcon(lede_shim_ctx *ctx, int32_t earcon_id, float volume);

/* Global dynamic key/modifier capture (poll-only ring).
 * On macOS lede_shim_hotkey_start does not wait for the event tap: LEDE_OK means "starting", and
 * calling it again after a permission was granted replaces a tap that had been refused. */
int32_t           lede_shim_hotkey_start(lede_shim_ctx *ctx);
int32_t           lede_shim_hotkey_stop(lede_shim_ctx *ctx);
/* Chords that the app in front does not get, until the next list or lede_shim_hotkey_stop. Each is the raw_keycode of
 * its key | LEDE_MOD_* << 16. The events come as before. On Wayland it does nothing, and on a Mac only with the permission
 * to paste into every app.
 * Returns LEDE_OK, or a bit for each of the first 30 chords that another program has already (X11): it answers too. */
int32_t           lede_shim_hotkey_hold_back(lede_shim_ctx *ctx, const uint32_t *chords, size_t n);
/* The same for the keys that end a recording, also for a key alone. They are ours from now until the next list, and an
 * empty one gives them back. A key that is down then is ours until it is let go. Does not wait for the X server. */
int32_t           lede_shim_keys_keep(lede_shim_ctx *ctx, const uint32_t *chords, size_t n);
int32_t           lede_shim_key_poll(lede_shim_ctx *ctx, lede_key_event *out);
int32_t           lede_shim_key_mode(lede_shim_ctx *ctx); /* LEDE_KEYS_*; quick, asked often */
/* Asks the desktop to give the app a shortcut. May show a dialog of the desktop; does not wait for its answer. */
int32_t           lede_shim_key_setup(lede_shim_ctx *ctx);
/* Takes that shortcut away again. Needs no ctx, for a process of its own. LEDE_ERR_DEVICE_UNAVAIL: there is none.
 * LEDE_ERR_UNSUPPORTED: could not look. LEDE_ERR_PERMISSION_DENIED: the desktop keeps it, only the person can delete it. */
int32_t           lede_shim_key_remove(void);
/* The shortcut that the desktop holds for the app, in words for people ("Ctrl+Alt+Space"), or "". */
int32_t           lede_shim_key_label(lede_shim_ctx *ctx, char *out, size_t out_len);

/* Hands a LEDE_TRAY_CMD_* to the copy of the app that already runs for this user. Needs no ctx and no display.
 * LEDE_OK: it took the command. LEDE_ERR_DEVICE_UNAVAIL: none is running. */
int32_t           lede_shim_control_send(uint32_t cmd_id);
/* Shows a sentence in a small window of its own, for somebody who started the app from a menu and sees no terminal. Needs no
 * ctx: the app is about to end and has no window. May wait until it is closed. LEDE_ERR_UNSUPPORTED: nothing was shown. */
int32_t           lede_shim_tell(const char *utf8_text);

/* Universal clipboard-safe paste & active-app context */
int32_t           lede_shim_inject_text(lede_shim_ctx *ctx, const char *utf8_text,
                                        uint32_t restore_delay_ms, uint32_t flags);
int32_t           lede_shim_clipboard_set(lede_shim_ctx *ctx, const char *utf8_text);
int32_t           lede_shim_active_app_json(lede_shim_ctx *ctx, int32_t force_refresh,
                                            char *out, size_t out_len);

/* User-initiated native file pickers (zero TCC folder scanning) */
int32_t           lede_shim_dialog_open_files(lede_shim_ctx *ctx, const char *filter_ext,
                                              int32_t allow_multiple, char *out, size_t out_len,
                                              size_t *needed_out);
int32_t           lede_shim_dialog_save_file(lede_shim_ctx *ctx, const char *default_name,
                                             char *out, size_t out_len);

/* Audited OS/rustls HTTPS downloader + SHA-256 verification */
int32_t           lede_shim_download_start(lede_shim_ctx *ctx, const char *url,
                                           const char *dest_path,
                                           const char *expected_sha256_or_null,
                                           uint64_t *job_id_out);
int32_t           lede_shim_download_poll(lede_shim_ctx *ctx, uint64_t job_id,
                                          lede_download_status *status_out);
int32_t           lede_shim_download_cancel(lede_shim_ctx *ctx, uint64_t job_id);
/* Every server that was asked for the file, also those it was passed on to: "a.org,b.org" */
int32_t           lede_shim_download_servers(lede_shim_ctx *ctx, uint64_t job_id, char *out, size_t out_len);
int32_t           lede_shim_sha256_file(const char *path, char *hex_out, size_t hex_out_len);

/* Localhost-only OpenAI / Ollama /chat/completions rewrite client (127.0.0.1 / localhost / [::1]) */
int32_t           lede_shim_rewrite_text(const char *endpoint, const char *model,
                                         const char *system_prompt, const char *text,
                                         char *out, size_t out_len);
int32_t           lede_shim_rewrite_start(lede_shim_ctx *ctx, const char *endpoint,
                                          const char *model, const char *system_prompt,
                                          const char *text, uint64_t *job_id_out);
int32_t           lede_shim_rewrite_poll(lede_shim_ctx *ctx, uint64_t job_id,
                                         char *out, size_t out_len, size_t *needed_out);

/* Readings for the receipt. 0 or "" where the system does not say. Each call reads the system anew (a few microseconds;
 * lede_shim_app_bytes walks the app's folder). Memory is that of this process, without those that draw the pages. */
uint64_t          lede_shim_now_ms(void); /* the clock of lede_key_event.timestamp_ms */
int32_t           lede_shim_measure(uint64_t *memory_bytes_out, uint64_t *processor_us_out);
int32_t           lede_shim_processor_name(char *out, size_t out_len);
uint64_t          lede_shim_app_bytes(void);

/* Login item & codesign diagnostics (lede_shim_login_item_status allows ctx == NULL for --doctor) */
int32_t           lede_shim_login_item_status(lede_shim_ctx *ctx);
int32_t           lede_shim_login_item_set(lede_shim_ctx *ctx, int32_t enabled);
int32_t           lede_shim_codesign_status(void); /* macOS <sys/csops.h>, 0 extra frameworks */

/* Safe system browser launcher for local http://127.0.0.1:... / http://localhost:... URLs */
int32_t           lede_shim_open_url(const char *url_utf8);

#ifdef __cplusplus
}
#endif

#endif /* LEDE_HOST_H */
