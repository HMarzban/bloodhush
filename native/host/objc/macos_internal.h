#pragma once
#include <stddef.h>
#include <stdint.h>
#include <stdbool.h>
#include <dispatch/dispatch.h>
#include "../include/lede_host.h" /* eliminates magic-number drift across all 3 .m files */

typedef struct {
    char uid[256];
    char name[256];
    uint32_t transport_type;
    int32_t is_bluetooth;
    int32_t is_default;
} lede_mac_audio_device_t;

void        lede_ensure_nsapp(void);
void        lede_macos_wake_main_loop(void); /* coalesced dispatch_async_f -> g_wake_event (0x4C44) */
void        lede_macos_set_app_nap_active(int32_t active);
int32_t     lede_macos_has_workspace_observer(void);
bool        lede_macos_screen_is_locked(void); /* main thread; asks macOS, and ends a dictation when it is */
void        lede_macos_hud_give_back_keys(void); /* main thread; a field of the display was typed in, now the app in front has the keys */
void        lede_macos_mic_is_on(void);          /* main thread; see "Option+Escape" in macos_ui.m */
const char *lede_internal_supported_media_exts_csv(void); /* exported by native/host/src/media.rs */
void        lede_internal_bump_active_app_gen(void);      /* exported by native/host/src/shim.rs */
int32_t     lede_internal_paste_plan(bool own_window, bool this_app, bool any_app); /* src/paste_policy.rs, like the next three */
int32_t     lede_internal_paste_permission(bool all_apps, bool any_app);
bool        lede_internal_needs_space(uint32_t before, uint32_t first);
bool        lede_internal_screen_is_locked(int64_t since, int64_t now, bool before);
void        lede_internal_push_audio_16k(const float *samples, size_t count, void *user_ctx);

/* macos_audio.m (W1-N2 — thin hardware adapter; all policy & CaptureHealth live in Rust audio.rs) */
int32_t lede_macos_audio_enumerate(lede_mac_audio_device_t *out, size_t max_count);
void    lede_macos_audio_prewarm(void);
void   *lede_macos_audio_start_uid(const char *uid_or_null, void *user_ctx);
void    lede_macos_audio_stop(void *handle);
int32_t lede_macos_earcon_play(int32_t earcon_id, const uint8_t *wav_bytes, size_t wav_len, float volume);
void    lede_macos_earcon_shutdown(void);
void   *lede_macos_media_open(const char *path_utf8, uint64_t *duration_ms_out, char *err, size_t err_len);
int64_t lede_macos_media_read(void *decoder, float *pcm_out, size_t max_samples, char *err, size_t err_len);
void    lede_macos_media_close(void *decoder);

/* macos_paste.m (W1-N3) */
int32_t lede_macos_clipboard_set(const char *utf8_text);
int32_t lede_macos_inject_text(const char *utf8_text, uint32_t restore_delay_ms, uint32_t flags);
void    lede_macos_paste_prewarm(dispatch_queue_t queue); /* main thread */
void    lede_macos_paste_shutdown(void);
int32_t lede_macos_paste_permission(void); /* LEDE_PERM_*: every app, some apps or none */
int32_t lede_macos_active_app_json(char *out, size_t out_len);
int32_t lede_macos_dialog_open_files(const char *filter_ext, int32_t allow_multiple,
                                     char *out, size_t out_len, size_t *needed_out);
int32_t lede_macos_dialog_save_file(const char *default_name, char *out, size_t out_len);
int32_t lede_macos_login_item_status(void);
int32_t lede_macos_login_item_set(int32_t enabled);
int32_t lede_macos_codesign_status(void);
