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
#include <signal.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <X11/Xatom.h>
#include <gdk/gdkx.h>
#include <glib-unix.h>
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>

#include "linux_internal.h"

/* In src/platform/linux/ui.rs */
bool lede_internal_ui_file(const char *ui_dir, const char *uri, char *path_out, size_t path_len, const char **mime_out);
char *lede_internal_drop_script(const char *uri_list, size_t len); /* NULL: none of them is a local file */
void lede_internal_free(char *text);
void lede_internal_studio_closed(void);
/* Small things about the window, kept in the cache from one start to the next */
#define LEDE_KEPT_GROUND "ground" /* the theme and colour of the Studio's page: "light rgb(245, 245, 247)" */
#define LEDE_KEPT_PLACE "place"   /* x, y, width, height, and 1 when it was maximised */
bool lede_internal_last(const char *what, char *out, size_t out_len);
void lede_internal_keep(const char *what, const char *text);
const uint8_t *lede_internal_icon(int32_t index, size_t *len_out);

/* ---- The libraries, loaded when the first window is wanted ---- */
#define LEDE_FNS(X) \
    /* GLib */ \
    X(g_main_context_iteration) X(g_main_context_wakeup) X(g_source_new) X(g_source_attach) X(g_source_set_ready_time) \
    X(g_get_monotonic_time) X(g_set_prgname) X(g_set_application_name) X(g_timeout_add) X(g_source_remove) X(g_idle_add) \
    X(g_bus_get) X(g_bus_get_finish) X(g_dbus_connection_signal_subscribe) X(g_variant_is_of_type) X(g_variant_get) \
    X(g_unix_signal_add) X(g_free) X(g_strdup_printf) X(g_file_get_contents) X(g_list_free_full) X(g_list_append) \
    X(g_slist_length) X(g_slist_free) X(g_strsplit) X(g_strfreev) X(g_malloc0) X(g_usleep) \
    /* GObject and GIO */ \
    X(g_signal_connect_data) X(g_signal_emit_by_name) X(g_object_new) X(g_object_unref) X(g_object_set) X(g_type_check_instance_is_a) \
    X(g_memory_input_stream_new_from_data) X(g_settings_schema_source_get_default) X(g_settings_schema_source_lookup) \
    X(g_settings_schema_has_key) X(g_settings_schema_unref) X(g_settings_new) X(g_settings_get_string) \
    /* cairo */ \
    X(cairo_region_create_rectangle) X(cairo_region_destroy) \
    /* GDK */ \
    X(gdk_set_allowed_backends) X(gdk_set_program_class) X(gdk_rgba_parse) X(gdk_display_get_default) \
    X(gdk_display_get_default_seat) X(gdk_seat_get_pointer) X(gdk_device_get_position) X(gdk_display_get_monitor_at_point) X(gdk_display_get_monitor_at_window) \
    X(gdk_monitor_get_geometry) X(gdk_monitor_get_workarea) X(gdk_screen_get_default) X(gdk_screen_get_rgba_visual) X(gdk_screen_is_composited) \
    X(gdk_keymap_get_for_display) X(gdk_keymap_get_entries_for_keycode) \
    X(gdk_window_get_state) X(gdk_property_change) X(gdk_window_raise) X(gdk_window_move_resize) X(gdk_atom_intern_static_string) X(gdk_selection_owner_get) \
    X(gdk_drag_context_list_targets) X(gdk_drag_status) X(gdk_pixbuf_new_from_stream) \
    /* GTK */ \
    X(gtk_disable_setlocale) X(gtk_init_check) X(gtk_clipboard_get) X(gtk_window_new) X(gtk_window_set_title) X(gtk_window_set_default_size) \
    X(gtk_window_set_geometry_hints) X(gtk_window_set_position) X(gtk_window_set_icon_list) X(gtk_window_set_startup_id) \
    X(gtk_window_present_with_time) X(gtk_window_deiconify) X(gtk_window_iconify) X(gtk_window_maximize) \
    X(gtk_window_unmaximize) X(gtk_window_begin_move_drag) X(gtk_window_move) X(gtk_window_resize) X(gtk_widget_get_allocated_width) X(gtk_widget_get_allocated_height) X(gtk_window_get_position) \
    X(gtk_window_set_type_hint) X(gtk_window_set_accept_focus) X(gtk_window_set_focus_on_map) X(gtk_window_set_decorated) \
    X(gtk_window_set_keep_above) X(gtk_window_set_skip_taskbar_hint) X(gtk_container_add) X(gtk_widget_show) \
    X(gtk_widget_hide) X(gtk_widget_realize) X(gtk_widget_get_window) X(gtk_widget_get_visible) X(gtk_widget_destroy) \
    X(gtk_widget_set_visual) X(gtk_widget_set_app_paintable) X(gtk_widget_queue_draw) \
    X(gtk_widget_input_shape_combine_region) X(gtk_drag_get_data) X(gtk_drag_finish) X(gtk_selection_data_get_data) \
    X(gtk_selection_data_get_length) X(gtk_file_chooser_native_new) X(gtk_native_dialog_run) \
    X(gtk_settings_get_default) X(gtk_window_set_titlebar) X(gtk_header_bar_new) X(gtk_header_bar_set_title) X(gtk_header_bar_set_show_close_button) \
    X(gtk_widget_set_name) X(gtk_css_provider_new) X(gtk_css_provider_load_from_data) X(gtk_style_context_add_provider_for_screen) \
    X(gtk_file_chooser_set_select_multiple) X(gtk_file_chooser_set_do_overwrite_confirmation) \
    X(gtk_file_chooser_set_current_name) X(gtk_file_chooser_add_filter) X(gtk_file_chooser_get_filenames) \
    X(gtk_file_chooser_get_filename) X(gtk_file_filter_new) X(gtk_file_filter_set_name) X(gtk_file_filter_add_pattern) \
    X(gtk_accelerator_get_default_mod_mask) \
    /* libsoup and WebKitGTK */ \
    X(soup_message_headers_new) X(soup_message_headers_append) X(webkit_web_context_get_type) X(webkit_website_data_manager_new_ephemeral) \
    X(webkit_memory_pressure_settings_new) X(webkit_memory_pressure_settings_free) X(webkit_memory_pressure_settings_set_memory_limit) \
    X(webkit_memory_pressure_settings_set_conservative_threshold) X(webkit_memory_pressure_settings_set_strict_threshold) \
    X(webkit_web_context_register_uri_scheme) X(webkit_web_context_set_cache_model) \
    X(webkit_web_context_get_security_manager) X(webkit_security_manager_register_uri_scheme_as_secure) \
    X(webkit_security_manager_register_uri_scheme_as_cors_enabled) X(webkit_uri_scheme_request_get_uri) \
    X(webkit_uri_scheme_request_finish_with_response) X(webkit_uri_scheme_response_new) \
    X(webkit_uri_scheme_response_set_status) X(webkit_uri_scheme_response_set_content_type) \
    X(webkit_uri_scheme_response_set_http_headers) X(webkit_user_content_manager_new) \
    X(webkit_user_content_manager_add_script) X(webkit_user_script_new) X(webkit_user_script_unref) \
    X(webkit_user_content_manager_register_script_message_handler) X(webkit_javascript_result_get_js_value) \
    X(jsc_value_is_string) X(jsc_value_to_string) X(jsc_value_to_json) X(webkit_settings_new) \
    X(webkit_website_policies_new_with_policies) X(webkit_web_view_get_type) X(webkit_web_view_set_background_color) \
    X(webkit_web_view_load_uri) X(webkit_web_view_evaluate_javascript) X(webkit_web_view_call_async_javascript_function) \
    X(webkit_web_view_call_async_javascript_function_finish) X(webkit_policy_decision_ignore) \
    X(webkit_navigation_policy_decision_get_navigation_action) X(webkit_navigation_action_get_request) \
    X(webkit_uri_request_get_uri) X(webkit_hit_test_result_context_is_editable) \
    X(webkit_hit_test_result_context_is_selection) X(webkit_context_menu_get_items) X(webkit_context_menu_remove) \
    X(webkit_context_menu_item_get_stock_action) X(webkit_context_menu_get_n_items)

/* Only there when GTK was built for X11 */
#define LEDE_X11_FNS(X) \
    X(gdk_x11_display_get_type) X(gdk_x11_window_get_type) X(gdk_x11_window_get_xid) X(gdk_x11_get_server_time) X(gdk_x11_window_set_user_time) X(gdk_x11_window_set_frame_sync_enabled) \
    X(gdk_x11_get_default_xdisplay) X(gdk_x11_get_default_root_xwindow) X(gdk_x11_get_xatom_by_name) X(XSendEvent) X(XFlush) \
    X(XGetWindowProperty) X(XFree) \
    X(XSetIOErrorHandler) X(XSetIOErrorExitHandler)

static struct {
#define X(name) __typeof__(name) *name;
    LEDE_FNS(X) LEDE_X11_FNS(X)
#undef X
} G;

static void *g_lib; /* WebKitGTK; dlsym also finds what it depends on: GTK, GDK, GLib, cairo, libsoup, X11 */
static int32_t g_load = LEDE_UI_NOT_TRIED;
static int32_t g_gtk = LEDE_UI_NOT_TRIED;
static char g_reason[256];
/* One window of the app and the page in it */
typedef struct {
    GtkWidget *window;
    GtkWidget *page;
    const char *uri;
    uint64_t reloads[3]; /* when its page was loaded again after a crash */
    bool down;           /* it crashed too often */
} LedeView;

static LedeView g_studio = { .uri = "bloodhush://app/index.html" };
static LedeView g_hud = { .uri = "bloodhush://app/hud.html" };
static WebKitWebContext *g_web;
static void *g_queues; /* for lede_internal_push_*; NULL after the end */
static char *g_ui_dir;

static _Atomic bool g_awake; /* somebody called lede_linux_wake since the last pump */
static _Atomic bool g_pumping;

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

/* At a log-out the X server can go before the app is told to end: on Wayland it always does. GDK then ends the process on the
   spot, with the running dictation. Instead it counts as SIGTERM does; until then every call on this display does nothing.
   The exit handler needs libX11 1.7 (2020); without it all stays as GDK has it. */
static gboolean lede_on_terminate(gpointer data);

static gboolean lede_end_without_screen(gpointer data) {
    lede_on_terminate(data);
    return G_SOURCE_REMOVE;
}

static int lede_on_screen_gone(Display *x) {
    (void)x;
    return 0;
}

static bool g_screen_gone;

static void lede_after_screen_gone(Display *x, void *data) {
    (void)x; (void)data;
    static bool told;
    g_screen_gone = true;
    if (!told && !g_queues) _exit(1); /* nothing was begun yet */
    if (!told) G.g_idle_add(lede_end_without_screen, NULL);
    told = true;
}

static void lede_outlive_screen(void) {
    GdkDisplay *display = G.gdk_display_get_default();
    if (!G.gdk_x11_display_get_type || !G.XSetIOErrorHandler || !G.XSetIOErrorExitHandler) return;
    if (!G.g_type_check_instance_is_a((GTypeInstance *)display, G.gdk_x11_display_get_type())) return;
    G.XSetIOErrorHandler(lede_on_screen_gone);
    G.XSetIOErrorExitHandler(G.gdk_x11_get_default_xdisplay(), lede_after_screen_gone, NULL);
}

int32_t lede_linux_gtk_ready(void) {
    if (g_gtk != LEDE_UI_NOT_TRIED) return g_gtk;
    /* GDK would try the usual socket of a Wayland session, which is there over SSH too */
    if (!lede_has_env("DISPLAY") && !lede_has_env("WAYLAND_DISPLAY")) return g_gtk = LEDE_UI_NO_DISPLAY;
    if (lede_load() != LEDE_UI_READY) return g_gtk = g_load;
    /* Blank windows with NVIDIA's driver are a well-known fault of the faster path; and on a desktop without a real graphics
       card that path takes twice the memory (361 against 176 MB) and a third longer to the first picture */
    setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1", 0);
    /* JavaScript's collector soon looks only at what is new. The display makes its page anew many times in a dictation, and the
       old elements stayed: 100 MB became 240 in 300 dictations. So it always looks at everything, which is little: 10 ms at most */
    setenv("JSC_useGenerationalGC", "0", 0);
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
    lede_outlive_screen();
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

/* ---- Small things ---- */
#define LEDE_ON(object, signal, handler) \
    G.g_signal_connect_data((object), (signal), G_CALLBACK(handler), NULL, NULL, (GConnectFlags)0)

static GdkWindowState lede_state(const LedeView *v) {
    GdkWindow *win = v->window ? G.gtk_widget_get_window(v->window) : NULL;
    return win ? G.gdk_window_get_state(win) : GDK_WINDOW_STATE_WITHDRAWN;
}

static bool lede_is_seen(const LedeView *v) {
    return v->window && G.gtk_widget_get_visible(v->window)
        && !(lede_state(v) & (GDK_WINDOW_STATE_ICONIFIED | GDK_WINDOW_STATE_WITHDRAWN));
}

static unsigned long lede_xid(const LedeView *v) {
    GdkWindow *win = v->window ? G.gtk_widget_get_window(v->window) : NULL;
    if (!win || !G.gdk_x11_window_get_type) return 0;
    if (!G.g_type_check_instance_is_a((GTypeInstance *)win, G.gdk_x11_window_get_type())) return 0;
    return G.gdk_x11_window_get_xid(win);
}

unsigned long lede_linux_own_window(void) { return lede_xid(&g_studio); }

static void lede_eval(const LedeView *v, const char *js) {
    if (v->page) {
        G.webkit_web_view_evaluate_javascript((WebKitWebView *)v->page, js, -1, NULL, NULL, NULL, NULL, NULL);
    }
}

/* ---- bloodhush://app/... from the ui folder ---- */
static void lede_on_request(WebKitURISchemeRequest *request, gpointer data) {
    (void)data;
    static const char *const headers[][2] = {
        { "Cache-Control", "no-cache" },
        { "Content-Security-Policy",
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; "
          "object-src 'none'; base-uri 'none'; frame-ancestors 'none'" },
        { "X-Content-Type-Options", "nosniff" },
        { "X-Frame-Options", "DENY" },
    };
    const char *uri = G.webkit_uri_scheme_request_get_uri(request);
    char path[4096];
    const char *mime = NULL;
    char *bytes = NULL;
    gsize len = 0;
    bool found = uri && g_ui_dir && lede_internal_ui_file(g_ui_dir, uri, path, sizeof(path), &mime)
        && G.g_file_get_contents(path, &bytes, &len, NULL);
    GInputStream *body = found ? G.g_memory_input_stream_new_from_data(bytes, (gssize)len, G.g_free)
                               : G.g_memory_input_stream_new_from_data("Not Found", 9, NULL);
    WebKitURISchemeResponse *response = G.webkit_uri_scheme_response_new(body, found ? (gint64)len : 9);
    G.webkit_uri_scheme_response_set_status(response, found ? 200 : 404, NULL);
    if (!found) mime = "text/plain; charset=utf-8";
    /* WebKit compares this one letter by letter: a style sheet called "text/css; charset=utf-8" is refused */
    char plain[64];
    snprintf(plain, sizeof(plain), "%.*s", (int)strcspn(mime, ";"), mime);
    G.webkit_uri_scheme_response_set_content_type(response, plain);
    SoupMessageHeaders *h = G.soup_message_headers_new(SOUP_MESSAGE_HEADERS_RESPONSE);
    G.soup_message_headers_append(h, "Content-Type", mime);
    for (size_t i = 0; i < G_N_ELEMENTS(headers); i++) G.soup_message_headers_append(h, headers[i][0], headers[i][1]);
    G.webkit_uri_scheme_response_set_http_headers(response, h); /* takes h */
    G.webkit_uri_scheme_request_finish_with_response(request, response);
    G.g_object_unref(response);
    G.g_object_unref(body);
}

/* ---- The page ---- */
static const char LEDE_BOOT[] =
    "window.__LEDE_IPC__ = function (msg) {"
    "  window.webkit.messageHandlers.bloodhush.postMessage(typeof msg === 'string' ? msg : JSON.stringify(msg));"
    "};"
    "if (!window.__LEDE_ON_MESSAGE__) window.__LEDE_ON_MESSAGE__ = function () {};"
    "(function () {"
    "  function name() {"
    "    if (document.documentElement) document.documentElement.dataset.nativePlatform = 'linux';"
    "    return document.documentElement;"
    "  }"
    "  if (!name()) document.addEventListener('DOMContentLoaded', name, { once: true });"
    "})();";

/* The desktop draws the title bar, and is told how light the page is under it */
static const char LEDE_BOOT_STUDIO[] =
    "document.addEventListener('DOMContentLoaded', function () {"
    "  var last = '';"
    "  function ground() {"
    "    var c = document.documentElement.dataset.theme + ' ' + getComputedStyle(document.body).backgroundColor;"
    "    if (c !== last) window.webkit.messageHandlers.bloodhushGround.postMessage(last = c);"
    "  }"
    "  setTimeout(function () {" /* by now the page knows its settings */
    "    new MutationObserver(ground).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });"
    "    ground();"
    "  }, 150);"
    "}, { once: true });";

/* The page records or tests a shortcut. A key that is pressed meanwhile is no key of the window, until it is let go. */
static struct {
    bool on;
    gint64 ended;
    guint16 key; /* the last one that went down */
    bool taken;  /* it belongs to the recording */
} g_record;

static void lede_on_message(WebKitUserContentManager *manager, WebKitJavascriptResult *result, gpointer data) {
    (void)manager; (void)data;
    JSCValue *value = G.webkit_javascript_result_get_js_value(result);
    char *text = G.jsc_value_is_string(value) ? G.jsc_value_to_string(value) : G.jsc_value_to_json(value, 0);
    /* With the quotes: inside a text they would have a backslash */
    if (text && strstr(text, "\"shortcut.beginCapture\"")) g_record.on = true;
    if (text && strstr(text, "\"shortcut.endCapture\"")) {
        g_record.on = false;
        g_record.ended = G.g_get_monotonic_time();
    }
    if (text && g_queues) lede_internal_push_ipc(g_queues, text, strlen(text));
    G.g_free(text);
}

/* Dark or light as the desktop says. GTK 3 and WebKitGTK do not read GNOME's switch themselves */
static bool g_dark;

static gboolean lede_recolour_tray(gpointer data) {
    (void)data;
    lede_linux_tray_recolour();
    return G_SOURCE_REMOVE;
}

static void lede_on_scheme(GSettings *desktop, const char *key, gpointer data) {
    GtkSettings *gtk = G.gtk_settings_get_default();
    char *scheme = G.g_settings_get_string(desktop, key);
    bool dark = scheme && !strcmp(scheme, "prefer-dark");
    if (dark != g_dark) G.g_timeout_add(1500, lede_recolour_tray, NULL); /* when the panel has its new colours */
    g_dark = dark;
    /* At the start "default" leaves it to GTK's own settings file. After a change that file is old: GTK reads it once. */
    if (dark || !data) G.g_object_set(gtk, "gtk-application-prefer-dark-theme", dark, NULL);
    G.g_free(scheme);
}

static void lede_follow_scheme(void) {
    const char *name = "org.gnome.desktop.interface", *key = "color-scheme";
    GSettingsSchemaSource *source = G.g_settings_schema_source_get_default();
    GSettingsSchema *schema = source ? G.g_settings_schema_source_lookup(source, name, TRUE) : NULL;
    if (!schema) return;
    if (G.g_settings_schema_has_key(schema, key)) {
        GSettings *desktop = G.g_settings_new(name); /* kept: it tells of every change */
        LEDE_ON(desktop, "changed::color-scheme", lede_on_scheme);
        lede_on_scheme(desktop, key, (gpointer)key);
    }
    G.g_settings_schema_unref(schema);
}

/* The title bar belongs to the desktop. GNOME draws it as light or dark as the whole session and not as the window asks, a
   white bar over a dark page; there it is GTK's header bar, with the same buttons in the same places */
static GtkCssProvider *g_colours; /* of the window and its bar */

static bool lede_on_gnome(void) {
    const char *desktop = getenv("XDG_CURRENT_DESKTOP");
    return desktop && strstr(desktop, "GNOME");
}

/* Does the desktop say that it draws shadows for a window with a bar of its own? */
static bool lede_shell_ready(void) {
    Display *x = G.gdk_x11_get_default_xdisplay();
    Atom kind, wanted = G.gdk_x11_get_xatom_by_name("_GTK_FRAME_EXTENTS");
    int format = 0;
    unsigned long count = 0, rest;
    unsigned char *known = NULL;
    bool found = false;
    G.XGetWindowProperty(x, G.gdk_x11_get_default_root_xwindow(), G.gdk_x11_get_xatom_by_name("_NET_SUPPORTED"), 0, 1024, False,
                         XA_ATOM, &kind, &format, &count, &rest, &known);
    for (unsigned long i = 0; known && format == 32 && i < count; i++) found |= ((Atom *)known)[i] == wanted;
    if (known) G.XFree(known);
    return found && G.gdk_screen_is_composited(G.gdk_screen_get_default());
}

/* Started by the log-in, the app is there before GNOME Shell is. GTK asks once, when the window is made, whether it may have a
   shadow and round corners; asked too early it draws a square grey frame until the app ends. At any other start this takes
   no time. */
static void lede_await_shell(void) {
    if (!lede_on_gnome() || !G.gdk_x11_display_get_type || !G.XGetWindowProperty || !G.XFree) return;
    if (!G.g_type_check_instance_is_a((GTypeInstance *)G.gdk_display_get_default(), G.gdk_x11_display_get_type())) return;
    for (gint64 until = G.g_get_monotonic_time() + 5000000; !g_screen_gone && !lede_shell_ready() && G.g_get_monotonic_time() < until;) {
        while (G.g_main_context_iteration(NULL, FALSE)) {} /* GDK hears of the shell here */
        G.g_usleep(10000);
    }
}

static void lede_make_bar(const char *title) {
    if (!lede_on_gnome()) return;
    GtkWidget *bar = G.gtk_header_bar_new();
    G.gtk_widget_set_name(bar, "bloodhush-bar");
    G.gtk_header_bar_set_title((GtkHeaderBar *)bar, title);
    G.gtk_header_bar_set_show_close_button((GtkHeaderBar *)bar, TRUE);
    G.gtk_widget_show(bar);
    G.gtk_window_set_titlebar((GtkWindow *)g_studio.window, bar);
}

/* What is seen before the page is drawn, and at the edge while the window is made larger; and the title bar */
static void lede_set_ground(const GdkRGBA *c) {
    G.webkit_web_view_set_background_color((WebKitWebView *)g_studio.page, c);
    bool dark = 0.3 * c->red + 0.6 * c->green + 0.1 * c->blue < 0.5;
    int ink = dark ? 255 : 0;
    char *css = G.g_strdup_printf(
        "#bloodhush, #bloodhush-bar { background: rgb(%d,%d,%d); }"
        "#bloodhush-bar { color: rgba(%d,%d,%d,.85); min-height: 38px; padding: 0 8px;"
        " border: none; box-shadow: none; text-shadow: none; }"
        "#bloodhush-bar:backdrop { color: rgba(%d,%d,%d,.5); }"
        "#bloodhush-bar button.titlebutton { color: inherit; }",
        (int)(c->red * 255 + .5), (int)(c->green * 255 + .5), (int)(c->blue * 255 + .5), ink, ink, ink, ink, ink, ink);
    G.gtk_css_provider_load_from_data(g_colours, css, -1, NULL);
    G.g_free(css);
    GdkWindow *win = lede_xid(&g_studio) ? G.gtk_widget_get_window(g_studio.window) : NULL;
    if (!win) return;
    const char *variant = dark ? "dark" : "light"; /* for the desktops that listen */
    G.gdk_property_change(win, G.gdk_atom_intern_static_string("_GTK_THEME_VARIANT"), G.gdk_atom_intern_static_string("UTF8_STRING"),
                          8, GDK_PROP_MODE_REPLACE, (const guchar *)variant, (gint)strlen(variant));
}

/* "light rgb(245, 245, 247)": the colour, and the theme when asked for */
static bool lede_read_ground(const char *text, char theme[32], GdkRGBA *color) {
    int at = 0;
    return sscanf(text, "%31[a-z] %n", theme, &at) == 1 && at && G.gdk_rgba_parse(color, text + at) && color->alpha == 1.0;
}

static void lede_on_ground(WebKitUserContentManager *manager, WebKitJavascriptResult *result, gpointer data) {
    (void)manager; (void)data;
    char *text = G.jsc_value_to_string(G.webkit_javascript_result_get_js_value(result)), theme[32];
    GdkRGBA c;
    if (text && lede_read_ground(text, theme, &c)) {
        lede_set_ground(&c);
        lede_internal_keep(LEDE_KEPT_GROUND, text);
    }
    G.g_free(text);
}

/* Nothing but the app's own pages opens in its windows */
static gboolean lede_on_policy(WebKitWebView *page, WebKitPolicyDecision *decision, WebKitPolicyDecisionType type, gpointer data) {
    (void)page; (void)data;
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
    WebKitNavigationAction *action =
        G.webkit_navigation_policy_decision_get_navigation_action((WebKitNavigationPolicyDecision *)decision);
    const char *uri = G.webkit_uri_request_get_uri(G.webkit_navigation_action_get_request(action));
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION && uri && !strncmp(uri, "bloodhush://app/", 16)) return FALSE;
    G.webkit_policy_decision_ignore(decision);
    return TRUE;
}

/* Cut, copy and paste where there is text, and no browser menu */
static gboolean lede_on_menu(WebKitWebView *page, WebKitContextMenu *menu, GdkEvent *event, WebKitHitTestResult *hit, gpointer data) {
    (void)page; (void)event; (void)data;
    if (!G.webkit_hit_test_result_context_is_editable(hit) && !G.webkit_hit_test_result_context_is_selection(hit)) return TRUE;
    for (GList *next, *i = G.webkit_context_menu_get_items(menu); i; i = next) {
        next = i->next;
        WebKitContextMenuAction action = G.webkit_context_menu_item_get_stock_action((WebKitContextMenuItem *)i->data);
        if (action < WEBKIT_CONTEXT_MENU_ACTION_COPY || action > WEBKIT_CONTEXT_MENU_ACTION_SELECT_ALL) {
            G.webkit_context_menu_remove(menu, (WebKitContextMenuItem *)i->data);
        }
    }
    return G.webkit_context_menu_get_n_items(menu) == 0;
}

static gboolean lede_on_page_event(GtkWidget *page, GdkEvent *event, gpointer data) {
    (void)page; (void)data;
    return event->type == GDK_TOUCHPAD_PINCH; /* an app is not zoomed by two fingers */
}

/* A page that crashes again and again stays down until its window is opened again: 3 times in 10 seconds at most */
static void lede_on_crash(WebKitWebView *page, WebKitWebProcessTerminationReason reason, gpointer data) {
    (void)reason;
    LedeView *v = data;
    uint64_t now = lede_internal_now_ms();
    int oldest = 0;
    for (int i = 1; i < 3; i++) if (v->reloads[i] < v->reloads[oldest]) oldest = i;
    if (v->reloads[oldest] && now - v->reloads[oldest] <= 10000) {
        v->down = true;
        return;
    }
    v->reloads[oldest] = now;
    G.webkit_web_view_load_uri(page, v->uri);
}

static void lede_make_page(LedeView *v, const char *extra) {
    WebKitUserContentManager *bridge = G.webkit_user_content_manager_new();
    LEDE_ON(bridge, "script-message-received::bloodhush", lede_on_message);
    LEDE_ON(bridge, "script-message-received::bloodhushGround", lede_on_ground);
    G.webkit_user_content_manager_register_script_message_handler(bridge, "bloodhush");
    G.webkit_user_content_manager_register_script_message_handler(bridge, "bloodhushGround");
    for (int i = 0; i < 2; i++) {
        const char *source = i ? extra : LEDE_BOOT;
        if (!source) continue;
        WebKitUserScript *script = G.webkit_user_script_new(source, WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
                                                            WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, NULL, NULL);
        G.webkit_user_content_manager_add_script(bridge, script);
        G.webkit_user_script_unref(script);
    }
    if (!g_web) {
        /* By itself WebKit cleans up at a third of the computer's memory, at most of 3 GB. Now it does at 80 MB, and
           thoroughly at 140. It looks every 30 s, and counts the shared libraries too */
        WebKitMemoryPressureSettings *memory = G.webkit_memory_pressure_settings_new();
        G.webkit_memory_pressure_settings_set_memory_limit(memory, 400);
        G.webkit_memory_pressure_settings_set_strict_threshold(memory, 0.35);
        G.webkit_memory_pressure_settings_set_conservative_threshold(memory, 0.2);
        WebKitWebsiteDataManager *nothing_kept = G.webkit_website_data_manager_new_ephemeral();
        g_web = (WebKitWebContext *)G.g_object_new(G.webkit_web_context_get_type(), "website-data-manager", nothing_kept,
                                                   "memory-pressure-settings", memory, NULL);
        G.g_object_unref(nothing_kept);
        G.webkit_memory_pressure_settings_free(memory);
        G.webkit_web_context_set_cache_model(g_web, WEBKIT_CACHE_MODEL_DOCUMENT_VIEWER);
        G.webkit_web_context_register_uri_scheme(g_web, "bloodhush", lede_on_request, NULL, NULL);
        WebKitSecurityManager *rules = G.webkit_web_context_get_security_manager(g_web);
        G.webkit_security_manager_register_uri_scheme_as_secure(rules, "bloodhush");
        G.webkit_security_manager_register_uri_scheme_as_cors_enabled(rules, "bloodhush");
    }
    WebKitSettings *settings = G.webkit_settings_new();
    G.g_object_set(settings, "enable-page-cache", FALSE, "enable-webgl", FALSE, "enable-html5-database", FALSE,
                   "enable-media-stream", FALSE, "enable-fullscreen", FALSE, "default-charset", "utf-8", NULL);
    WebKitWebsitePolicies *policies = G.webkit_website_policies_new_with_policies("autoplay", WEBKIT_AUTOPLAY_ALLOW, NULL);
    /* The display lives in the web process of the Studio: that saves 30 MB of 206 and starting a second one */
    bool first = v == &g_studio;
    v->page = G.g_object_new(G.webkit_web_view_get_type(), "user-content-manager", bridge, "settings", settings,
                             "website-policies", policies, first ? "web-context" : "related-view",
                             first ? (void *)g_web : (void *)g_studio.page, NULL);
    G.g_object_unref(policies);
    G.g_object_unref(settings);
    G.g_object_unref(bridge);
    LEDE_ON(v->page, "decide-policy", lede_on_policy);
    LEDE_ON(v->page, "context-menu", lede_on_menu);
    LEDE_ON(v->page, "event", lede_on_page_event);
    G.g_signal_connect_data(v->page, "web-process-terminated", G_CALLBACK(lede_on_crash), v, NULL, (GConnectFlags)0);
}

/* ---- Dropped files: the page gets their real paths, which WebKit would hide from it ---- */
static struct {
    GdkDragContext *context; /* the drag that was asked for its files */
    char *script;            /* what the page is told when they are dropped; NULL when none of them is a local file */
    bool answered;
    guint forget;
} g_drag;

static void lede_drag_end(void) {
    if (g_drag.forget) G.g_source_remove(g_drag.forget);
    g_drag.forget = 0;
    if (g_drag.script) lede_eval(&g_studio, "document.getElementById('file-dropzone')?.classList.remove('is-dragover')");
    lede_internal_free(g_drag.script);
    g_drag.context = NULL;
    g_drag.script = NULL;
    g_drag.answered = false;
}

static gboolean lede_forget_drag(gpointer data) {
    (void)data;
    g_drag.forget = 0;
    lede_drag_end();
    return G_SOURCE_REMOVE;
}

static bool lede_has_files(GdkDragContext *context) {
    GdkAtom files = G.gdk_atom_intern_static_string("text/uri-list");
    for (GList *i = G.gdk_drag_context_list_targets(context); i; i = i->next) if (i->data == (gpointer)files) return true;
    return false;
}

static gboolean lede_on_drag_motion(GtkWidget *page, GdkDragContext *context, gint x, gint y, guint time, gpointer data) {
    (void)x; (void)y; (void)data;
    if (!lede_has_files(context)) return FALSE; /* text goes its usual way */
    if (g_drag.context != context) {
        lede_drag_end();
        g_drag.context = context;
        G.gtk_drag_get_data(page, context, G.gdk_atom_intern_static_string("text/uri-list"), time);
    }
    G.gdk_drag_status(context, g_drag.script || !g_drag.answered ? GDK_ACTION_COPY : 0, time);
    return TRUE;
}

static void lede_on_drag_data(GtkWidget *page, GdkDragContext *context, gint x, gint y, GtkSelectionData *selection, guint info,
                              guint time, gpointer data) {
    (void)page; (void)x; (void)y; (void)info; (void)time; (void)data;
    if (g_drag.context != context || g_drag.answered) return;
    g_drag.answered = true;
    gint len = G.gtk_selection_data_get_length(selection);
    if (len > 0) g_drag.script = lede_internal_drop_script((const char *)G.gtk_selection_data_get_data(selection), (size_t)len);
    if (g_drag.script) lede_eval(&g_studio, "document.getElementById('file-dropzone')?.classList.add('is-dragover')");
}

static void lede_on_drag_leave(GtkWidget *page, GdkDragContext *context, guint time, gpointer data) {
    (void)page; (void)time; (void)data;
    /* GTK also says "leave" right before "drop", so what was learned is forgotten a moment later */
    if (g_drag.context == context && !g_drag.forget) g_drag.forget = G.g_idle_add(lede_forget_drag, NULL);
}

static gboolean lede_on_drag_drop(GtkWidget *page, GdkDragContext *context, gint x, gint y, guint time, gpointer data) {
    (void)page; (void)x; (void)y; (void)data;
    if (!lede_has_files(context)) return FALSE;
    bool take = g_drag.context == context && g_drag.script;
    if (take) lede_eval(&g_studio, g_drag.script);
    G.gtk_drag_finish(context, take, FALSE, time);
    lede_drag_end();
    return TRUE;
}

/* ---- Studio ---- */
static void lede_hide_studio(void);

static gboolean lede_on_close(GtkWidget *window, GdkEvent *event, gpointer data) {
    (void)event; (void)data;
    if (window != g_studio.window) {
        G.gtk_widget_hide(window);
        return TRUE;
    }
    lede_hide_studio();
    lede_internal_studio_closed();
    return TRUE;
}

/* The letter of a key in lower case, also where the keyboard writes another alphabet: then the one it has beside it */
static guint lede_letter(const GdkEventKey *key) {
    guint letter = key->keyval < 0x100 ? key->keyval : 0;
    guint *others = NULL;
    gint count = 0;
    GdkKeymap *map = G.gdk_keymap_get_for_display(G.gdk_display_get_default());
    if (!letter && G.gdk_keymap_get_entries_for_keycode(map, key->hardware_keycode, NULL, &others, &count)) {
        for (gint i = 0; i < count && !letter; i++) if (others[i] < 0x100) letter = others[i];
        G.g_free(others);
    }
    return letter >= 'A' && letter <= 'Z' ? letter + 32 : letter;
}

/* Before the page has the key. Under X11 the app hears a key before its window does: the recording may just be over. */
static gboolean lede_on_any_key(GtkWidget *window, GdkEventKey *key, gpointer data) {
    (void)window; (void)data;
    if (key->type == GDK_KEY_RELEASE) {
        if (key->hardware_keycode == g_record.key) g_record.key = 0;
    } else if (key->hardware_keycode != g_record.key) {
        g_record.key = key->hardware_keycode;
        g_record.taken = g_record.on || (g_record.ended && G.g_get_monotonic_time() - g_record.ended < 300 * 1000);
    }
    return FALSE;
}

/* Ctrl+W closes the window and Ctrl+Q quits, as everywhere. The page has every key first: where it takes one, this is not
   called */
static gboolean lede_on_key(GtkWidget *window, GdkEventKey *key, gpointer data) {
    if (g_record.taken && key->hardware_keycode == g_record.key) return FALSE;
    if ((key->state & G.gtk_accelerator_get_default_mod_mask()) != GDK_CONTROL_MASK) return FALSE;
    switch (lede_letter(key)) {
        case 'w': return lede_on_close(window, NULL, data);
        case 'q':
            if (g_queues) lede_internal_push_tray_cmd(g_queues, LEDE_TRAY_CMD_QUIT);
            lede_linux_wake();
            return TRUE;
        default: return FALSE;
    }
}

static gboolean lede_set_icon(gpointer data) {
    (void)data;
    if (g_screen_gone) return G_SOURCE_REMOVE; /* larger than Xlib's buffer, which nothing empties any more: it would wait for ever */
    GList *icons = NULL;
    for (int i = 0; i < 2; i++) {
        size_t len = 0;
        const uint8_t *png = lede_internal_icon(i, &len);
        GInputStream *in = G.g_memory_input_stream_new_from_data(png, (gssize)len, NULL);
        GdkPixbuf *icon = G.gdk_pixbuf_new_from_stream(in, NULL, NULL);
        G.g_object_unref(in);
        if (icon) icons = G.g_list_append(icons, icon);
    }
    G.gtk_window_set_icon_list((GtkWindow *)g_studio.window, icons);
    G.g_list_free_full(icons, G.g_object_unref);
    return G_SOURCE_REMOVE;
}

/* The monitor the person looks at: where the pointer is */
static GdkMonitor *lede_monitor(void) {
    GdkDisplay *display = G.gdk_display_get_default();
    gint x = 0, y = 0;
    G.gdk_device_get_position(G.gdk_seat_get_pointer(G.gdk_display_get_default_seat(display)), NULL, &x, &y);
    return G.gdk_display_get_monitor_at_point(display, x, y);
}

/* The clock of the X server, which the desktop compares wishes by */
static guint32 lede_now(void) {
    return lede_xid(&g_studio) ? G.gdk_x11_get_server_time(G.gtk_widget_get_window(g_studio.window)) : GDK_CURRENT_TIME;
}

static void lede_place_studio(void);

/* To the front, with the keyboard. Desktops refuse that to a window whose wish is older than the person's last click, so the
   wish gets the time of now; and it is repeated the way a taskbar asks, which is always granted. */
static void lede_present(LedeView *v, const char *startup_id) {
    if (v->down) {
        v->down = false;
        G.webkit_web_view_load_uri((WebKitWebView *)v->page, v->uri);
    }
    GtkWindow *window = (GtkWindow *)v->window;
    guint32 now = GDK_CURRENT_TIME;
    if (!G.gtk_widget_get_visible(v->window)) lede_place_studio();
    G.gtk_widget_realize(v->window);
    unsigned long xid = lede_xid(v);
    if (xid) {
        now = lede_now();
        G.gdk_x11_window_set_user_time(G.gtk_widget_get_window(v->window), now);
    }
    if (startup_id && startup_id[0]) G.gtk_window_set_startup_id(window, startup_id);
    G.gtk_window_deiconify(window);
    G.gtk_window_present_with_time(window, now);
    if (xid) {
        Display *x = G.gdk_x11_get_default_xdisplay();
        XEvent ask = { .xclient = { .type = ClientMessage, .window = xid, .format = 32,
                                    .message_type = G.gdk_x11_get_xatom_by_name("_NET_ACTIVE_WINDOW"),
                                    .data.l = { 2, now, 0, 0, 0 } } };
        G.XSendEvent(x, G.gdk_x11_get_default_root_xwindow(), False, SubstructureRedirectMask | SubstructureNotifyMask, &ask);
        G.XFlush(x);
    }
}

static GtkNativeDialog *g_dialog; /* the open file dialog: the app waits in it */

/* The log-out. It is no question, so the core saves what is running and ends; but not while a dialog waits for a person */
static gboolean lede_on_terminate(gpointer data) {
    (void)data;
    if (g_queues) lede_internal_push_tray_cmd(g_queues, LEDE_TRAY_CMD_END);
    if (g_dialog) G.g_signal_emit_by_name(g_dialog, "response", GTK_RESPONSE_CANCEL);
    lede_linux_wake();
    return G_SOURCE_CONTINUE;
}

/* The screen was locked: a dictation must not go on there, and its text has no place to go. GNOME tells it by the second
   name, KDE by the first, the others by their own. */
static void lede_on_locked(GDBusConnection *bus, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                           GVariant *args, gpointer data) {
    (void)bus; (void)from; (void)path; (void)face; (void)signal; (void)data;
    gboolean locked = FALSE;
    if (G.g_variant_is_of_type(args, (const GVariantType *)"(b)")) G.g_variant_get(args, "(b)", &locked);
    lede_linux_keys_locked(locked);
    if (!locked || !g_queues) return;
    lede_internal_push_tray_cmd(g_queues, LEDE_TRAY_CMD_LOCKED);
    lede_linux_wake();
}

static void lede_on_bus(GObject *source, GAsyncResult *result, gpointer data) {
    (void)source; (void)data;
    static const char *const names[] = { "org.freedesktop.ScreenSaver", "org.gnome.ScreenSaver", "org.cinnamon.ScreenSaver",
                                         "org.mate.ScreenSaver", "org.xfce.ScreenSaver" };
    GDBusConnection *bus = G.g_bus_get_finish(result, NULL); /* kept until the end */
    for (size_t i = 0; bus && i < sizeof names / sizeof *names; i++) {
        G.g_dbus_connection_signal_subscribe(bus, NULL, names[i], "ActiveChanged", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE,
                                             lede_on_locked, NULL, NULL);
    }
}

/* The room for the Studio on a monitor, and no larger least size than that. After a change the monitor is right before the
   work area is, so both are asked */
static GdkRectangle lede_studio_room(GdkMonitor *monitor) {
    GdkRectangle room = { 0, 0, 1024, 768 }, all = room;
    if (monitor) {
        G.gdk_monitor_get_workarea(monitor, &room);
        G.gdk_monitor_get_geometry(monitor, &all);
    }
    room.width = MIN(room.width, all.width);
    room.height = MIN(room.height, all.height - 32) - 40; /* for the title bar */
    GdkGeometry least = { .min_width = MIN(860, MIN(room.width, all.width - 100)), .min_height = MIN(560, room.height) };
    G.gtk_window_set_geometry_hints((GtkWindow *)g_studio.window, NULL, &least, GDK_HINT_MIN_SIZE);
    return room;
}

/* Another scale or another screen. GDK keeps the size in its own units, so with twice the scale a maximised window is twice as
   large as the screen; and GNOME maximises no window whose least size is larger than the screen. So first the least size is
   told, and a moment later the window is made to fit */
static struct {
    guint timer;
    int step;
    bool later;        /* it is minimised: when it is opened */
    gint w, h, given;  /* the size the person chose, and the width it was given where that had no room */
} g_fit;

/* Of the window when it is not maximised. The page knows its size; gtk_window_get_size miscounts the shadow after a change of
   the scale, and GTK itself may drop the width of the shadow then */
static void lede_note_size(void) {
    gint w = G.gtk_widget_get_allocated_width(g_studio.page);
    if (w < 300 || (g_fit.given && ABS(w - g_fit.given) < 64)) return; /* not shown yet, or not changed by the person */
    g_fit.w = w;
    g_fit.h = G.gtk_widget_get_allocated_height(g_studio.page);
}

/* ---- Where the window was ---- */
static struct {
    gint x, y; /* when it is not maximised */
    bool known, maximised;
    guint timer;
} g_place;

static void lede_place_read(void) {
    char text[64];
    int maximised = 0;
    if (!lede_internal_last(LEDE_KEPT_PLACE, text, sizeof(text))) return;
    g_place.known = sscanf(text, "%d %d %d %d %d", &g_place.x, &g_place.y, &g_fit.w, &g_fit.h, &maximised) == 5
        && g_fit.w >= 300 && g_fit.h >= 200;
    if (!g_place.known) g_fit.w = g_fit.h = 0;
    g_place.maximised = g_place.known && maximised;
}

static gboolean lede_place_keep(gpointer data) {
    (void)data;
    GdkWindowState state = lede_state(&g_studio);
    if (g_fit.timer) return G_SOURCE_CONTINUE; /* it is being made to fit */
    g_place.timer = 0;
    if (g_screen_gone || !lede_is_seen(&g_studio) || state & GDK_WINDOW_STATE_FULLSCREEN) return G_SOURCE_REMOVE;
    g_place.maximised = state & GDK_WINDOW_STATE_MAXIMIZED;
    /* At half of the screen it keeps the place it had before, as the desktop does */
    if (!(state & (GDK_WINDOW_STATE_MAXIMIZED | GDK_WINDOW_STATE_TILED | GDK_WINDOW_STATE_LEFT_TILED | GDK_WINDOW_STATE_RIGHT_TILED
                   | GDK_WINDOW_STATE_TOP_TILED | GDK_WINDOW_STATE_BOTTOM_TILED))) {
        lede_note_size();
        G.gtk_window_get_position((GtkWindow *)g_studio.window, &g_place.x, &g_place.y);
        g_place.known = true;
    }
    if (!g_place.known || !g_fit.w) return G_SOURCE_REMOVE;
    char text[64];
    snprintf(text, sizeof(text), "%d %d %d %d %d", g_place.x, g_place.y, g_fit.w, g_fit.h, g_place.maximised);
    lede_internal_keep(LEDE_KEPT_PLACE, text);
    return G_SOURCE_REMOVE;
}

/* Moved or resized: written down when it stands still */
static gboolean lede_on_configure(GtkWidget *window, GdkEvent *event, gpointer data) {
    (void)window; (void)event; (void)data;
    if (g_place.timer) G.g_source_remove(g_place.timer);
    g_place.timer = G.g_timeout_add(400, lede_place_keep, NULL);
    return FALSE;
}

static void lede_place_now(void) {
    if (!g_place.timer || g_fit.timer) return;
    G.g_source_remove(g_place.timer);
    lede_place_keep(NULL);
}

static void lede_hide_studio(void) {
    lede_place_now();
    G.gtk_widget_hide(g_studio.window);
}

/* Before it is shown: where it was, on a screen that is there now. A Wayland window cannot choose, so there the desktop does */
static void lede_place_studio(void) {
    if (!g_place.known || !lede_xid(&g_studio)) return;
    gint x = g_place.x, y = g_place.y;
    GdkRectangle room =
        lede_studio_room(G.gdk_display_get_monitor_at_point(G.gdk_display_get_default(), x + g_fit.w / 2, y + g_fit.h / 2));
    x = MAX(room.x, MIN(x, room.x + room.width - g_fit.w));
    y = MAX(room.y, MIN(y, room.y + room.height - g_fit.h));
    G.gtk_window_move((GtkWindow *)g_studio.window, x, y);
}

static void lede_shrink_studio(GtkWindow *window, GdkRectangle room) {
    gint h = MIN(g_fit.h, room.height), x = 0, y = 0;
    g_fit.given = MIN(g_fit.w, room.width);
    if (!g_fit.given) return;
    G.gtk_window_resize(window, g_fit.given, h);
    if (!lede_xid(&g_studio)) return;
    G.gtk_window_get_position(window, &x, &y);
    gint left = MAX(room.x, MIN(x, room.x + room.width - g_fit.given)), top = MAX(room.y, MIN(y, room.y + room.height - h));
    if (left != x || top != y) G.gtk_window_move(window, left, top);
}

static gboolean lede_fit_studio(gpointer data) {
    (void)data;
    GtkWindow *window = (GtkWindow *)g_studio.window;
    GdkWindow *win = G.gtk_widget_get_window(g_studio.window);
    GdkRectangle room = lede_studio_room(G.gdk_display_get_monitor_at_window(G.gdk_display_get_default(), win));
    GdkWindowState state = lede_state(&g_studio);
    /* One request a step: the window manager has answered the last one by then */
    switch (g_fit.step++) {
        case 0: return G_SOURCE_CONTINUE;
        case 1:
            if (state & GDK_WINDOW_STATE_ICONIFIED) {
                g_fit.later = true;
                break;
            }
            if (state & GDK_WINDOW_STATE_MAXIMIZED) {
                G.gtk_window_unmaximize(window);
                return G_SOURCE_CONTINUE;
            }
            lede_note_size();
            lede_shrink_studio(window, room);
            break;
        case 2: lede_shrink_studio(window, room); return G_SOURCE_CONTINUE;
        default: G.gtk_window_maximize(window);
    }
    g_fit.timer = 0;
    return G_SOURCE_REMOVE;
}

static void lede_on_screen(void) {
    if (g_fit.timer && g_fit.step > 1) return; /* it is being made to fit */
    if (g_fit.timer) G.g_source_remove(g_fit.timer);
    g_fit.step = 0;
    g_fit.timer = G.g_timeout_add(200, lede_fit_studio, NULL); /* several changes come together */
}

static gboolean lede_on_state(GtkWidget *window, GdkEventWindowState *event, gpointer data) {
    (void)window; (void)data;
    if (!g_fit.timer && event->changed_mask & event->new_window_state & GDK_WINDOW_STATE_MAXIMIZED) lede_note_size();
    if (g_fit.later && !(event->new_window_state & GDK_WINDOW_STATE_ICONIFIED)) {
        g_fit.later = false;
        lede_on_screen();
    }
    return FALSE;
}

static void lede_on_copy(GtkClipboard *clipboard, GdkEvent *event, gpointer data) {
    (void)clipboard; (void)event; (void)data;
    if (G.gdk_selection_owner_get(G.gdk_atom_intern_static_string("CLIPBOARD"))) lede_linux_clip_adopt(); /* one of our windows */
}

int32_t lede_linux_open_studio(void *queues, const char *ui_dir, int32_t width, int32_t height, const char *title,
                               const char *startup_id) {
    if (lede_linux_gtk_ready() != LEDE_UI_READY) return LEDE_ERR_UNSUPPORTED;
    if (!g_studio.window) {
        g_queues = queues;
        g_ui_dir = G.g_strdup_printf("%s", ui_dir);
        G.g_unix_signal_add(SIGTERM, lede_on_terminate, NULL);
        G.g_unix_signal_add(SIGINT, lede_on_terminate, NULL);
        G.g_unix_signal_add(SIGHUP, lede_on_terminate, NULL);
        G.g_bus_get(G_BUS_TYPE_SESSION, NULL, lede_on_bus, NULL);
        lede_await_shell();

        /* The window is there before its page: in the page's last colour, or at the very first start in that of the desktop.
           The page too starts in its last theme, before it has read the settings */
        char last[64], theme[32];
        GdkRGBA ground;
        bool known = lede_internal_last(LEDE_KEPT_GROUND, last, sizeof(last)) && lede_read_ground(last, theme, &ground);
        char *boot = known ? G.g_strdup_printf("document.documentElement.dataset.theme = '%s';%s", theme, LEDE_BOOT_STUDIO) : NULL;
        lede_make_page(&g_studio, boot ? boot : LEDE_BOOT_STUDIO);
        G.g_free(boot);
        G.webkit_web_view_load_uri((WebKitWebView *)g_studio.page, g_studio.uri); /* its process starts while the window is made */
        lede_follow_scheme();
        if (!known) G.gdk_rgba_parse(&ground, g_dark ? "#0a0a0a" : "#f5f5f7");

        GtkWindow *window = (GtkWindow *)(g_studio.window = G.gtk_window_new(GTK_WINDOW_TOPLEVEL));
        if (!title || !title[0]) title = "Bloodhush";
        G.gtk_window_set_title(window, title);
        G.gtk_widget_set_name(g_studio.window, "bloodhush");
        g_colours = G.gtk_css_provider_new();
        G.gtk_style_context_add_provider_for_screen(G.gdk_screen_get_default(), (GtkStyleProvider *)g_colours,
                                                    GTK_STYLE_PROVIDER_PRIORITY_APPLICATION);
        lede_make_bar(title);
        lede_place_read();
        if (g_place.known) {
            width = g_fit.w;
            height = g_fit.h;
        }
        GdkRectangle room = lede_studio_room(
            g_place.known ? G.gdk_display_get_monitor_at_point(G.gdk_display_get_default(), g_place.x + width / 2, g_place.y + height / 2)
                          : lede_monitor());
        G.gtk_window_set_default_size(window, MIN(width > 0 ? width : 1080, room.width), MIN(height > 0 ? height : 720, room.height));
        if (g_place.known && width > room.width) g_fit.given = room.width; /* its own size comes back on a larger screen */
        if (!g_place.known) G.gtk_window_set_position(window, GTK_WIN_POS_CENTER);
        if (g_place.maximised) G.gtk_window_maximize(window);
        G.gtk_container_add((GtkContainer *)window, g_studio.page);
        LEDE_ON(window, "delete-event", lede_on_close);
        LEDE_ON(window, "window-state-event", lede_on_state);
        LEDE_ON(window, "configure-event", lede_on_configure);
        LEDE_ON(window, "key-press-event", lede_on_any_key);
        LEDE_ON(window, "key-release-event", lede_on_any_key);
        G.g_signal_connect_data(window, "key-press-event", G_CALLBACK(lede_on_key), NULL, NULL, G_CONNECT_AFTER);
        LEDE_ON(window, "notify::scale-factor", lede_on_screen);
        LEDE_ON(G.gdk_screen_get_default(), "monitors-changed", lede_on_screen);
        LEDE_ON(G.gdk_screen_get_default(), "size-changed", lede_on_screen);
        LEDE_ON(G.gtk_clipboard_get(G.gdk_atom_intern_static_string("CLIPBOARD")), "owner-change", lede_on_copy);
        LEDE_ON(g_studio.page, "drag-motion", lede_on_drag_motion);
        LEDE_ON(g_studio.page, "drag-leave", lede_on_drag_leave);
        LEDE_ON(g_studio.page, "drag-drop", lede_on_drag_drop);
        LEDE_ON(g_studio.page, "drag-data-received", lede_on_drag_data);
        G.gtk_widget_show(g_studio.page);
        G.gtk_widget_realize(g_studio.window);
        lede_set_ground(&ground);
        G.g_idle_add(lede_set_icon, NULL);
    }
    lede_present(&g_studio, startup_id);
    return LEDE_OK;
}

int32_t lede_linux_show_studio(int32_t visible, const char *startup_id) {
    if (!g_studio.window) return LEDE_ERR_UNSUPPORTED;
    if (visible) lede_present(&g_studio, startup_id);
    else lede_hide_studio();
    return LEDE_OK;
}

int32_t lede_linux_window_action(int32_t action) {
    if (!g_studio.window) return LEDE_ERR_UNSUPPORTED;
    GtkWindow *window = (GtkWindow *)g_studio.window;
    switch (action) {
        case LEDE_WIN_ACTION_START_DRAG: {
            gint x = 0, y = 0;
            G.gdk_device_get_position(G.gdk_seat_get_pointer(G.gdk_display_get_default_seat(G.gdk_display_get_default())), NULL, &x, &y);
            G.gtk_window_begin_move_drag(window, 1, x, y, lede_now());
            return LEDE_OK;
        }
        case LEDE_WIN_ACTION_TOGGLE_ZOOM:
            if (lede_state(&g_studio) & GDK_WINDOW_STATE_MAXIMIZED) G.gtk_window_unmaximize(window);
            else G.gtk_window_maximize(window);
            return LEDE_OK;
        case LEDE_WIN_ACTION_MINIMIZE: G.gtk_window_iconify(window); return LEDE_OK;
        case LEDE_WIN_ACTION_CLOSE_TO_TRAY: lede_hide_studio(); return LEDE_OK;
        default: return LEDE_ERR_INVALID_ARG;
    }
}

/* ---- The floating display (HUD) ---- */
static struct {
    int32_t anchor; /* LEDE_HUD_ANCHOR_* */
    int w, h;       /* the size the page asked for */
    bool wanted;
    bool click_through;
    bool drawn;     /* the page has drawn its new state since the window came up */
    guint turn, timer;
} g_show = { .w = 368, .h = 48 };

/* The page of the notch keeps its size and its place, so that nothing in it moves when its shape opens */
#define LEDE_NOTCH_PAGE_W 560
#define LEDE_NOTCH_PAGE_H 180

static void lede_place_hud(int32_t x, int32_t y) {
    GdkMonitor *monitor = lede_monitor();
    if (!monitor) return;
    GdkRectangle all, room;
    G.gdk_monitor_get_geometry(monitor, &all);
    G.gdk_monitor_get_workarea(monitor, &room);
    bool notch = g_show.anchor == LEDE_HUD_ANCHOR_MACBOOK_NOTCH;
    int w = notch ? MAX(g_show.w, LEDE_NOTCH_PAGE_W) : g_show.w, h = notch ? MAX(g_show.h, LEDE_NOTCH_PAGE_H) : g_show.h;
    int left = room.x + (room.width - w) / 2, top = room.y + room.height - h - 28;
    if (notch) {
        left = all.x + (all.width - w) / 2;
        top = all.y;
    } else if (x >= 0 && y >= 0 && (x || y)) {
        left = x;
        top = y;
    } else if (g_show.anchor == LEDE_HUD_ANCHOR_BOTTOM_END) {
        left = room.x + room.width - w - 24;
        top = room.y + room.height - h - 24;
    } else if (g_show.anchor == LEDE_HUD_ANCHOR_SIDE_DOCK) {
        left = room.x + room.width - w - 18;
        top = room.y + (room.height - h) / 2;
    }
    /* GTK moves at once and resizes later; between the two it would jump */
    if (!lede_xid(&g_hud)) G.gtk_window_move((GtkWindow *)g_hud.window, left, top);
    G.gtk_window_resize((GtkWindow *)g_hud.window, w, h);
    if (lede_xid(&g_hud)) G.gdk_window_move_resize(G.gtk_widget_get_window(g_hud.window), left, top, w, h);
    /* The window takes clicks only where its shape is */
    cairo_rectangle_int_t hit = { (w - g_show.w) / 2, 0, g_show.click_through ? 0 : g_show.w, g_show.click_through ? 0 : g_show.h };
    cairo_region_t *region = G.cairo_region_create_rectangle(&hit);
    G.gtk_widget_input_shape_combine_region(g_hud.window, region);
    G.cairo_region_destroy(region);
}

static void lede_tell_hud(void) {
    char js[640];
    snprintf(js, sizeof(js),
             "(function(d){window.__LEDE_NOTCH__={hasNotch:false,width:0,height:0,anchor:%d};"
             "if(d){d.style.setProperty('--bloodhush-notch-width','200px');d.style.setProperty('--bloodhush-notch-height','32px');"
             "d.setAttribute('data-has-notch','false');d.setAttribute('data-hud-anchor','%d');}"
             "if(window.__HUD_SIZED__)window.__HUD_SIZED__(%d,%d);})(document.documentElement)",
             g_show.anchor, g_show.anchor, g_show.w, g_show.h);
    lede_eval(&g_hud, js);
}

static void lede_on_hud_load(WebKitWebView *page, WebKitLoadEvent event, gpointer data) {
    (void)page; (void)data;
    if (event == WEBKIT_LOAD_FINISHED) lede_tell_hud();
}

/* Until the page has drawn the new state its last picture is the text of the dictation before, so nothing is drawn at all */
static gboolean lede_on_hud_draw(GtkWidget *page, cairo_t *cr, gpointer data) {
    (void)page; (void)cr; (void)data;
    return !g_show.drawn;
}

static void lede_reveal_hud(void) {
    if (g_show.timer) G.g_source_remove(g_show.timer);
    g_show.timer = 0;
    g_show.drawn = true;
    G.gtk_widget_queue_draw(g_hud.page);
}

static gboolean lede_on_hud_late(gpointer data) {
    (void)data;
    g_show.timer = 0;
    lede_reveal_hud();
    return G_SOURCE_REMOVE;
}

static void lede_on_hud_settled(GObject *page, GAsyncResult *result, gpointer turn) {
    JSCValue *value = G.webkit_web_view_call_async_javascript_function_finish((WebKitWebView *)page, result, NULL);
    if (value) G.g_object_unref(value);
    if (GPOINTER_TO_UINT(turn) == g_show.turn && !g_show.drawn) lede_reveal_hud();
}

static void lede_show_hud(void) {
    if (!G.gtk_widget_get_visible(g_hud.window)) {
        g_show.drawn = false;
        g_show.turn++;
        G.gtk_widget_show(g_hud.window);
        G.webkit_web_view_call_async_javascript_function(
            (WebKitWebView *)g_hud.page, "if (window.__HUD_SETTLED__) await window.__HUD_SETTLED__();", -1, NULL, NULL, NULL,
            NULL, lede_on_hud_settled, GUINT_TO_POINTER(g_show.turn));
        g_show.timer = G.g_timeout_add(250, lede_on_hud_late, NULL);
    }
    G.gdk_window_raise(G.gtk_widget_get_window(g_hud.window));
}

static void lede_hide_hud(void) {
    if (g_show.timer) G.g_source_remove(g_show.timer);
    g_show.timer = 0;
    g_show.turn++;
    G.gtk_widget_hide(g_hud.window);
    lede_eval(&g_hud, "document.documentElement.dispatchEvent(new PointerEvent('pointerleave'))");
}

static void lede_on_monitors(GdkScreen *screen, gpointer data) {
    (void)screen; (void)data;
    if (g_show.wanted) lede_place_hud(-1, -1);
}

/* Makes the window and loads its page. It stays unseen until lede_linux_set_hud. */
int32_t lede_linux_open_hud(int32_t x, int32_t y, int32_t width, int32_t height) {
    if (!g_studio.window) return LEDE_ERR_UNSUPPORTED;
    if (width > 0) g_show.w = width;
    if (height > 0) g_show.h = height;
    if (!g_hud.window) {
        lede_make_page(&g_hud, NULL);
        G.webkit_web_view_set_background_color((WebKitWebView *)g_hud.page, &(GdkRGBA){ 0, 0, 0, 0 });
        /* Under X11 a popup is no business of the window manager: it stands where it is put, above full-screen windows too,
           and never gets the keyboard. Wayland has no such window for an app, so there it is a small plain one. */
        bool x11 = lede_xid(&g_studio) != 0;
        GtkWindow *window = (GtkWindow *)(g_hud.window = G.gtk_window_new(x11 ? GTK_WINDOW_POPUP : GTK_WINDOW_TOPLEVEL));
        G.gtk_window_set_title(window, "Bloodhush HUD");
        G.gtk_window_set_type_hint(window, GDK_WINDOW_TYPE_HINT_NOTIFICATION);
        G.gtk_window_set_accept_focus(window, FALSE);
        G.gtk_window_set_focus_on_map(window, FALSE);
        G.gtk_window_set_decorated(window, FALSE);
        G.gtk_window_set_keep_above(window, TRUE);
        G.gtk_window_set_skip_taskbar_hint(window, TRUE);
        GdkVisual *clear = G.gdk_screen_get_rgba_visual(G.gdk_screen_get_default());
        if (clear) G.gtk_widget_set_visual(g_hud.window, clear);
        G.gtk_widget_set_app_paintable(g_hud.window, TRUE);
        G.gtk_container_add((GtkContainer *)window, g_hud.page);
        LEDE_ON(window, "delete-event", lede_on_close);
        LEDE_ON(g_hud.page, "load-changed", lede_on_hud_load);
        LEDE_ON(g_hud.page, "draw", lede_on_hud_draw);
        LEDE_ON(G.gdk_screen_get_default(), "monitors-changed", lede_on_monitors);
        LEDE_ON(G.gdk_screen_get_default(), "size-changed", lede_on_monitors);
        G.webkit_web_view_load_uri((WebKitWebView *)g_hud.page, g_hud.uri);
        G.gtk_widget_show(g_hud.page);
        G.gtk_widget_realize(g_hud.window);
        /* GDK draws again only when the compositor has confirmed the last picture. To a window that it does not manage, and
           whose first picture is empty, mutter never does, and the display would stay unseen. */
        if (lede_xid(&g_hud)) G.gdk_x11_window_set_frame_sync_enabled(G.gtk_widget_get_window(g_hud.window), FALSE);
    }
    lede_place_hud(x, y);
    return LEDE_OK;
}

int32_t lede_linux_set_hud(int32_t visible, int32_t click_through, int32_t x, int32_t y, int32_t width, int32_t height) {
    if (!g_hud.window) return LEDE_ERR_UNSUPPORTED;
    if (width > 0) g_show.w = width;
    if (height > 0) g_show.h = height;
    g_show.wanted = visible != 0;
    g_show.click_through = click_through != 0;
    lede_place_hud(x, y);
    if (visible) {
        lede_show_hud();
        lede_tell_hud();
    } else {
        lede_hide_hud();
    }
    return LEDE_OK;
}

int32_t lede_linux_hud_set_anchor(int32_t anchor) {
    if (anchor < LEDE_HUD_ANCHOR_BOTTOM_CENTER || anchor > LEDE_HUD_ANCHOR_SIDE_DOCK) return LEDE_ERR_INVALID_ARG;
    g_show.anchor = anchor;
    if (g_hud.window) {
        lede_place_hud(-1, -1);
        lede_tell_hud();
    }
    return LEDE_OK;
}

/* ---- Messages to the pages ---- */
int32_t lede_linux_send(int32_t target, const char *js) {
    bool seen_only = (target & LEDE_TARGET_VISIBLE_ONLY) != 0;
    int32_t to = target & ~LEDE_TARGET_VISIBLE_ONLY;
    if (to != LEDE_TARGET_HUD && (!seen_only || lede_is_seen(&g_studio))) lede_eval(&g_studio, js);
    if (to != LEDE_TARGET_STUDIO && (!seen_only || lede_is_seen(&g_hud))) lede_eval(&g_hud, js);
    return LEDE_OK;
}

/* ---- File dialogs ---- */
static GtkFileChooserNative *lede_dialog(const char *title, GtkFileChooserAction action, const char *accept) {
    GtkWindow *parent = lede_is_seen(&g_studio) ? (GtkWindow *)g_studio.window : NULL;
    return G.gtk_file_chooser_native_new(title, parent, action, accept, "_Cancel");
}

static bool lede_ask(GtkFileChooserNative *dialog) {
    g_dialog = (GtkNativeDialog *)dialog;
    bool yes = G.gtk_native_dialog_run(g_dialog) == GTK_RESPONSE_ACCEPT;
    g_dialog = NULL;
    return yes;
}

/* `patterns`: "*.wav\n*.mp3", or "". The answer is for lede_linux_free; NULL when the person chose nothing. */
char **lede_linux_choose_files(const char *patterns, int32_t many) {
    if (lede_linux_gtk_ready() != LEDE_UI_READY) return NULL;
    GtkFileChooserNative *dialog = lede_dialog("Open Recordings", GTK_FILE_CHOOSER_ACTION_OPEN, "_Open");
    GtkFileChooser *chooser = (GtkFileChooser *)dialog;
    G.gtk_file_chooser_set_select_multiple(chooser, many != 0);
    if (patterns[0]) {
        GtkFileFilter *filter = G.gtk_file_filter_new();
        G.gtk_file_filter_set_name(filter, "Recordings");
        char **list = G.g_strsplit(patterns, "\n", -1);
        for (char **p = list; *p; p++) G.gtk_file_filter_add_pattern(filter, *p);
        G.g_strfreev(list);
        G.gtk_file_chooser_add_filter(chooser, filter);
    }
    char **paths = NULL;
    if (lede_ask(dialog)) {
        GSList *files = G.gtk_file_chooser_get_filenames(chooser);
        guint n = G.g_slist_length(files), at = 0;
        paths = G.g_malloc0((n + 1) * sizeof(char *));
        for (GSList *i = files; i; i = i->next) paths[at++] = i->data;
        G.g_slist_free(files);
    }
    G.g_object_unref(dialog);
    return paths;
}

char **lede_linux_choose_save(const char *name) {
    if (lede_linux_gtk_ready() != LEDE_UI_READY) return NULL;
    GtkFileChooserNative *dialog = lede_dialog("Save", GTK_FILE_CHOOSER_ACTION_SAVE, "_Save");
    GtkFileChooser *chooser = (GtkFileChooser *)dialog;
    G.gtk_file_chooser_set_do_overwrite_confirmation(chooser, TRUE);
    G.gtk_file_chooser_set_current_name(chooser, name);
    char **paths = NULL;
    if (lede_ask(dialog)) {
        paths = G.g_malloc0(2 * sizeof(char *));
        paths[0] = G.gtk_file_chooser_get_filename(chooser);
    }
    G.g_object_unref(dialog);
    return paths;
}

void lede_linux_free(char **paths) {
    if (paths) G.g_strfreev(paths);
}

/* ---- The end ---- */
void lede_linux_shutdown(void) {
    g_queues = NULL;
    if (g_gtk != LEDE_UI_READY) return;
    if (g_studio.window) lede_place_now();
    if (g_hud.window) G.gtk_widget_destroy(g_hud.window);
    if (g_studio.window) G.gtk_widget_destroy(g_studio.window);
    g_hud.window = g_hud.page = g_studio.window = g_studio.page = NULL;
}
