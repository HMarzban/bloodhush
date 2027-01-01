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
void lede_internal_bump_active_app_gen(void);

/* Implemented in linux_ui.c. 0 when GTK and WebKitGTK are loaded and a display is open. Main thread only. */
int32_t lede_linux_gtk_ready(void);
/* Wakes lede_linux_pump_events. From any thread. */
void lede_linux_wake(void);
/* The XID of the Studio or HUD window, or 0: to tell our own window from others. */
unsigned long lede_linux_own_window(void);
