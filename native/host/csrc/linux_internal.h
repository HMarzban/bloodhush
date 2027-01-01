#pragma once
/* Shared by the C files of the Linux app. They are compiled against the real headers of GTK and friends, but nothing is
 * linked: every function is looked up at run time (dlopen), so the command line works on a server without a desktop, and a
 * missing library ends in a sentence instead of the loader's error. */
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "../include/lede_host.h"

/* Exported by src/shim.rs: the only way from a callback to Blood */
void lede_internal_push_ipc(void *rust_ctx, const char *utf8, size_t len);
void lede_internal_push_tray_cmd(void *rust_ctx, uint32_t cmd_id);
void lede_internal_push_key_event(void *rust_ctx, uint8_t kind, uint8_t is_repeat, uint16_t raw_keycode,
                                  uint32_t modifiers, uint64_t timestamp_ms);
uint64_t lede_internal_now_ms(void);
/* The dictation key went down again while we paste: give up, put the clipboard back, return LEDE_INJECT_LATER */
bool lede_internal_press_waits(void);
void lede_internal_bump_active_app_gen(void);

#define LEDE_LINUX_APP_ID "app.bloodhush.desktop"

/* Why there is no window */
enum {
    LEDE_UI_READY = 0,
    LEDE_UI_NO_LIBRARY = 1,  /* WebKitGTK 4.1 is not installed */
    LEDE_UI_OLD_LIBRARY = 2, /* or older than this app needs */
    LEDE_UI_NO_DISPLAY = 3,  /* no desktop session */
    LEDE_UI_NOT_TRIED = -1
};

/* Implemented in linux_ui.c. */
/* LEDE_UI_READY (0) when GTK and WebKitGTK are loaded and a display is open. Loads them on the first call. Main thread only. */
int32_t lede_linux_gtk_ready(void);
/* A function of GTK, GDK, GLib, GIO, cairo, libsoup, X11 or WebKitGTK, or NULL. Call lede_linux_gtk_ready first. */
void *lede_linux_symbol(const char *name);
/* Ends the wait of lede_linux_pump. From any thread, also before GTK is loaded. */
void lede_linux_wake(void);
/* The XID of the Studio window, or 0. The display (HUD) is not managed by the window manager and never has the focus. */
unsigned long lede_linux_own_window(void);

/* Implemented in linux_input.c. Something was copied in a window of ours: takes the clipboard over from GTK. */
void lede_linux_clip_adopt(void);
/* And the lock screen came or went: no key is heard while it is there. */
void lede_linux_keys_locked(bool locked);

/* Implemented in linux_wl_clip.c, all for the clip thread of linux_input.c: the clipboard of Wayland desktops with the protocol
 * "data control". Types are names like "text/plain". */
bool lede_wl_clip_open(void);
bool lede_wl_clip_own(const char *const *types, int count);
bool lede_wl_clip_told(void);
int lede_wl_clip_types(char *const **types);
uint8_t *lede_wl_clip_read(const char *type, uint64_t until_ms, size_t limit, size_t *len);
int lede_wl_clip_begin(bool *news);
void lede_wl_clip_end(bool readable);
/* And what it asks back, in linux_input.c: the bytes of one type, and "somebody else copied something" */
const uint8_t *lede_clip_give(const char *type, size_t *len);
void lede_clip_lost(void);

/* Implemented in linux_tray.c. Makes the panel colour the icon again. */
void lede_linux_tray_recolour(void);
