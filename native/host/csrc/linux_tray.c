/* The item beside the clock: a StatusNotifierItem with a DBusMenu, spoken over GDBus. That is what the AppIndicator
 * extension of Ubuntu, KDE, XFCE, Cinnamon and waybar read, and needs no library beyond the GLib that GTK brings.
 * It lives on a thread with its own main context and its own connection: the menu opens also while the app loads a model,
 * and a slow or missing session bus costs the start nothing. Clicks only push into the queue. */
#define _GNU_SOURCE
#define G_DISABLE_CAST_CHECKS
#include <dlfcn.h>
#include <errno.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include <gio/gio.h>

#include "linux_internal.h"

/* Implemented in platform/linux */
void lede_linux_tray_clicked(uint32_t cmd_id);
void lede_linux_tray_token(const char *token);

#define TRAY_FNS(X) \
    X(g_main_context_new) X(g_main_context_unref) X(g_main_context_push_thread_default) X(g_main_context_pop_thread_default) \
    X(g_main_context_invoke) X(g_main_loop_new) X(g_main_loop_run) X(g_main_loop_quit) X(g_main_loop_unref) \
    X(g_dbus_address_get_for_bus_sync) X(g_dbus_connection_new_for_address_sync) X(g_dbus_node_info_new_for_xml) \
    X(g_dbus_node_info_unref) X(g_dbus_connection_register_object) X(g_dbus_connection_emit_signal) \
    X(g_dbus_connection_call) X(g_dbus_connection_call_finish) X(g_dbus_connection_signal_subscribe) \
    X(g_dbus_connection_close_sync) X(g_dbus_method_invocation_return_value) X(g_dbus_method_invocation_return_error_literal) \
    X(g_dbus_error_quark) X(g_bus_own_name_on_connection) X(g_bus_unown_name) X(g_bus_watch_name_on_connection) X(g_bus_unwatch_name) \
    X(g_variant_new) X(g_variant_get) X(g_variant_get_child) X(g_variant_get_child_value) X(g_variant_n_children) \
    X(g_variant_unref) X(g_variant_builder_init) X(g_variant_builder_add) X(g_variant_builder_end) \
    X(g_object_unref) X(g_free)

static struct {
#define X(name) __typeof__(name) *name;
    TRAY_FNS(X)
#undef X
} T;

#define VT(type) ((const GVariantType *)(type)) /* G_VARIANT_TYPE calls a function that is not linked */

#define ITEM_PATH "/StatusNotifierItem"
#define ITEM_IFACE "org.kde.StatusNotifierItem"
#define MENU_PATH "/StatusNotifierItem/Menu"
#define MENU_IFACE "com.canonical.dbusmenu"
#define WATCHER "org.kde.StatusNotifierWatcher"

static const char XML[] =
    "<node><interface name='" ITEM_IFACE "'>"
    "<property name='Category' type='s' access='read'/><property name='Id' type='s' access='read'/>"
    "<property name='Title' type='s' access='read'/><property name='Status' type='s' access='read'/>"
    "<property name='WindowId' type='i' access='read'/><property name='IconThemePath' type='s' access='read'/>"
    "<property name='IconName' type='s' access='read'/><property name='IconAccessibleDesc' type='s' access='read'/>"
    "<property name='ToolTip' type='(sa(iiay)ss)' access='read'/>"
    "<property name='Menu' type='o' access='read'/><property name='ItemIsMenu' type='b' access='read'/>"
    "<property name='XAyatanaLabel' type='s' access='read'/><property name='XAyatanaLabelGuide' type='s' access='read'/>"
    /* No Activate on purpose: a click opens the menu, as on the Mac. With it, Ubuntu waits for a second click first. */
    "<method name='ProvideXdgActivationToken'><arg name='token' type='s' direction='in'/></method>"
    "<signal name='NewIcon'/><signal name='NewToolTip'/><signal name='NewStatus'><arg type='s'/></signal>"
    "<signal name='XAyatanaNewLabel'><arg type='s'/><arg type='s'/></signal>"
    "</interface><interface name='" MENU_IFACE "'>"
    "<property name='Version' type='u' access='read'/><property name='TextDirection' type='s' access='read'/>"
    "<property name='Status' type='s' access='read'/><property name='IconThemePath' type='as' access='read'/>"
    "<method name='GetLayout'><arg type='i' direction='in'/><arg type='i' direction='in'/><arg type='as' direction='in'/>"
    "<arg type='u' direction='out'/><arg type='(ia{sv}av)' direction='out'/></method>"
    "<method name='GetGroupProperties'><arg type='ai' direction='in'/><arg type='as' direction='in'/>"
    "<arg type='a(ia{sv})' direction='out'/></method>"
    "<method name='GetProperty'><arg type='i' direction='in'/><arg type='s' direction='in'/><arg type='v' direction='out'/></method>"
    "<method name='Event'><arg type='i' direction='in'/><arg type='s' direction='in'/><arg type='v' direction='in'/><arg type='u' direction='in'/></method>"
    "<method name='EventGroup'><arg type='a(isvu)' direction='in'/><arg type='ai' direction='out'/></method>"
    "<method name='AboutToShow'><arg type='i' direction='in'/><arg type='b' direction='out'/></method>"
    "<method name='AboutToShowGroup'><arg type='ai' direction='in'/><arg type='ai' direction='out'/><arg type='ai' direction='out'/></method>"
    "<signal name='LayoutUpdated'><arg type='u'/><arg type='i'/></signal>"
    "</interface></node>";

/* The same words as the menu of the Mac (objc/macos_ui.m) */
static const struct { int32_t id; const char *label; uint32_t cmd; } MENU[] = {
    {1, "Start / Stop Dictation", LEDE_TRAY_CMD_TOGGLE_DICTATION},
    {2, "Show Studio", LEDE_TRAY_CMD_OPEN_STUDIO},
    {3, "Show / Hide Floating HUD", LEDE_TRAY_CMD_TOGGLE_HUD},
    {4, NULL, 0},
    {5, "Quit Bloodhush", LEDE_TRAY_CMD_QUIT},
};
#define MENU_COUNT (sizeof(MENU) / sizeof(MENU[0]))

/* The Bloodhush mark on its 16 grid, as vectors, so it is sharp at every scale. "-symbolic" lets the desktop colour it for a
 * light or a dark panel; the class is what GTK and GNOME (error) or KDE (ColorScheme-NegativeText) paint red. */
#define SVG_HEAD "<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16'>" \
    "<style id='current-color-scheme' type='text/css'>.ColorScheme-Text{color:#bebebe}.ColorScheme-NegativeText{color:#e01b24}</style>" \
    "<path class='ColorScheme-Text' fill='currentColor' d='M2 2h2v10H2zM5 4h2v7H5zM7 9h5v2H7zM8 2h2v6H8zM10 6h4v2h-4z'/>"
#define RED "class='error ColorScheme-NegativeText' fill='currentColor'"
#define SOLID "d='M2 12h12v2H2z'/></svg>"
#define DOTS "d='M2 12h2v2H2zM7 12h2v2H7zM12 12h2v2H12z'/></svg>"
#define PLAIN "class='ColorScheme-Text' fill='currentColor'"
static const struct { const char *name, *svg, *label, *says; } STATES[] = {
    [LEDE_TRAY_IDLE] = {"bloodhush-idle-symbolic", SVG_HEAD "<path " PLAIN " " SOLID, "", "Bloodhush"},
    [LEDE_TRAY_LISTENING] = {"bloodhush-live-symbolic", SVG_HEAD "<path " RED " " SOLID, "", "Bloodhush, listening"},
    [LEDE_TRAY_PROCESSING] = {"bloodhush-busy-symbolic", SVG_HEAD "<path " PLAIN " " DOTS, "...", "Bloodhush, busy"},
    [LEDE_TRAY_MEETING] = {"bloodhush-live-symbolic", NULL, "MTG", "Bloodhush, meeting"},
    [LEDE_TRAY_ERROR] = {"bloodhush-error-symbolic", SVG_HEAD "<path " RED " " DOTS, "!", "Bloodhush, something is wrong"},
};
#define STATE_COUNT ((int32_t)(sizeof(STATES) / sizeof(STATES[0])))

static pthread_mutex_t g_mu = PTHREAD_MUTEX_INITIALIZER; /* g_state, g_tip, g_ctx, g_loop, g_stop */
static int32_t g_state;
static char g_tip[256];
static GMainContext *g_ctx;
static GMainLoop *g_loop;
static bool g_stop;

static pthread_t g_thread;
static bool g_started;
static _Atomic bool g_shown; /* a desktop shows the item right now */

/* Only used on the tray's thread */
static GDBusConnection *g_bus;
static char g_icons[200];
static char g_name[64];
static int32_t g_last_state;
static uint32_t g_note;

static void clicked(int32_t id) {
    for (size_t i = 0; i < MENU_COUNT; i++)
        if (MENU[i].id == id && MENU[i].cmd) lede_linux_tray_clicked(MENU[i].cmd);
}

/* ---- The menu ---- */
static GVariant *item_props(int32_t id) {
    GVariantBuilder b;
    T.g_variant_builder_init(&b, VT("a{sv}"));
    if (id == 0) T.g_variant_builder_add(&b, "{sv}", "children-display", T.g_variant_new("s", "submenu"));
    for (size_t i = 0; i < MENU_COUNT; i++) {
        if (MENU[i].id != id) continue;
        if (MENU[i].label) T.g_variant_builder_add(&b, "{sv}", "label", T.g_variant_new("s", MENU[i].label));
        else T.g_variant_builder_add(&b, "{sv}", "type", T.g_variant_new("s", "separator"));
    }
    return T.g_variant_builder_end(&b);
}

static bool item_known(int32_t id) { return id >= 0 && id <= (int32_t)MENU_COUNT; }

static GVariant *layout(int32_t id, int32_t depth) {
    GVariantBuilder kids;
    T.g_variant_builder_init(&kids, VT("av"));
    if (id == 0 && depth != 0)
        for (size_t i = 0; i < MENU_COUNT; i++) T.g_variant_builder_add(&kids, "v", layout(MENU[i].id, 0));
    return T.g_variant_new("(i@a{sv}@av)", id, item_props(id), T.g_variant_builder_end(&kids));
}

static void unknown(GDBusMethodInvocation *inv, const char *what) {
    T.g_dbus_method_invocation_return_error_literal(inv, T.g_dbus_error_quark(), G_DBUS_ERROR_INVALID_ARGS, what);
}

static void menu_event(GVariant *ev) { /* (isvu) */
    int32_t id = 0;
    const char *what = NULL;
    T.g_variant_get(ev, "(i&s@vu)", &id, &what, NULL, NULL);
    if (what && !strcmp(what, "clicked")) clicked(id);
}

static void on_call(GDBusConnection *bus, const gchar *sender, const gchar *path, const gchar *iface, const gchar *method,
                    GVariant *args, GDBusMethodInvocation *inv, gpointer data) {
    (void)bus, (void)sender, (void)path, (void)iface, (void)data;
    int32_t id = 0;
    if (!strcmp(method, "ProvideXdgActivationToken")) {
        const char *token = NULL;
        T.g_variant_get(args, "(&s)", &token);
        if (token) lede_linux_tray_token(token);
        T.g_dbus_method_invocation_return_value(inv, NULL);
    } else if (!strcmp(method, "GetLayout")) {
        int32_t depth = -1;
        T.g_variant_get(args, "(ii@as)", &id, &depth, NULL);
        if (!item_known(id)) { unknown(inv, "no such item"); return; }
        T.g_dbus_method_invocation_return_value(inv, T.g_variant_new("(u@(ia{sv}av))", 1u, layout(id, depth)));
    } else if (!strcmp(method, "GetGroupProperties")) {
        GVariant *ids = T.g_variant_get_child_value(args, 0);
        GVariantBuilder b;
        T.g_variant_builder_init(&b, VT("a(ia{sv})"));
        size_t n = T.g_variant_n_children(ids);
        for (int32_t i = 0; i < (n ? (int32_t)n : (int32_t)MENU_COUNT + 1); i++) { /* none asked for means all */
            id = i;
            if (n) T.g_variant_get_child(ids, (gsize)i, "i", &id);
            if (item_known(id)) T.g_variant_builder_add(&b, "(i@a{sv})", id, item_props(id));
        }
        T.g_variant_unref(ids);
        T.g_dbus_method_invocation_return_value(inv, T.g_variant_new("(@a(ia{sv}))", T.g_variant_builder_end(&b)));
    } else if (!strcmp(method, "GetProperty")) {
        const char *name = NULL;
        T.g_variant_get(args, "(i&s)", &id, &name);
        for (size_t i = 0; i < MENU_COUNT; i++) {
            if (MENU[i].id != id || !name) continue;
            const char *value = !strcmp(name, "label") ? MENU[i].label : !strcmp(name, "type") && !MENU[i].label ? "separator" : NULL;
            if (!value) break;
            T.g_dbus_method_invocation_return_value(inv, T.g_variant_new("(v)", T.g_variant_new("s", value)));
            return;
        }
        unknown(inv, "no such property");
    } else if (!strcmp(method, "Event")) {
        menu_event(args);
        T.g_dbus_method_invocation_return_value(inv, NULL);
    } else if (!strcmp(method, "EventGroup")) {
        GVariant *events = T.g_variant_get_child_value(args, 0);
        for (gsize i = 0; i < T.g_variant_n_children(events); i++) {
            GVariant *ev = T.g_variant_get_child_value(events, i);
            menu_event(ev);
            T.g_variant_unref(ev);
        }
        T.g_variant_unref(events);
        T.g_dbus_method_invocation_return_value(inv, T.g_variant_new("(ai)", NULL));
    } else if (!strcmp(method, "AboutToShow")) {
        T.g_dbus_method_invocation_return_value(inv, T.g_variant_new("(b)", FALSE));
    } else if (!strcmp(method, "AboutToShowGroup")) {
        T.g_dbus_method_invocation_return_value(inv, T.g_variant_new("(aiai)", NULL, NULL));
    } else {
        unknown(inv, method);
    }
}

/* ---- The item ---- */
static int32_t state_now(char tip[static 256]) {
    pthread_mutex_lock(&g_mu);
    int32_t state = g_state;
    memcpy(tip, g_tip, 256);
    pthread_mutex_unlock(&g_mu);
    return state;
}

static GVariant *on_get(GDBusConnection *bus, const gchar *sender, const gchar *path, const gchar *iface, const gchar *prop,
                        GError **error, gpointer data) {
    (void)bus, (void)sender, (void)path, (void)error, (void)data;
    if (!strcmp(iface, MENU_IFACE)) {
        if (!strcmp(prop, "Version")) return T.g_variant_new("u", 3u);
        if (!strcmp(prop, "TextDirection")) return T.g_variant_new("s", "ltr"); /* the words are English */
        if (!strcmp(prop, "Status")) return T.g_variant_new("s", "normal");
        return T.g_variant_new("as", NULL);
    }
    char tip[256];
    int32_t state = state_now(tip);
    if (!strcmp(prop, "Category")) return T.g_variant_new("s", "ApplicationStatus");
    if (!strcmp(prop, "Id") || !strcmp(prop, "Title")) return T.g_variant_new("s", *prop == 'I' ? "bloodhush" : "Bloodhush");
    if (!strcmp(prop, "Status")) return T.g_variant_new("s", "Active");
    if (!strcmp(prop, "WindowId")) return T.g_variant_new("i", 0);
    if (!strcmp(prop, "IconThemePath")) return T.g_variant_new("s", g_icons);
    if (!strcmp(prop, "IconName")) return T.g_variant_new("s", STATES[state].name);
    if (!strcmp(prop, "IconAccessibleDesc")) return T.g_variant_new("s", STATES[state].says);
    if (!strcmp(prop, "ToolTip")) return T.g_variant_new("(sa(iiay)ss)", "", NULL, tip, "");
    if (!strcmp(prop, "Menu")) return T.g_variant_new("o", MENU_PATH);
    if (!strcmp(prop, "ItemIsMenu")) return T.g_variant_new("b", TRUE);
    if (!strcmp(prop, "XAyatanaLabel")) return T.g_variant_new("s", STATES[state].label);
    return T.g_variant_new("s", ""); /* XAyatanaLabelGuide */
}

static void emit(const char *signal, GVariant *args) {
    T.g_dbus_connection_emit_signal(g_bus, NULL, ITEM_PATH, ITEM_IFACE, signal, args, NULL);
}

/* ---- A notification of the desktop, one at a time. A click on it opens the window ---- */
#define NOTES "org.freedesktop.Notifications"
#define NOTES_PATH "/org/freedesktop/Notifications"

static void on_noted(GObject *bus, GAsyncResult *res, gpointer data) {
    (void)data;
    GVariant *ok = T.g_dbus_connection_call_finish((GDBusConnection *)bus, res, NULL);
    if (!ok) return;
    T.g_variant_get(ok, "(u)", &g_note);
    T.g_variant_unref(ok);
}

static void on_note_signal(GDBusConnection *bus, const gchar *sender, const gchar *path, const gchar *iface, const gchar *signal,
                           GVariant *args, gpointer data) {
    (void)bus, (void)sender, (void)path, (void)iface, (void)data;
    uint32_t id = 0;
    const char *text = NULL;
    T.g_variant_get(args, "(u&s)", &id, &text);
    if (!g_note || id != g_note) return;
    if (!strcmp(signal, "ActivationToken")) lede_linux_tray_token(text);
    else lede_linux_tray_clicked(LEDE_TRAY_CMD_OPEN_STUDIO);
}

static void note(const char *title, const char *text) {
    static bool listening;
    if (!listening) {
        T.g_dbus_connection_signal_subscribe(g_bus, NOTES, NOTES, "ActivationToken", NOTES_PATH, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_note_signal, NULL, NULL);
        T.g_dbus_connection_signal_subscribe(g_bus, NOTES, NOTES, "ActionInvoked", NOTES_PATH, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_note_signal, NULL, NULL);
    }
    listening = true;
    GVariantBuilder actions, hints;
    T.g_variant_builder_init(&actions, VT("as"));
    T.g_variant_builder_add(&actions, "s", "default");
    T.g_variant_builder_add(&actions, "s", "Show Studio");
    T.g_variant_builder_init(&hints, VT("a{sv}"));
    T.g_variant_builder_add(&hints, "{sv}", "desktop-entry", T.g_variant_new("s", LEDE_LINUX_APP_ID));
    T.g_dbus_connection_call(g_bus, NOTES, NOTES_PATH, NOTES, "Notify",
        T.g_variant_new("(susssasa{sv}i)", "Bloodhush", g_note, LEDE_LINUX_APP_ID, title, text, &actions, &hints, -1),
        NULL, G_DBUS_CALL_FLAGS_NONE, 5000, NULL, on_noted, NULL);
}

/* For a desktop that shows no item */
static gboolean note_hidden(gpointer data) {
    (void)data;
    if (g_bus && !atomic_load(&g_shown)) note("Bloodhush is still running", "Open it again to see its window. Quit is in Settings.");
    return FALSE;
}

/* With the style "Tray" there is no display, and GNOME shows the "!" beside the item but not its tooltip. So what the tooltip
   says about a text that was only copied comes as a notification, and goes when the next dictation begins. The tooltip of any
   other error only points to the window. */
static void note_state(int32_t state, const char *tip) {
    static const char lead[] = "Bloodhush — ", elsewhere[] = "The Dictate page says what is wrong";
    static char told[256]; /* what the notification says; the same state can be told twice */
    const char *words = strncmp(tip, lead, sizeof(lead) - 1) ? tip : tip + sizeof(lead) - 1;
    if (state == LEDE_TRAY_ERROR && *words && strcmp(words, elsewhere)) {
        if (!strcmp(words, told)) return;
        snprintf(told, sizeof(told), "%s", words);
        note("Dictation", words);
    } else if (*told && state != LEDE_TRAY_IDLE) {
        *told = 0;
        T.g_dbus_connection_call(g_bus, NOTES, NOTES_PATH, NOTES, "CloseNotification", T.g_variant_new("(u)", g_note), NULL,
                                 G_DBUS_CALL_FLAGS_NONE, 5000, NULL, NULL, NULL);
    }
}

/* The signals of the item's own interface only say that something is new. GNOME's extension then asks for it when its shell
 * has nothing else to do, and on X11 that can be never while the floating display moves: the icon stayed plain during a
 * dictation, or red after it. The usual D-Bus signal brings the values along, and they count at once. */
static void tell_values(int32_t state) {
    GVariantBuilder values;
    T.g_variant_builder_init(&values, VT("a{sv}"));
    T.g_variant_builder_add(&values, "{sv}", "IconName", T.g_variant_new("s", STATES[state].name));
    T.g_variant_builder_add(&values, "{sv}", "IconAccessibleDesc", T.g_variant_new("s", STATES[state].says));
    T.g_variant_builder_add(&values, "{sv}", "XAyatanaLabel", T.g_variant_new("s", STATES[state].label));
    T.g_dbus_connection_emit_signal(g_bus, NULL, ITEM_PATH, "org.freedesktop.DBus.Properties", "PropertiesChanged",
                                    T.g_variant_new("(sa{sv}as)", ITEM_IFACE, &values, NULL), NULL);
}

static gboolean tell_state(gpointer data) {
    (void)data;
    char tip[256];
    int32_t state = state_now(tip);
    if (!g_bus) return FALSE;
    note_state(state, tip);
    if (state != g_last_state) {
        tell_values(state);
        emit("NewIcon", NULL);
        if (strcmp(STATES[state].label, STATES[g_last_state].label))
            emit("XAyatanaNewLabel", T.g_variant_new("(ss)", STATES[state].label, ""));
        g_last_state = state;
    }
    emit("NewToolTip", NULL);
    return FALSE;
}

/* Plasma 5 keeps the picture it has coloured for a light panel when the panel turns dark */
static gboolean tell_icon(gpointer data) {
    (void)data;
    if (g_bus) emit("NewIcon", NULL);
    return FALSE;
}

static void on_registered(GObject *bus, GAsyncResult *res, gpointer data) {
    (void)data;
    GVariant *ok = T.g_dbus_connection_call_finish((GDBusConnection *)bus, res, NULL);
    atomic_store(&g_shown, ok != NULL);
    if (!ok) return;
    T.g_variant_unref(ok);
    /* GNOME's extension hears about the label only when it changes, and not when it starts again */
    char tip[256];
    const char *label = STATES[state_now(tip)].label;
    if (*label) emit("XAyatanaNewLabel", T.g_variant_new("(ss)", label, ""));
}

/* Comes at the start when a desktop shows such items, and again when its shell was restarted */
static void on_watcher(GDBusConnection *bus, const gchar *name, const gchar *owner, gpointer data) {
    (void)name, (void)owner, (void)data;
    T.g_dbus_connection_call(bus, WATCHER, "/StatusNotifierWatcher", WATCHER, "RegisterStatusNotifierItem",
                             T.g_variant_new("(s)", g_name), NULL, G_DBUS_CALL_FLAGS_NONE, 10000, NULL, on_registered, NULL);
}

static void on_no_watcher(GDBusConnection *bus, const gchar *name, gpointer data) {
    (void)bus, (void)name, (void)data;
    atomic_store(&g_shown, false);
}

/* ---- The thread ---- */
/* One folder for every start, left where it is: nothing piles up after a crash, and the logout clears it */
static bool write_icons(void) {
    const char *run = getenv("XDG_RUNTIME_DIR");
    bool own = run && *run == '/' && strlen(run) < 120;
    int n = own ? snprintf(g_icons, sizeof(g_icons), "%s/bloodhush-tray", run)
                : snprintf(g_icons, sizeof(g_icons), "/tmp/bloodhush-tray-%d", (int)getuid());
    if (n <= 0 || (size_t)n >= sizeof(g_icons)) return false;
    struct stat st;
    if (mkdir(g_icons, 0700) != 0 && errno != EEXIST) return false;
    if (lstat(g_icons, &st) != 0 || !S_ISDIR(st.st_mode) || st.st_uid != getuid()) return false;
    for (int32_t i = 0; i < STATE_COUNT; i++) {
        if (!STATES[i].svg) continue;
        char path[280], fresh[300];
        snprintf(path, sizeof(path), "%s/%s.svg", g_icons, STATES[i].name);
        snprintf(fresh, sizeof(fresh), "%s.%d", path, (int)getpid());
        FILE *f = fopen(fresh, "we");
        if (!f) return false;
        fputs(STATES[i].svg, f);
        if (fclose(f) != 0 || rename(fresh, path) != 0) return false;
    }
    return true;
}

static bool load(void) {
    void *lib = dlopen("libgio-2.0.so.0", RTLD_LAZY | RTLD_LOCAL); /* dlsym also finds its GLib and GObject */
    if (!lib) return false;
#define X(name) \
    if (!(T.name = (__typeof__(name) *)dlsym(lib, #name))) return false;
    TRAY_FNS(X)
#undef X
    return true;
}

static GDBusConnection *connect_bus(void) {
    gchar *address = T.g_dbus_address_get_for_bus_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!address) return NULL;
    /* A connection of its own: the shared one would end the app when the bus goes away */
    GDBusConnection *bus = T.g_dbus_connection_new_for_address_sync(
        address, G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION, NULL, NULL, NULL);
    T.g_free(address);
    return bus;
}

static void *tray_main(void *arg) {
    (void)arg;
    if (!load()) return NULL;
    GMainContext *ctx = T.g_main_context_new();
    T.g_main_context_push_thread_default(ctx);
    g_bus = write_icons() ? connect_bus() : NULL;
    if (g_bus) {
        static const GDBusInterfaceVTable vtable = {.method_call = on_call, .get_property = on_get};
        GDBusNodeInfo *node = T.g_dbus_node_info_new_for_xml(XML, NULL);
        T.g_dbus_connection_register_object(g_bus, ITEM_PATH, node->interfaces[0], &vtable, NULL, NULL, NULL);
        T.g_dbus_connection_register_object(g_bus, MENU_PATH, node->interfaces[1], &vtable, NULL, NULL, NULL);
        snprintf(g_name, sizeof(g_name), "org.kde.StatusNotifierItem-%d-1", (int)getpid());
        guint own = T.g_bus_own_name_on_connection(g_bus, g_name, G_BUS_NAME_OWNER_FLAGS_NONE, NULL, NULL, NULL, NULL);
        guint watch = T.g_bus_watch_name_on_connection(g_bus, WATCHER, G_BUS_NAME_WATCHER_FLAGS_NONE, on_watcher, on_no_watcher, NULL, NULL);

        GMainLoop *loop = T.g_main_loop_new(ctx, FALSE);
        pthread_mutex_lock(&g_mu);
        bool stop = g_stop;
        g_last_state = g_state; /* whoever asks from now on gets this one */
        g_ctx = ctx;
        g_loop = loop;
        pthread_mutex_unlock(&g_mu);
        if (!stop) T.g_main_loop_run(loop);
        pthread_mutex_lock(&g_mu);
        g_ctx = NULL;
        g_loop = NULL;
        pthread_mutex_unlock(&g_mu);

        T.g_bus_unwatch_name(watch);
        T.g_bus_unown_name(own);
        T.g_main_loop_unref(loop);
        T.g_dbus_connection_close_sync(g_bus, NULL, NULL);
        T.g_object_unref(g_bus);
        g_bus = NULL;
        T.g_dbus_node_info_unref(node);
    }
    atomic_store(&g_shown, false);
    T.g_main_context_pop_thread_default(ctx);
    T.g_main_context_unref(ctx);
    return NULL;
}

/* ---- Called by platform/linux/tray.rs on the main thread ---- */
static void post(GSourceFunc what) {
    pthread_mutex_lock(&g_mu);
    if (g_ctx) T.g_main_context_invoke(g_ctx, what, NULL);
    pthread_mutex_unlock(&g_mu);
}

int32_t lede_linux_tray_set(int32_t state, const char *tip) {
    if (state < 0 || state >= STATE_COUNT) return LEDE_ERR_INVALID_ARG;
    pthread_mutex_lock(&g_mu);
    bool news = state != g_state || strncmp(g_tip, tip ? tip : "", sizeof(g_tip) - 1);
    g_state = state;
    snprintf(g_tip, sizeof(g_tip), "%s", tip ? tip : "");
    pthread_mutex_unlock(&g_mu);
    if (news) post(tell_state);
    return LEDE_OK;
}

int32_t lede_linux_tray_start(void) {
    if (g_started) return LEDE_OK;
    pthread_mutex_lock(&g_mu);
    g_stop = false;
    pthread_mutex_unlock(&g_mu);
    if (pthread_create(&g_thread, NULL, tray_main, NULL) != 0) return LEDE_ERR_IO;
    g_started = true;
    return LEDE_OK;
}

/* The desktop went from light to dark or back */
void lede_linux_tray_recolour(void) { post(tell_icon); }

/* 1 when a desktop shows the item now */
int32_t lede_linux_tray_shown(void) { return atomic_load(&g_shown); }

void lede_linux_tray_note_hidden(void) { post(note_hidden); }

static gboolean quit_loop(gpointer data) {
    (void)data;
    T.g_main_loop_quit(g_loop);
    return FALSE;
}

/* 1 when the thread has ended; 0 when it hangs in a bus that does not answer, and is left alone */
int32_t lede_linux_tray_stop(void) {
    if (!g_started) return 1;
    g_started = false;
    pthread_mutex_lock(&g_mu);
    g_stop = true;
    pthread_mutex_unlock(&g_mu);
    post(quit_loop);
    struct timespec until;
    clock_gettime(CLOCK_REALTIME, &until);
    until.tv_sec += 1;
    if (pthread_timedjoin_np(g_thread, NULL, &until) == 0) return 1;
    pthread_detach(g_thread);
    return 0;
}
