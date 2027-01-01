/* The windows of the Linux app: GTK 3 and WebKitGTK 4.1, the counterpart of objc/macos_ui.m.
 * Nothing of GTK is linked. `LEDE_FNS` names every function this file calls, the table takes its types from the real headers,
 * and a call that forgets the table ends in a linker error. */
#define _GNU_SOURCE
#define G_DISABLE_CAST_CHECKS
#define GDK_DISABLE_DEPRECATION_WARNINGS
#define GLIB_DISABLE_DEPRECATION_WARNINGS
#include <dlfcn.h>
#include <locale.h>
#include <math.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <gdk/gdkx.h>
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>

#include "linux_internal.h"

/* ---- The libraries, loaded when the first window is wanted ---- */
#define LEDE_FNS(X) \
    X(g_main_context_iteration) X(g_main_context_wakeup) X(g_source_new) X(g_source_attach) X(g_source_set_ready_time) \
    X(g_get_monotonic_time) X(g_set_prgname) X(g_set_application_name) \
    X(gdk_set_allowed_backends) X(gdk_set_program_class) X(gtk_disable_setlocale) X(gtk_init_check) \
    X(g_type_check_instance_is_a) X(gtk_widget_get_window)

/* Only there when GTK was built for X11 */
#define LEDE_X11_FNS(X) X(gdk_x11_window_get_type) X(gdk_x11_window_get_xid)

static struct {
#define X(name) __typeof__(name) *name;
    LEDE_FNS(X) LEDE_X11_FNS(X)
#undef X
} G;

static void *g_lib; /* WebKitGTK; dlsym also finds what it depends on: GTK, GDK, GLib, cairo, libsoup, X11 */
static int32_t g_load = LEDE_UI_NOT_TRIED;
static int32_t g_gtk = LEDE_UI_NOT_TRIED;
static char g_reason[256];
static _Atomic bool g_awake; /* somebody called lede_linux_wake since the last pump */
static _Atomic bool g_pumping;
static GtkWidget *g_studio, *g_hud;

static int32_t lede_load(void) {
    if (g_load != LEDE_UI_NOT_TRIED) return g_load;
    g_lib = dlopen("libwebkit2gtk-4.1.so.0", RTLD_LAZY | RTLD_LOCAL);
    if (!g_lib) {
        const char *why = dlerror();
        snprintf(g_reason, sizeof(g_reason), "%s", why ? why : "libwebkit2gtk-4.1.so.0");
        return g_load = LEDE_UI_NO_LIBRARY;
    }
#define X(name) \
    if (!(G.name = (__typeof__(name) *)dlsym(g_lib, #name))) { \
        snprintf(g_reason, sizeof(g_reason), "%s", #name); \
        return g_load = LEDE_UI_OLD_LIBRARY; \
    }
    LEDE_FNS(X)
#undef X
#define X(name) G.name = (__typeof__(name) *)dlsym(g_lib, #name);
    LEDE_X11_FNS(X)
#undef X
    return g_load = LEDE_UI_READY;
}

void *lede_linux_symbol(const char *name) {
    return lede_load() == LEDE_UI_READY ? dlsym(g_lib, name) : NULL;
}

const char *lede_linux_reason(void) { return g_reason; }

static bool lede_has_env(const char *name) {
    const char *value = getenv(name);
    return value && value[0];
}

int32_t lede_linux_gtk_ready(void) {
    if (g_gtk != LEDE_UI_NOT_TRIED) return g_gtk;
    /* GDK would try the usual socket of a Wayland session, which is there over SSH too */
    if (!lede_has_env("DISPLAY") && !lede_has_env("WAYLAND_DISPLAY")) return g_gtk = LEDE_UI_NO_DISPLAY;
    if (lede_load() != LEDE_UI_READY) return g_gtk = g_load;
    /* Blank windows with NVIDIA's driver are a well-known fault of the faster path, and these pages are simple */
    setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1", 0);
    /* Also in a Wayland session: only an X11 window can choose its place, stay on top and let clicks through */
    if (!lede_has_env("GDK_BACKEND")) G.gdk_set_allowed_backends("x11,wayland,*");
    G.g_set_prgname(LEDE_LINUX_APP_ID);
    G.g_set_application_name("Bloodhush");
    G.gdk_set_program_class(LEDE_LINUX_APP_ID);
    /* The language of the person, but numbers as in C: a decimal comma would break JSON and JavaScript */
    G.gtk_disable_setlocale();
    setlocale(LC_ALL, "");
    setlocale(LC_NUMERIC, "C");
    if (!G.gtk_init_check(NULL, NULL)) return g_gtk = LEDE_UI_NO_DISPLAY;
    return g_gtk = LEDE_UI_READY;
}

/* ---- Main loop ---- */
void lede_linux_wake(void) {
    atomic_store(&g_awake, true);
    if (atomic_load(&g_pumping)) G.g_main_context_wakeup(NULL);
}

static gboolean lede_on_deadline(GSource *source, GSourceFunc fn, gpointer data) {
    (void)fn; (void)data;
    G.g_source_set_ready_time(source, -1);
    atomic_store(&g_awake, true);
    return G_SOURCE_CONTINUE;
}

/* Runs GTK until somebody has something for Blood or the time is up. What GTK does for itself in between does not end it. */
int32_t lede_linux_pump(uint32_t timeout_ms) {
    static GSourceFuncs deadline_fns = { .dispatch = lede_on_deadline };
    static GSource *deadline;
    if (g_gtk != LEDE_UI_READY) return -1;
    if (!deadline) {
        deadline = G.g_source_new(&deadline_fns, sizeof(GSource));
        G.g_source_attach(deadline, NULL);
    }
    /* From here on a wake also reaches the sleeping poll; one that came before is in g_awake */
    atomic_store(&g_pumping, true);
    for (int i = 0; i < 64 && G.g_main_context_iteration(NULL, FALSE); i++) {}
    if (timeout_ms > 0 && !atomic_load(&g_awake)) {
        G.g_source_set_ready_time(deadline, G.g_get_monotonic_time() + (gint64)timeout_ms * 1000);
        while (!atomic_load(&g_awake)) G.g_main_context_iteration(NULL, TRUE);
        G.g_source_set_ready_time(deadline, -1);
    }
    atomic_store(&g_awake, false);
    return 0;
}

/* ---- Our own windows ---- */
static unsigned long lede_xid(GtkWidget *w) {
    GdkWindow *win = w ? G.gtk_widget_get_window(w) : NULL;
    if (!win || !G.gdk_x11_window_get_xid || !G.g_type_check_instance_is_a((GTypeInstance *)win, G.gdk_x11_window_get_type())) return 0;
    return G.gdk_x11_window_get_xid(win);
}

unsigned long lede_linux_own_window(void) { return lede_xid(g_studio); }
