/* The dictation key, the clipboard, the paste at the cursor and the app in front.
 *
 * Three threads, each made when it is first needed, each asleep while nothing happens:
 *   keys  X11 session only. XInput2 raw key events on a connection of its own.
 *   clip  owns the clipboard, presses Ctrl+V on X11 and knows the app in front. On Wayland it talks to XWayland, and for
 *         the clipboard to the desktop itself where that is possible (linux_wl_clip.c).
 *   bus   Wayland only. The portals of the desktop, GNOME's custom shortcut, and the accessibility bus for the app in front.
 *
 * The X part speaks libxcb, not Xlib: an error then belongs to one connection, and cannot meet the handler of GDK, which ends
 * the process. The few requests of XTEST, XInput2 and XKB are written out, so libXi and libXtst are not needed.
 *
 * A paste is only called done when the app in front came and took the text. Everything else leaves it on the clipboard. */
#define _GNU_SOURCE
#include <ctype.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/eventfd.h>
#include <sys/stat.h>
#include <sys/uio.h>
#include <unistd.h>

#include <gio/gio.h>
#include <xcb/xcb.h>
#include <xcb/xcbext.h>

#include "linux_internal.h"

/* src/platform/linux/input.rs: ends the wait of the main loop, whichever it is */
void lede_linux_input_wake(void);
enum { CTRL_V = 0, CTRL_SHIFT_V = 1, SHIFT_INSERT = 2, CTRL_V_UNSURE = 3 };
int32_t lede_linux_how_to_paste(const char *app); /* src/platform/linux/input.rs */
/* src/paste_policy.rs */
bool lede_internal_needs_space(uint32_t before, uint32_t first);

static const bool g_talk =
#ifdef LEDE_INPUT_TALK
    true;
#else
    false;
#endif
 /* true while looking for a fault: what happens, on stderr. Never the text itself. */
#define TALK(...) do { if (g_talk) { fprintf(stderr, "%llu input: ", (unsigned long long)lede_internal_now_ms()); \
    fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); } } while (0)

static uint64_t now(void) { return lede_internal_now_ms(); }

static bool on_wayland(void) {
    const char *w = getenv("WAYLAND_DISPLAY");
    return w && *w;
}

static uint32_t first_char(const char *s) {
    const unsigned char *b = (const unsigned char *)s;
    int more = b[0] >= 0xf0 ? 3 : b[0] >= 0xe0 ? 2 : b[0] >= 0xc0 ? 1 : 0;
    uint32_t c = more ? b[0] & (0x3fu >> more) : b[0];
    for (int i = 1; i <= more; i++) {
        if ((b[i] & 0xc0) != 0x80) return 0;
        c = c << 6 | (b[i] & 0x3f);
    }
    return c;
}

static uint32_t last_char(const char *s) {
    size_t n = strlen(s);
    while (n && ((unsigned char)s[n - 1] & 0xc0) == 0x80) n--;
    return n ? first_char(s + n - 1) : 0;
}

static void wake_fd(int fd) {
    uint64_t one = 1;
    if (fd >= 0) (void)!write(fd, &one, sizeof one);
}

static void drain_fd(int fd) {
    uint64_t n;
    (void)!read(fd, &n, sizeof n);
}

/* ------------------------------------------------------------------------------------------------ libraries */

#define XCB_FUNCTIONS(F) \
    F(connect) F(disconnect) F(connection_has_error) F(get_setup) F(get_file_descriptor) F(flush) F(generate_id) \
    F(poll_for_event) F(send_request) F(wait_for_reply) F(get_maximum_request_length) \
    F(query_extension) F(query_extension_reply) F(intern_atom) F(intern_atom_reply) F(get_atom_name) F(get_atom_name_reply) \
    F(get_atom_name_name) F(get_atom_name_name_length) F(create_window) F(change_window_attributes) F(change_property) \
    F(delete_property) F(get_property) F(get_property_reply) F(get_property_value) F(get_property_value_length) \
    F(set_selection_owner) F(get_selection_owner) F(get_selection_owner_reply) F(convert_selection) F(send_event) \
    F(query_keymap) F(query_keymap_reply) F(setup_roots_iterator) F(get_input_focus) F(get_input_focus_reply) \
    F(grab_keyboard) F(grab_keyboard_reply) F(ungrab_keyboard) F(request_check)

#define FIELD(name) __typeof__(&xcb_##name) name;
static struct { XCB_FUNCTIONS(FIELD) } x;
#undef FIELD

#define GIO_FUNCTIONS(F) \
    F(g_free) F(g_error_free) F(g_object_unref) F(g_signal_connect_data) F(g_strfreev) F(g_shell_quote) \
    F(g_main_context_new) F(g_main_context_unref) F(g_main_context_acquire) F(g_timeout_source_new) F(g_source_set_callback) \
    F(g_source_attach) F(g_source_destroy) F(g_source_unref) F(g_spawn_async) F(g_main_context_push_thread_default) F(g_main_context_iteration) \
    F(g_main_context_wakeup) F(g_main_context_invoke_full) \
    F(g_dbus_address_get_for_bus_sync) F(g_dbus_connection_new_for_address_sync) F(g_dbus_connection_get_unique_name) \
    F(g_dbus_connection_set_exit_on_close) F(g_dbus_connection_call_sync) F(g_dbus_connection_call) \
    F(g_dbus_connection_signal_subscribe) F(g_dbus_connection_signal_unsubscribe) F(g_dbus_connection_is_closed) \
    F(g_dbus_connection_close_sync) F(g_dbus_node_info_new_for_xml) F(g_dbus_connection_register_object) \
    F(g_dbus_method_invocation_return_value) \
    F(g_variant_new) F(g_variant_new_string) F(g_variant_new_uint32) F(g_variant_new_boolean) F(g_variant_ref) F(g_variant_unref) \
    F(g_variant_get) F(g_variant_get_child) F(g_variant_get_child_value) F(g_variant_n_children) F(g_variant_lookup) \
    F(g_variant_lookup_value) F(g_variant_get_uint32) F(g_variant_get_string) F(g_variant_is_of_type) \
    F(g_variant_builder_init) F(g_variant_builder_add) F(g_variant_builder_clear) \
    F(g_settings_schema_source_get_default) F(g_settings_schema_source_lookup) F(g_settings_schema_source_list_schemas) \
    F(g_settings_schema_unref) F(g_settings_schema_has_key) F(g_settings_schema_list_keys) \
    F(g_settings_new) F(g_settings_new_with_path) F(g_settings_get_strv) F(g_settings_set_strv) F(g_settings_get_string) \
    F(g_settings_set_string) F(g_settings_get_value) F(g_settings_get_boolean) F(g_settings_get_uint) F(g_settings_reset) \
    F(g_settings_sync) F(g_settings_is_writable)

#define FIELD(name) __typeof__(&name) name;
static struct { GIO_FUNCTIONS(FIELD) } g;
#undef FIELD
#define VT(s) ((const GVariantType *)(s)) /* G_VARIANT_TYPE would call a checking function */

static bool g_xcb_ok, g_gio_ok;

static void load_xcb(void) {
    void *lib = dlopen("libxcb.so.1", RTLD_NOW | RTLD_LOCAL);
    if (!lib) return;
    bool ok = true;
#define LOOK(name) ok &= (x.name = (__typeof__(x.name))dlsym(lib, "xcb_" #name)) != NULL;
    XCB_FUNCTIONS(LOOK)
#undef LOOK
    g_xcb_ok = ok;
}

static void load_gio(void) {
    void *lib = dlopen("libgio-2.0.so.0", RTLD_NOW | RTLD_LOCAL); /* brings glib and gobject with it: dlsym finds them too */
    if (!lib) return;
    bool ok = true;
#define LOOK(name) ok &= (g.name = (__typeof__(g.name))dlsym(lib, #name)) != NULL;
    GIO_FUNCTIONS(LOOK)
#undef LOOK
    g_gio_ok = ok;
}

static bool xcb_ready(void) {
    static pthread_once_t once = PTHREAD_ONCE_INIT;
    pthread_once(&once, load_xcb);
    return g_xcb_ok;
}

static bool gio_ready(void) {
    static pthread_once_t once = PTHREAD_ONCE_INIT;
    pthread_once(&once, load_gio);
    return g_gio_ok;
}

/* ------------------------------------------------------------------------------------------------ X11, shared */

typedef struct {
    xcb_connection_t *c;
    xcb_window_t root;
    uint32_t id_mask; /* of the numbers a client may give its windows */
    uint8_t xkb, xtest, xinput, xres;
} XConn;

/* keysym of every key without modifiers, for each of up to four layouts */
typedef struct {
    uint32_t sym[256][4];
    uint8_t groups;
} Keymap;

enum { KEY_CTRL = 37, KEY_SHIFT = 50, KEY_V = 55, KEY_INSERT = 118, KEY_RETURN = 36 }; /* where they are on nearly every keyboard */
enum { SYM_V = 0x76, SYM_INSERT = 0xff63, SYM_RETURN = 0xff0d, SYM_CTRL_L = 0xffe3, SYM_SHIFT_L = 0xffe1 };

/* Any request: `major` goes into byte 0, the length is filled in by xcb. */
static unsigned x_request(XConn *k, uint8_t major, void *req, size_t len, bool has_reply) {
    struct iovec v[3] = {{0}, {0}, {req, len}};
    const xcb_protocol_request_t r = {.count = 1, .ext = NULL, .opcode = major, .isvoid = !has_reply};
    return x.send_request(k->c, 0, v + 2, &r);
}

static uint8_t *x_reply(XConn *k, unsigned seq) {
    xcb_generic_error_t *err = NULL;
    uint8_t *r = x.wait_for_reply(k->c, seq, &err);
    free(err);
    return r;
}

static uint8_t x_extension(XConn *k, const char *name) {
    xcb_query_extension_reply_t *r =
        x.query_extension_reply(k->c, x.query_extension(k->c, (uint16_t)strlen(name), name), NULL);
    uint8_t major = r && r->present ? r->major_opcode : 0;
    free(r);
    return major;
}

static bool x_open(XConn *k) {
    memset(k, 0, sizeof *k);
    if (!getenv("DISPLAY") || !xcb_ready()) return false;
    int screen = 0;
    k->c = x.connect(NULL, &screen);
    if (!k->c || x.connection_has_error(k->c)) {
        if (k->c) x.disconnect(k->c);
        k->c = NULL;
        return false;
    }
    fcntl(x.get_file_descriptor(k->c), F_SETFD, FD_CLOEXEC);
    const xcb_setup_t *setup = x.get_setup(k->c);
    k->root = x.setup_roots_iterator(setup).data->root;
    k->id_mask = setup->resource_id_mask;
    k->xkb = x_extension(k, "XKEYBOARD");
    if (k->xkb) {
        uint16_t use[4] = {0, 0, 1, 0}; /* XkbUseExtension 1.0 */
        free(x_reply(k, x_request(k, k->xkb, use, sizeof use, true)));
    }
    return true;
}

/* The process a window belongs to, as the X server knows it. 0 when it can't say. */
static uint32_t x_pid(XConn *k, xcb_window_t win) {
    uint8_t major = k->xres ? k->xres : (k->xres = x_extension(k, "X-Resource"));
    if (!major) return 0;
    uint32_t req[4] = {0, 1, win, 2 /* LocalClientPid */}, pid = 0, words = 0;
    ((uint8_t *)req)[1] = 4; /* XResQueryClientIds */
    uint8_t *r = x_reply(k, x_request(k, major, req, sizeof req, true));
    if (r) memcpy(&words, r + 4, 4);
    if (words >= 4) memcpy(&pid, r + 32 + 12, 4); /* after the client, the mask and the length of the value */
    free(r);
    return pid;
}

static void x_close(XConn *k) {
    if (k->c) x.disconnect(k->c);
    k->c = NULL;
}

static bool x_keymap(XConn *k, Keymap *m) {
    memset(m, 0, sizeof *m);
    if (!k->xkb) return false;
    uint8_t req[28] = {0};
    req[1] = 8; /* XkbGetMap */
    uint16_t core = 0x100, syms = 2;
    memcpy(req + 4, &core, 2);
    memcpy(req + 6, &syms, 2);
    uint8_t *r = x_reply(k, x_request(k, k->xkb, req, sizeof req, true));
    if (!r) return false;
    uint32_t words;
    memcpy(&words, r + 4, 4);
    const uint8_t *p = r + 40, *end = r + 32 + (size_t)words * 4;
    unsigned key = r[17], count = r[20];
    for (; count && key < 256 && p + 8 <= end; key++, count--) {
        unsigned groups = p[4] & 0x0f, width = p[5];
        uint16_t n;
        memcpy(&n, p + 6, 2);
        p += 8;
        if (p + (size_t)n * 4 > end) break;
        for (unsigned i = 0; i < groups && i < 4 && i * width < n; i++) memcpy(&m->sym[key][i], p + (size_t)i * width * 4, 4);
        if (groups > m->groups) m->groups = (uint8_t)(groups > 4 ? 4 : groups);
        p += (size_t)n * 4;
    }
    free(r);
    return m->groups > 0;
}

static uint8_t key_for(const Keymap *m, uint32_t sym, uint8_t usual) {
    if (m->sym[usual][0] == sym) return usual;
    for (unsigned key = 8; key < 256; key++)
        if (m->sym[key][0] == sym) return (uint8_t)key;
    return usual;
}

/* The key that types v. In a layout without Latin letters apps look for it in the person's other layouts, and so do we. */
static uint8_t v_key(const Keymap *m, int group) {
    if (group >= 0 && group < m->groups) {
        for (unsigned key = 8; key < 256; key++)
            if (m->sym[key][group] == SYM_V) return (uint8_t)key;
    }
    for (int i = 0; i < m->groups; i++)
        for (unsigned key = 8; key < 256; key++)
            if (m->sym[key][i] == SYM_V) return (uint8_t)key;
    return 0;
}

/* ------------------------------------------------------------------------------------------------ keys (X11) */

enum { MAX_KEYBOARDS = 16 };

typedef struct {
    uint16_t source;
    uint8_t down[32];
} Keyboard;

typedef struct {
    XConn x;
    Keymap map;
    Keyboard board[MAX_KEYBOARDS];
    uint8_t told[32];    /* keys whose press went to Blood: their release goes there too */
    uint32_t mods;       /* LEDE_MOD_* */
    uint64_t mods_at;    /* when a modifier last changed */
    uint64_t last_event;
} Keys;

static struct {
    pthread_mutex_t mu;
    pthread_t thread;
    bool running;
    int fd;
    _Atomic bool stop;
    void *_Atomic rust;
    _Atomic uint64_t moved_at; /* the last key or click that can write or move the cursor */
    _Atomic bool locked;
} g_keys = {.mu = PTHREAD_MUTEX_INITIALIZER, .fd = -1};

/* How often the paste pressed (1) and let go (0) each key that the X server has not told us of yet, and when it did last.
 * It tells us of our own Ctrl too, and with Left Ctrl as the key of the dictation a paste would start the next one. Two
 * pastes can come before we hear of the first, so they are counted. */
static _Atomic uint32_t g_mine[2][256];
static _Atomic uint64_t g_mine_at[2][256];
#define MINE_FOR_MS 1000

static bool bit(const uint8_t *set, unsigned i) { return (set[(i >> 3) & 31] >> (i & 7)) & 1; }
static void put_bit(uint8_t *set, unsigned i, bool on) {
    if (on) set[(i >> 3) & 31] |= (uint8_t)(1u << (i & 7));
    else set[(i >> 3) & 31] &= (uint8_t)~(1u << (i & 7));
}

/* By what the key does, so that swapped Ctrl and Caps Lock work as the person set them up. AltGr is always the right Alt. */
static uint32_t modifier_of(const Keymap *m, unsigned key) {
    switch (m->sym[key][0]) {
        case 0xffe1: return LEDE_MOD_LSHIFT;
        case 0xffe2: return LEDE_MOD_RSHIFT;
        case 0xffe3: return LEDE_MOD_LCTRL;
        case 0xffe4: return LEDE_MOD_RCTRL;
        case 0xffe9: case 0xffe7: return key == 108 ? LEDE_MOD_RALT : LEDE_MOD_LALT;
        case 0xffea: case 0xffe8: case 0xfe03: return LEDE_MOD_RALT; /* ISO_Level3_Shift */
        case 0xffeb: return LEDE_MOD_LMETA;
        case 0xffec: return LEDE_MOD_RMETA;
        case 0: break; /* no keymap */
        default: if (key != 108) return 0;
    }
    switch (key) {
        case 50: return LEDE_MOD_LSHIFT;
        case 62: return LEDE_MOD_RSHIFT;
        case 37: return LEDE_MOD_LCTRL;
        case 105: return LEDE_MOD_RCTRL;
        case 64: return LEDE_MOD_LALT;
        case 108: return LEDE_MOD_RALT;
        case 133: return LEDE_MOD_LMETA;
        case 134: return LEDE_MOD_RMETA;
        default: return 0;
    }
}

/* Keys that write no text: they may be a shortcut by themselves. */
static bool writes_nothing(unsigned key) {
    switch (key) {
        case 9: case 23: case 36: case 66: case 78: case 107: case 110: case 112: case 115: case 117: case 118:
        case 119: case 127: case 135: case 77: case 104: case 95: case 96:
            return true;
        default:
            return (key >= 67 && key <= 76) || (key >= 191 && key <= 202);
    }
}

/* F keys, the locks, Print, Pause, Menu: they leave the text and the cursor alone. */
static bool moves_nothing(unsigned key) {
    return key == 66 || key == 77 || key == 78 || key == 107 || key == 127 || key == 135 || key == 95 || key == 96
        || (key >= 67 && key <= 76) || (key >= 191 && key <= 202);
}

static bool is_down(const Keys *k, unsigned key) {
    for (int i = 0; i < MAX_KEYBOARDS; i++)
        if (bit(k->board[i].down, key)) return true;
    return false;
}

static void tell(uint8_t kind, unsigned key, uint32_t mods) {
    void *rust = atomic_load(&g_keys.rust);
    if (!rust) return;
    lede_internal_push_key_event(rust, kind, 0, (uint16_t)key, mods, now());
    lede_linux_input_wake();
}

/* Shift, or AltGr where it writes the third sign of a key, makes no shortcut out of a letter. Space writes nothing to hide. */
static bool is_typing(const Keys *k, unsigned key) {
    uint32_t writing = LEDE_MOD_LSHIFT | LEDE_MOD_RSHIFT | (k->map.sym[108][0] == 0xfe03 ? LEDE_MOD_RALT : 0);
    return !(k->mods & ~writing) && !writes_nothing(key) && key != 65;
}

/* A key went down or up on all keyboards together. What the person types stays in this thread. Only modifiers, keys that
 * write nothing and keys pressed with a modifier go out. A letter right after a modifier goes out without its name: it only
 * says that this was no double tap. */
static void key_changed(Keys *k, unsigned key, bool down) {
    uint32_t mod = modifier_of(&k->map, key);
    uint64_t t = now();
    if (mod) {
        uint32_t mods = 0;
        for (unsigned i = 8; i < 256; i++)
            if (is_down(k, i)) mods |= modifier_of(&k->map, i);
        if (mods != k->mods) {
            k->mods = mods;
            k->mods_at = t;
            tell(LEDE_KEY_FLAGS, key, mods);
        }
        return;
    }
    if (!down) {
        if (bit(k->told, key)) tell(LEDE_KEY_UP, key, k->mods);
        put_bit(k->told, key, false);
        return;
    }
    if (!(k->mods & ~(uint32_t)(LEDE_MOD_LSHIFT | LEDE_MOD_RSHIFT | LEDE_MOD_RALT)) && !moves_nothing(key)) atomic_store(&g_keys.moved_at, t);
    if (is_typing(k, key)) {
        if (!k->mods && !(k->mods_at && t - k->mods_at <= 600)) return;
        tell(LEDE_KEY_DOWN, 0, k->mods);
        tell(LEDE_KEY_UP, 0, k->mods);
        return;
    }
    if (k->mods || writes_nothing(key) || (k->mods_at && t - k->mods_at <= 600)) {
        put_bit(k->told, key, true);
        tell(LEDE_KEY_DOWN, key, k->mods);
    }
}

static void release_key(Keys *k, unsigned key) {
    for (int i = 0; i < MAX_KEYBOARDS; i++) put_bit(k->board[i].down, key, false);
    key_changed(k, key, false);
}

static bool any_down(const Keys *k) {
    for (int i = 0; i < MAX_KEYBOARDS; i++)
        for (int b = 0; b < 32; b++)
            if (k->board[i].down[b]) return true;
    return false;
}

/* A release can get lost: another console, a suspended computer, a keyboard pulled out. The server knows better. */
static void forget_released(Keys *k) {
    xcb_query_keymap_reply_t *r = x.query_keymap_reply(k->x.c, x.query_keymap(k->x.c), NULL);
    if (!r) return;
    for (unsigned key = 8; key < 256; key++)
        if (is_down(k, key) && !bit(r->keys, key)) release_key(k, key);
    free(r);
}

void lede_linux_keys_locked(bool locked) { atomic_store(&g_keys.locked, locked); }

/* The X server tells us the keys of the lock screen too, and a dictation must not start there. A lock screen that crashed
 * never says that it is gone, but while it is there nobody else gets the keyboard. */
static bool on_lock_screen(Keys *k) {
    if (!atomic_load(&g_keys.locked)) return false;
    xcb_grab_keyboard_reply_t *r = x.grab_keyboard_reply(k->x.c,
        x.grab_keyboard(k->x.c, 1, k->x.root, XCB_CURRENT_TIME, XCB_GRAB_MODE_ASYNC, XCB_GRAB_MODE_ASYNC), NULL);
    bool there = !r || r->status != XCB_GRAB_STATUS_SUCCESS;
    free(r);
    if (there) return true;
    x.ungrab_keyboard(k->x.c, XCB_CURRENT_TIME);
    x.flush(k->x.c);
    atomic_store(&g_keys.locked, false);
    return false;
}

static void raw_key(Keys *k, unsigned source, unsigned key, bool down) {
    if (key < 8 || key > 255) return;
    if (down && on_lock_screen(k)) return;
    uint64_t t = now();
    if ((int64_t)(t - atomic_load(&g_mine_at[down][key])) < MINE_FOR_MS && atomic_load(&g_mine[down][key])) {
        atomic_fetch_sub(&g_mine[down][key], 1);
        return;
    }
    if (down && t - k->last_event > 1000 && any_down(k)) {
        put_bit(k->board[0].down, 0, false);
        forget_released(k);
    }
    k->last_event = t;
    Keyboard *b = NULL;
    for (int i = 0; i < MAX_KEYBOARDS && !b; i++)
        if (k->board[i].source == source) b = &k->board[i];
    for (int i = 0; i < MAX_KEYBOARDS && !b; i++) {
        static const uint8_t none[32];
        if (!memcmp(k->board[i].down, none, 32)) b = &k->board[i], b->source = (uint16_t)source;
    }
    if (!b || bit(b->down, key) == down) return; /* the repeat of a held key, or a release of a press from before our start */
    bool was = is_down(k, key);
    put_bit(b->down, key, down);
    if (is_down(k, key) != was) key_changed(k, key, down);
}

/* ---- Chords of ours that the app in front does not get ----
 *
 * The listening above is only that: a D pressed with Super and Shift is also written. So the last key of such a chord is
 * asked for (a passive grab), by a connection of its own, because the server hides the raw keys from a client that has one.
 * GNOME takes Super for itself, and hands the key after it to the window in front, past everything that is asked for at the
 * root window. So chords with Super are asked for at that window too. */

enum { MAX_CHORDS = 30, MAX_SPOKEN = 8, XI_PASSIVE_GRAB = 54, XI_PASSIVE_UNGRAB = 55, ALL_MASTERS = 1, KEYCODE = 1 };

static struct {
    pthread_mutex_t mu;
    pthread_cond_t finished;
    uint32_t chord[MAX_CHORDS]; /* the key in the low 16 bits, LEDE_MOD_* above */
    int count;
    unsigned asked, answered;
    uint32_t taken; /* a bit for each chord that another program has */
    _Atomic uint32_t keys[8]; /* the keys of the chords, for the paste */
    uint32_t spoken[MAX_SPOKEN]; /* the keys that end a recording, while there is one */
    int spoken_count;
    unsigned spoken_asked;
    _Atomic uint32_t spoken_keys[8]; /* stay after the recording: the key that ended it is still down when the text is pasted */
} g_keep = {.mu = PTHREAD_MUTEX_INITIALIZER, .finished = PTHREAD_COND_INITIALIZER};

typedef struct {
    XConn x;
    uint32_t chord[MAX_CHORDS];
    int count;
    unsigned answered;
    uint32_t spoken[MAX_SPOKEN];
    int spoken_count;
    unsigned spoken_answered;
    uint16_t alt, altgr, super, locks[4];
    xcb_atom_t active;
    xcb_window_t front;
} Keeper;

/* Which bit of the eight each key has is up to the keyboard settings. */
static void keeper_modifiers(Keeper *k) {
    uint8_t *r = x_reply(&k->x, x_request(&k->x, 119 /* GetModifierMapping */, (uint8_t[4]){0}, 4, true));
    uint16_t of[256] = {0};
    for (unsigned i = 0; r && i < 8u * r[1]; i++) of[r[32 + i]] |= (uint16_t)(1u << (i / r[1]));
    free(r);
    k->alt = of[64] ? of[64] : XCB_MOD_MASK_1;
    k->altgr = of[108] ? of[108] : XCB_MOD_MASK_5;
    k->super = of[133] ? of[133] : XCB_MOD_MASK_4;
    uint16_t num = of[77] ? of[77] : XCB_MOD_MASK_2;
    memcpy(k->locks, (uint16_t[4]){0, XCB_MOD_MASK_LOCK, num, XCB_MOD_MASK_LOCK | num}, sizeof k->locks);
}

static uint16_t keeper_mask(const Keeper *k, uint32_t chord) {
    uint32_t mods = chord >> 16;
    return (uint16_t)((mods & (LEDE_MOD_LSHIFT | LEDE_MOD_RSHIFT) ? XCB_MOD_MASK_SHIFT : 0)
        | (mods & (LEDE_MOD_LCTRL | LEDE_MOD_RCTRL) ? XCB_MOD_MASK_CONTROL : 0) | (mods & LEDE_MOD_LALT ? k->alt : 0)
        | (mods & LEDE_MOD_RALT ? k->altgr : 0) | (mods & (LEDE_MOD_LMETA | LEDE_MOD_RMETA) ? k->super : 0));
}

/* False when another program has this chord. Each kind of grab only notices its own kind: GNOME's are of XInput, those of
 * KDE and Xfce are of the core protocol. What counts is the chord without NumLock and CapsLock: GNOME has Super+Shift+D
 * with either of them, and does nothing with it. */
static bool keeper_grab(Keeper *k, xcb_window_t at, uint32_t chord, bool core) {
    uint16_t mask = keeper_mask(k, chord), key = (uint16_t)chord;
    bool free_for_us = true;
    struct {
        uint8_t major, minor;
        uint16_t length;
        uint32_t time, window, cursor, key;
        uint16_t device, modifiers, mask_len;
        uint8_t type, mode, paired_mode, owner_events;
        uint16_t pad;
        uint32_t events, modifier[4];
    } req = {.minor = XI_PASSIVE_GRAB, .window = at, .key = key, .device = ALL_MASTERS, .modifiers = 4, .mask_len = 1, .type = KEYCODE,
             .mode = XCB_GRAB_MODE_ASYNC, .paired_mode = XCB_GRAB_MODE_ASYNC, .events = (1u << 2) | (1u << 3) /* press, release */};
    for (int i = 0; i < 4; i++) req.modifier[i] = mask | k->locks[i];
    uint8_t *r = x_reply(&k->x, x_request(&k->x, k->x.xinput, &req, sizeof req, true));
    uint16_t refused = 0;
    if (r) memcpy(&refused, r + 8, 2);
    for (int i = 0; i < refused && i < 4; i++) {
        uint32_t modifiers;
        memcpy(&modifiers, r + 32 + 8 * i, 4); /* then a status and three bytes of nothing */
        if (modifiers == mask) free_for_us = false;
    }
    free(r);
    for (int i = 0; core && i < 4; i++) {
        uint8_t ask[16] = {0};
        uint16_t mods = mask | k->locks[i];
        memcpy(ask + 4, &at, 4);
        memcpy(ask + 8, &mods, 2);
        ask[10] = (uint8_t)key;
        ask[11] = ask[12] = XCB_GRAB_MODE_ASYNC;
        struct iovec v[3] = {{0}, {0}, {ask, sizeof ask}};
        const xcb_protocol_request_t what = {.count = 1, .opcode = 33 /* GrabKey */, .isvoid = true};
        xcb_generic_error_t *error = x.request_check(k->x.c, (xcb_void_cookie_t){x.send_request(k->x.c, XCB_REQUEST_CHECKED, v + 2, &what)});
        if (error && !i) free_for_us = false;
        free(error);
    }
    return free_for_us;
}

static void keeper_ungrab(Keeper *k, xcb_window_t at, uint32_t chord, bool core) {
    struct {
        uint8_t major, minor;
        uint16_t length;
        uint32_t window, key;
        uint16_t device, modifiers;
        uint8_t type, pad[3];
        uint32_t modifier;
    } req = {.minor = XI_PASSIVE_UNGRAB, .window = at, .key = (uint16_t)chord, .device = ALL_MASTERS, .modifiers = 1, .type = KEYCODE, .modifier = 1u << 31 /* any */};
    x_request(&k->x, k->x.xinput, &req, sizeof req, false);
    if (!core) return;
    uint8_t ask[12] = {0, (uint8_t)chord};
    uint16_t any = XCB_MOD_MASK_ANY;
    memcpy(ask + 4, &at, 4);
    memcpy(ask + 8, &any, 2);
    x_request(&k->x, 34 /* UngrabKey */, ask, sizeof ask, false);
}

/* The window in front has changed, or the chords have. */
static void keeper_front(Keeper *k, bool gone) {
    xcb_window_t front = 0;
    xcb_get_property_reply_t *r = gone ? NULL
        : x.get_property_reply(k->x.c, x.get_property(k->x.c, 0, k->x.root, k->active, XCB_ATOM_WINDOW, 0, 1), NULL);
    if (r && x.get_property_value_length(r) >= 4) memcpy(&front, x.get_property_value(r), 4);
    free(r);
    if (front == k->front) return;
    for (int i = 0; i < k->count; i++) {
        if (!(k->chord[i] >> 16 & (LEDE_MOD_LMETA | LEDE_MOD_RMETA))) continue;
        if (k->front) keeper_ungrab(k, k->front, k->chord[i], false); /* when it is closed, that is an error nobody minds */
        if (front) keeper_grab(k, front, k->chord[i], false);
    }
    k->front = front;
}

static void keeper_drop(Keeper *k) {
    keeper_front(k, true);
    for (int i = 0; i < k->count; i++) keeper_ungrab(k, k->x.root, k->chord[i], true);
    k->count = 0;
}

/* Somebody begins or ends to speak. A grab given back while its key is down lasts until that key is let go. */
static void keeper_speaks(Keeper *k, bool again) {
    pthread_mutex_lock(&g_keep.mu);
    bool news = g_keep.spoken_asked != k->spoken_answered;
    k->spoken_answered = g_keep.spoken_asked;
    int count = g_keep.spoken_count;
    uint32_t spoken[MAX_SPOKEN];
    memcpy(spoken, g_keep.spoken, sizeof spoken);
    pthread_mutex_unlock(&g_keep.mu);
    if (!k->x.c || !(news || again)) return;
    for (int i = 0; i < k->spoken_count; i++) keeper_ungrab(k, k->x.root, k->spoken[i], true);
    memcpy(k->spoken, spoken, sizeof spoken);
    k->spoken_count = count;
    for (int i = 0; i < count; i++) keeper_grab(k, k->x.root, spoken[i], true);
    x.flush(k->x.c);
}

static void keeper_follow(Keeper *k, bool again) {
    pthread_mutex_lock(&g_keep.mu);
    bool news = g_keep.asked != k->answered;
    unsigned asked = g_keep.asked;
    int count = g_keep.count;
    uint32_t chord[MAX_CHORDS], taken = 0;
    memcpy(chord, g_keep.chord, sizeof chord);
    pthread_mutex_unlock(&g_keep.mu);
    if (!(news || again)) return;
    if (k->x.c) {
        keeper_drop(k);
        keeper_modifiers(k);
        memcpy(k->chord, chord, sizeof chord);
        k->count = count;
        for (int i = 0; i < count; i++)
            if (!keeper_grab(k, k->x.root, chord[i], true)) taken |= 1u << i;
        keeper_front(k, false);
        x.flush(k->x.c);
    }
    k->answered = asked;
    pthread_mutex_lock(&g_keep.mu);
    g_keep.taken = taken;
    g_keep.answered = asked;
    pthread_cond_broadcast(&g_keep.finished);
    pthread_mutex_unlock(&g_keep.mu);
}

static void keeper_open(Keeper *k) {
    memset(k, 0, sizeof *k);
    if (!x_open(&k->x)) return;
    k->x.xinput = x_extension(&k->x, "XInputExtension");
    uint16_t hello[4] = {0, 0, 2, 2};
    ((uint8_t *)hello)[1] = 47; /* XIQueryVersion */
    if (k->x.xinput) free(x_reply(&k->x, x_request(&k->x, k->x.xinput, hello, sizeof hello, true)));
    xcb_intern_atom_reply_t *r = x.intern_atom_reply(k->x.c, x.intern_atom(k->x.c, 0, 18, "_NET_ACTIVE_WINDOW"), NULL);
    k->active = r ? r->atom : 0;
    free(r);
    x.change_window_attributes(k->x.c, k->x.root, XCB_CW_EVENT_MASK, (const uint32_t[]){XCB_EVENT_MASK_PROPERTY_CHANGE});
    if (!k->x.xinput || !k->active) x_close(&k->x);
}

static void keeper_read(Keeper *k) {
    xcb_generic_event_t *e;
    bool front = false;
    while (k->x.c && (e = x.poll_for_event(k->x.c))) {
        if ((e->response_type & 0x7f) == XCB_PROPERTY_NOTIFY) front |= ((xcb_property_notify_event_t *)e)->atom == k->active;
        free(e);
    }
    if (front) keeper_front(k, false), x.flush(k->x.c);
}

/* These chords are ours alone from now on. Returns a bit for each that another program has already. */
uint32_t lede_linux_keys_hold_back(const uint32_t *chords, size_t n) {
    pthread_mutex_lock(&g_keys.mu);
    bool running = g_keys.running;
    pthread_mutex_lock(&g_keep.mu);
    if (n > MAX_CHORDS) n = MAX_CHORDS;
    uint32_t taken = 0;
    if ((int)n != g_keep.count || (n && memcmp(chords, g_keep.chord, n * sizeof *chords)) || g_keep.asked != g_keep.answered) {
        memset(g_keep.chord, 0, sizeof g_keep.chord);
        if (n) memcpy(g_keep.chord, chords, n * sizeof *chords);
        g_keep.count = (int)n;
        g_keep.asked++;
        uint32_t keys[8] = {0};
        for (size_t i = 0; i < n; i++) keys[(chords[i] & 0xff) / 32] |= 1u << (chords[i] & 31);
        for (int i = 0; i < 8; i++) atomic_store(&g_keep.keys[i], keys[i]);
    }
    if (running) {
        wake_fd(g_keys.fd);
        struct timespec until;
        clock_gettime(CLOCK_REALTIME, &until);
        until.tv_sec += 1;
        while (g_keep.answered != g_keep.asked)
            if (pthread_cond_timedwait(&g_keep.finished, &g_keep.mu, &until)) break;
        if (g_keep.answered == g_keep.asked) taken = g_keep.taken;
    }
    pthread_mutex_unlock(&g_keep.mu);
    pthread_mutex_unlock(&g_keys.mu);
    return taken;
}

/* See lede_shim_keys_keep. */
void lede_linux_keys_keep(const uint32_t *chords, size_t n) {
    pthread_mutex_lock(&g_keys.mu);
    pthread_mutex_lock(&g_keep.mu);
    if (n > MAX_SPOKEN) n = MAX_SPOKEN;
    memset(g_keep.spoken, 0, sizeof g_keep.spoken);
    if (n) memcpy(g_keep.spoken, chords, n * sizeof *chords);
    g_keep.spoken_count = (int)n;
    g_keep.spoken_asked++;
    for (size_t i = 0; i < n; i++) atomic_fetch_or(&g_keep.spoken_keys[(chords[i] & 0xff) / 32], 1u << (chords[i] & 31));
    pthread_mutex_unlock(&g_keep.mu);
    if (g_keys.running) wake_fd(g_keys.fd);
    pthread_mutex_unlock(&g_keys.mu);
}

static void *keys_main(void *arg) {
    Keys *k = arg;
    Keeper keeper;
    pthread_setname_np(pthread_self(), "bloodhush-keys");
    keeper_open(&keeper);
    keeper_follow(&keeper, true);
    struct pollfd p[3] = {{x.get_file_descriptor(k->x.c), POLLIN, 0}, {g_keys.fd, POLLIN, 0}, {keeper.x.c ? x.get_file_descriptor(keeper.x.c) : -1, POLLIN, 0}};
    while (!atomic_load(&g_keys.stop) && !x.connection_has_error(k->x.c)) {
        x.flush(k->x.c);
        xcb_generic_event_t *e;
        bool remapped = false;
        while ((e = x.poll_for_event(k->x.c))) {
            const uint8_t *b = (const uint8_t *)e;
            if ((b[0] & 0x7f) == 35 && b[1] == k->x.xinput) {
                uint16_t type, source;
                uint32_t key, flags;
                memcpy(&type, b + 8, 2);
                memcpy(&key, b + 16, 4);
                memcpy(&source, b + 20, 2);
                memcpy(&flags, b + 24, 4);
                bool repeat = type == 13 && (flags & (1u << 16));
                if ((type == 13 || type == 14) && !repeat) raw_key(k, source, key, type == 13);
                if (type == 15 && (key < 4 || key > 7)) atomic_store(&g_keys.moved_at, now()); /* 4 to 7 is the wheel */
            } else if ((b[0] & 0x7f) == XCB_MAPPING_NOTIFY) {
                Keymap m;
                if (x_keymap(&k->x, &m)) k->map = m;
                remapped |= ((xcb_mapping_notify_event_t *)e)->request == XCB_MAPPING_MODIFIER;
            }
            free(e);
        }
        keeper_read(&keeper);
        keeper_follow(&keeper, remapped);
        keeper_speaks(&keeper, remapped);
        /* asleep until the next key; only while one is held, a look now and then whether it still is */
        int n = poll(p, 3, any_down(k) ? 500 : -1);
        if (n == 0) forget_released(k);
        if (n > 0 && p[1].revents) drain_fd(g_keys.fd);
        if (n > 0 && p[2].revents & (POLLERR | POLLHUP | POLLNVAL)) p[2].fd = -1;
    }
    for (unsigned key = 8; key < 256; key++)
        if (is_down(k, key)) release_key(k, key);
    x_close(&keeper.x); /* gives all chords back */
    x_close(&k->x);
    free(k);
    return NULL;
}

/* LEDE_OK when every key press of this X11 session will be heard. */
int32_t lede_linux_keys_start(void *rust_ctx) {
    pthread_mutex_lock(&g_keys.mu);
    atomic_store(&g_keys.rust, rust_ctx);
    int32_t rc = LEDE_OK;
    if (!g_keys.running) {
        rc = LEDE_ERR_UNSUPPORTED;
        Keys *k = calloc(1, sizeof *k);
        if (k && x_open(&k->x)) {
            k->x.xinput = x_extension(&k->x, "XInputExtension");
            uint16_t hello[4] = {0, 0, 2, 2};
            ((uint8_t *)hello)[1] = 47; /* XIQueryVersion: from 2.1 on a grab of another app hides nothing */
            uint8_t *r = k->x.xinput ? x_reply(&k->x, x_request(&k->x, k->x.xinput, hello, sizeof hello, true)) : NULL;
            uint16_t version[2] = {0, 0};
            if (r) memcpy(version, r + 8, 4);
            free(r);
            if (version[0] > 2 || (version[0] == 2 && version[1] >= 1)) {
                uint32_t want[5] = {0, k->x.root, 1, 1 | (1u << 16), (1u << 13) | (1u << 14) | (1u << 15)};
                ((uint8_t *)want)[1] = 46; /* XISelectEvents: raw press and release, and clicks, of all masters */
                x_request(&k->x, k->x.xinput, want, sizeof want, false);
                x_keymap(&k->x, &k->map);
                if (g_keys.fd < 0) g_keys.fd = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
                atomic_store(&g_keys.stop, false);
                if (pthread_create(&g_keys.thread, NULL, keys_main, k) == 0) g_keys.running = true, rc = LEDE_OK, k = NULL;
            }
        }
        if (k) x_close(&k->x);
        free(k);
    }
    pthread_mutex_unlock(&g_keys.mu);
    return rc;
}

/* A key held down right now is let go for Blood before this returns. */
void lede_linux_keys_stop(void) {
    pthread_mutex_lock(&g_keys.mu);
    if (g_keys.running) {
        atomic_store(&g_keys.stop, true);
        wake_fd(g_keys.fd);
        pthread_join(g_keys.thread, NULL);
        g_keys.running = false;
    }
    atomic_store(&g_keys.rust, NULL);
    pthread_mutex_unlock(&g_keys.mu);
}

/* ------------------------------------------------------------------------------------------------ clip: the clipboard */

enum { SNAPSHOT_LIMIT = 8 << 20, MAX_ITEMS = 40, CHUNK = 200 << 10 };
enum { RETURN_MS = 60 }; /* an app that has fetched the text still has to write it */
enum { SNAPSHOT_MS = 500, MODIFIER_MS = 1500, TAKEN_MS = 700, TRANSFER_MS = 5000 };

#define ATOMS(F) \
    F(CLIPBOARD, "CLIPBOARD") F(TARGETS, "TARGETS") F(MULTIPLE, "MULTIPLE") F(TIMESTAMP, "TIMESTAMP") F(INCR, "INCR") \
    F(ATOM_PAIR, "ATOM_PAIR") F(UTF8, "UTF8_STRING") F(TEXT, "TEXT") F(PLAIN, "text/plain") \
    F(PLAIN_UTF8, "text/plain;charset=utf-8") F(HINT, "x-kde-passwordManagerHint") F(MANAGER, "CLIPBOARD_MANAGER") \
    F(SAVE_TARGETS, "SAVE_TARGETS") F(MINE, "BLOODHUSH_SELECTION") F(CLOCK, "BLOODHUSH_TIME") \
    F(ACTIVE, "_NET_ACTIVE_WINDOW") F(PID, "_NET_WM_PID") F(NAME, "_NET_WM_NAME")
enum {
#define F(id, name) A_##id,
    ATOMS(F)
#undef F
    A_COUNT
};
static const char *const atom_names[A_COUNT] = {
#define F(id, name) name,
    ATOMS(F)
#undef F
};

typedef struct {
    xcb_atom_t target, type;
    uint8_t format;
    uint8_t *bytes;
    size_t len;
} Item;

/* What the clipboard holds while it is ours. A transfer under way keeps it alive after a newer one came. */
typedef struct {
    int refs;
    int count;
    bool temporary; /* clipboard histories are asked not to keep it */
    Item item[MAX_ITEMS];
} Content;

/* A text too long for one property goes over in pieces */
typedef struct Transfer {
    struct Transfer *next;
    Content *content;
    const uint8_t *bytes;
    size_t len, off;
    xcb_window_t to;
    xcb_atom_t property, type;
    uint8_t format;
    uint64_t until;
} Transfer;

typedef struct Job {
    struct Job *next;
    void (*run)(struct Job *);
    bool done;
    bool alone; /* nobody waits for it: the thread frees it */
} Job;

static struct {
    /* shared */
    pthread_mutex_t mu;
    pthread_cond_t finished;
    pthread_t thread;
    bool tried, alive;
    int fd;
    Job *first;
    /* of the thread */
    XConn x;
    xcb_atom_t atom[A_COUNT];
    xcb_window_t win;
    Content *ours;
    xcb_timestamp_t since;
    Content *ours_primary;
    Transfer *transfers;
    Content *before;       /* what was there before the paste */
    uint64_t restore_at;   /* 0: nothing to bring back */
    Keymap map;
    bool map_known;
    xcb_window_t active;
    /* what came in while waiting */
    uint32_t taken;        /* how often our text was fetched */
    uint32_t taken_front;  /* by the app in front (X11) */
    xcb_selection_notify_event_t answer;
    bool answered;
    bool arrived;          /* a piece of a long answer */
    xcb_timestamp_t clock;
    bool clock_told;
    uint32_t behind;       /* the last character we pasted, where and when (X11) */
    xcb_window_t behind_window;
    uint64_t behind_at;
    bool fetched;          /* somebody has read what we put there last */
    bool wl;               /* the clipboard is the one of Wayland, see linux_wl_clip.c */
} g_clip = {.mu = PTHREAD_MUTEX_INITIALIZER, .finished = PTHREAD_COND_INITIALIZER, .fd = -1};

#define AT(id) (g_clip.atom[A_##id])

static Content *content_new(void) {
    Content *c = calloc(1, sizeof *c);
    if (c) c->refs = 1;
    return c;
}

static void content_drop(Content *c) {
    if (!c || --c->refs) return;
    for (int i = 0; i < c->count; i++) free(c->item[i].bytes);
    free(c);
}

static bool content_add(Content *c, xcb_atom_t target, xcb_atom_t type, uint8_t format, const void *bytes, size_t len) {
    if (c->count == MAX_ITEMS) return false;
    uint8_t *copy = malloc(len + 1);
    if (!copy) return false;
    memcpy(copy, bytes, len);
    copy[len] = 0;
    c->item[c->count++] = (Item){target, type, format, copy, len};
    return true;
}

static Content *text_content(const char *text, bool temporary) {
    Content *c = content_new();
    if (!c || !content_add(c, AT(UTF8), AT(UTF8), 8, text, strlen(text))) {
        content_drop(c);
        return NULL;
    }
    c->temporary = temporary;
    if (temporary) content_add(c, AT(HINT), AT(HINT), 8, "secret", 6);
    return c;
}

static const Item *content_find(const Content *c, xcb_atom_t target) {
    for (int i = 0; i < c->count; i++)
        if (c->item[i].target == target) return &c->item[i];
    return NULL;
}

static void *property(xcb_window_t w, xcb_atom_t prop, bool remove, xcb_atom_t *type, uint8_t *format, size_t *len) {
    xcb_get_property_reply_t *r =
        x.get_property_reply(g_clip.x.c, x.get_property(g_clip.x.c, remove, w, prop, XCB_ATOM_ANY, 0, 1u << 26), NULL);
    void *copy = NULL;
    if (r && r->type != XCB_ATOM_NONE) {
        size_t n = (size_t)x.get_property_value_length(r);
        copy = malloc(n + 1);
        if (copy) {
            memcpy(copy, x.get_property_value(r), n);
            ((char *)copy)[n] = 0;
            if (type) *type = r->type;
            if (format) *format = r->format;
            if (len) *len = n;
        }
    }
    free(r);
    return copy;
}

static void put_property(xcb_window_t w, xcb_atom_t prop, xcb_atom_t type, uint8_t format, const void *d, size_t bytes) {
    x.change_property(g_clip.x.c, XCB_PROP_MODE_REPLACE, w, prop, type, format, (uint32_t)(bytes / (format / 8)), d);
}

static size_t chunk_size(void) {
    size_t most = (size_t)x.get_maximum_request_length(g_clip.x.c) * 4 - 64;
    return most < CHUNK ? most & ~(size_t)3 : CHUNK;
}

static uint8_t *latin1(const char *s, size_t *len) {
    uint8_t *out = malloc(strlen(s) + 1), *o = out;
    for (const uint8_t *p = (const uint8_t *)s; out && *p;) {
        if (*p < 0x80) *o++ = *p++;
        else if ((*p == 0xc2 || *p == 0xc3) && p[1]) *o++ = (uint8_t)((*p & 3) << 6 | (p[1] & 0x3f)), p += 2;
        else for (*o++ = '?', p++; (*p & 0xc0) == 0x80; p++);
    }
    *len = out ? (size_t)(o - out) : 0;
    return out;
}

/* Puts what was asked for into the property of the asker. */
static bool serve(Content *c, xcb_window_t to, xcb_atom_t target, xcb_atom_t prop, xcb_timestamp_t since, bool *text_taken) {
    if (target == AT(TIMESTAMP)) {
        put_property(to, prop, XCB_ATOM_INTEGER, 32, &since, 4);
        return true;
    }
    const Item *text = content_find(c, AT(UTF8));
    if (target == AT(TARGETS)) {
        xcb_atom_t list[MAX_ITEMS + 8];
        int n = 0;
        list[n++] = AT(TARGETS);
        list[n++] = AT(TIMESTAMP);
        list[n++] = AT(MULTIPLE);
        if (text) {
            list[n++] = AT(PLAIN_UTF8);
            list[n++] = AT(TEXT);
            list[n++] = XCB_ATOM_STRING;
            list[n++] = AT(PLAIN);
        }
        for (int i = 0; i < c->count; i++) list[n++] = c->item[i].target;
        put_property(to, prop, XCB_ATOM_ATOM, 32, list, (size_t)n * 4);
        return true;
    }
    const Item *it = content_find(c, target);
    if (!it && text) {
        if (target == XCB_ATOM_STRING) {
            size_t n;
            uint8_t *l = latin1((const char *)text->bytes, &n);
            if (l && n <= chunk_size()) {
                put_property(to, prop, XCB_ATOM_STRING, 8, l, n);
                free(l);
                *text_taken = true;
                return true;
            }
            free(l);
            return false;
        }
        if (target == AT(TEXT) || target == AT(PLAIN) || target == AT(PLAIN_UTF8)) it = text;
    }
    if (!it) return false;
    if (it == text) *text_taken = true;
    xcb_atom_t type = it == text && target != AT(TEXT) ? target : it->type;
    if (it->len <= chunk_size()) {
        put_property(to, prop, type, it->format, it->bytes, it->len);
        return true;
    }
    Transfer *t = calloc(1, sizeof *t);
    if (!t) return false;
    c->refs++;
    *t = (Transfer){g_clip.transfers, c, it->bytes, it->len, 0, to, prop, type, it->format, now() + TRANSFER_MS};
    g_clip.transfers = t;
    uint32_t mask = XCB_EVENT_MASK_PROPERTY_CHANGE, size = (uint32_t)it->len;
    x.change_window_attributes(g_clip.x.c, to, XCB_CW_EVENT_MASK, &mask);
    put_property(to, prop, AT(INCR), 32, &size, 4);
    return true;
}

static void transfer_end(Transfer *t) {
    for (Transfer **p = &g_clip.transfers; *p; p = &(*p)->next)
        if (*p == t) {
            *p = t->next;
            break;
        }
    content_drop(t->content);
    free(t);
}

static void transfer_go_on(xcb_window_t w, xcb_atom_t prop) {
    for (Transfer *t = g_clip.transfers; t; t = t->next) {
        if (t->to != w || t->property != prop) continue;
        size_t left = t->len - t->off, n = left < chunk_size() ? left : chunk_size();
        put_property(w, prop, t->type, t->format, t->bytes + t->off, n); /* the empty piece at the end says: that was all */
        t->off += n;
        t->until = now() + TRANSFER_MS;
        if (!n) transfer_end(t);
        return;
    }
}

/* Some apps (Alacritty) talk to the clipboard over a connection of its own: then the process counts. */
static bool from_front(xcb_window_t win) {
    if (!g_clip.active) return false;
    if (((g_clip.active ^ win) & ~g_clip.x.id_mask) == 0) return true;
    uint32_t pid = x_pid(&g_clip.x, win);
    return pid && pid == x_pid(&g_clip.x, g_clip.active);
}

static void on_request(const xcb_selection_request_event_t *q) {
    Content *c = q->selection == AT(CLIPBOARD) ? g_clip.ours : q->selection == XCB_ATOM_PRIMARY ? g_clip.ours_primary : NULL;
    xcb_atom_t prop = q->property ? q->property : q->target;
    bool ok = false, text = false;
    if (c && q->target == AT(MULTIPLE) && q->property) {
        size_t len = 0;
        xcb_atom_t *pair = property(q->requestor, prop, false, NULL, NULL, &len);
        for (size_t i = 0; pair && i + 1 < len / 4; i += 2)
            if (pair[i] == AT(MULTIPLE) || !serve(c, q->requestor, pair[i], pair[i + 1], g_clip.since, &text)) pair[i + 1] = 0;
        if (pair) put_property(q->requestor, prop, AT(ATOM_PAIR), 32, pair, len), ok = true;
        free(pair);
    } else if (c) {
        ok = serve(c, q->requestor, q->target, prop, g_clip.since, &text);
    }
    if (text) {
        g_clip.fetched = true;
        g_clip.taken++;
        if (from_front(q->requestor)) g_clip.taken_front++;
    }
    TALK("selection asked by %x: %u %s", q->requestor, q->target, ok ? "given" : "refused");
    xcb_selection_notify_event_t n = {.response_type = XCB_SELECTION_NOTIFY, .time = q->time, .requestor = q->requestor,
                                      .selection = q->selection, .target = q->target, .property = ok ? prop : 0};
    char event[32] = {0};
    memcpy(event, &n, sizeof n);
    x.send_event(g_clip.x.c, 0, q->requestor, 0, event);
}

static void forget_before(void) {
    content_drop(g_clip.before);
    g_clip.before = NULL;
    g_clip.restore_at = 0;
}

static xcb_window_t read_active(void) {
    size_t len = 0;
    xcb_window_t *w = property(g_clip.x.root, AT(ACTIVE), false, NULL, NULL, &len), id = w && len >= 4 ? *w : 0;
    free(w);
    return id;
}

/* Somebody copied something: that is newer than what we kept. */
void lede_clip_lost(void) {
    content_drop(g_clip.ours);
    g_clip.ours = NULL;
    forget_before();
}

static void clip_event(const xcb_generic_event_t *e) {
    switch (e->response_type & 0x7f) {
        case XCB_SELECTION_REQUEST:
            on_request((const void *)e);
            break;
        case XCB_SELECTION_CLEAR: {
            const xcb_selection_clear_event_t *c = (const void *)e;
            if (c->selection == AT(CLIPBOARD) && g_clip.ours && !g_clip.wl) {
                lede_clip_lost();
            } else if (c->selection == XCB_ATOM_PRIMARY) {
                content_drop(g_clip.ours_primary);
                g_clip.ours_primary = NULL;
            }
            break;
        }
        case XCB_SELECTION_NOTIFY:
            g_clip.answer = *(const xcb_selection_notify_event_t *)(const void *)e;
            g_clip.answered = true;
            break;
        case XCB_PROPERTY_NOTIFY: {
            const xcb_property_notify_event_t *p = (const void *)e;
            if (p->window == g_clip.x.root) {
                if (p->atom == AT(ACTIVE)) {
                    g_clip.active = read_active();
                    lede_internal_bump_active_app_gen();
                }
            } else if (p->window == g_clip.win) {
                if (p->atom == AT(CLOCK)) g_clip.clock = p->time, g_clip.clock_told = true;
                if (p->atom == AT(MINE) && p->state == XCB_PROPERTY_NEW_VALUE) g_clip.arrived = true;
            } else if (p->state == XCB_PROPERTY_DELETE) {
                transfer_go_on(p->window, p->atom);
            }
            break;
        }
        case XCB_MAPPING_NOTIFY:
            g_clip.map_known = false;
            break;
        default:
            break;
    }
}

/* Everything that is waiting, then sleep until something comes or `until`. False when that moment has come. */
static bool clip_turn(uint64_t until) {
    bool any = false;
    xcb_generic_event_t *e;
    x.flush(g_clip.x.c);
    while ((e = x.poll_for_event(g_clip.x.c))) {
        clip_event(e);
        free(e);
        any = true;
    }
    if (any) return true;
    if (x.connection_has_error(g_clip.x.c)) return false;
    uint64_t t = now();
    if (until && t >= until) return false;
    int wl = g_clip.wl ? lede_wl_clip_begin(&any) : -1;
    if (any) return true;
    struct pollfd p[3] = {{x.get_file_descriptor(g_clip.x.c), POLLIN, 0}, {g_clip.fd, POLLIN, 0}, {wl, POLLIN, 0}};
    poll(p, 3, until ? (int)(until - t) : -1);
    if (p[1].revents) drain_fd(g_clip.fd);
    if (wl >= 0) lede_wl_clip_end(p[2].revents != 0);
    return true;
}

#define CLIP_WAIT(condition, until) while (!(condition) && clip_turn(until)) {}

static void clip_sleep(unsigned ms) {
    uint64_t until = now() + ms;
    CLIP_WAIT(false, until);
}

static xcb_timestamp_t server_time(void) {
    g_clip.clock_told = false;
    x.change_property(g_clip.x.c, XCB_PROP_MODE_APPEND, g_clip.win, AT(CLOCK), XCB_ATOM_INTEGER, 32, 0, NULL);
    uint64_t until = now() + 1000;
    CLIP_WAIT(g_clip.clock_told, until);
    return g_clip.clock_told ? g_clip.clock : XCB_CURRENT_TIME;
}

/* ---- The same content by the names of Wayland ---- */

static const char *const text_types[] = {"text/plain;charset=utf-8", "text/plain", "UTF8_STRING", "TEXT", "STRING"};
enum { TEXT_TYPES = sizeof text_types / sizeof *text_types };

static xcb_atom_t atom_of(const char *name) {
    xcb_intern_atom_reply_t *r = x.intern_atom_reply(g_clip.x.c, x.intern_atom(g_clip.x.c, 0, (uint16_t)strlen(name), name), NULL);
    xcb_atom_t atom = r ? r->atom : 0;
    free(r);
    return atom;
}

static void name_of(xcb_atom_t atom, char out[128]) {
    xcb_get_atom_name_reply_t *r = x.get_atom_name_reply(g_clip.x.c, x.get_atom_name(g_clip.x.c, atom), NULL);
    int n = r ? x.get_atom_name_name_length(r) : 0;
    if (n > 127) n = 0;
    if (n) memcpy(out, x.get_atom_name_name(r), (size_t)n);
    out[n] = 0;
    free(r);
}

static bool wl_own(const Content *c) {
    char name[MAX_ITEMS][128];
    const char *types[MAX_ITEMS + TEXT_TYPES];
    int n = 0;
    for (int i = 0; i < c->count; i++) {
        if (c->item[i].target == AT(UTF8)) {
            for (int k = 0; k < TEXT_TYPES; k++) types[n++] = text_types[k];
        } else {
            name_of(c->item[i].target, name[i]);
            if (name[i][0]) types[n++] = name[i];
        }
    }
    return lede_wl_clip_own(types, n);
}

const uint8_t *lede_clip_give(const char *type, size_t *len) {
    const Content *c = g_clip.ours;
    bool text = false;
    for (int i = 0; i < TEXT_TYPES; i++) text |= !strcmp(type, text_types[i]);
    const Item *it = c ? content_find(c, text ? AT(UTF8) : atom_of(type)) : NULL;
    if (!it) return NULL;
    if (text) g_clip.fetched = true, g_clip.taken++;
    *len = it->len;
    return it->bytes;
}

/* Takes the clipboard with this content (and the reference to it). */
static bool clip_own(Content *c) {
    if (!c) return false;
    if (g_clip.wl) {
        content_drop(g_clip.ours);
        g_clip.ours = c;
        g_clip.since = XCB_CURRENT_TIME;
        g_clip.fetched = false;
        if (!wl_own(c)) {
            lede_clip_lost();
            return false;
        }
        uint64_t until = now() + 300;
        CLIP_WAIT(lede_wl_clip_told(), until);
        g_clip.taken = 0;
        return true;
    }
    xcb_timestamp_t t = server_time();
    x.set_selection_owner(g_clip.x.c, g_clip.win, AT(CLIPBOARD), t);
    xcb_get_selection_owner_reply_t *r =
        x.get_selection_owner_reply(g_clip.x.c, x.get_selection_owner(g_clip.x.c, AT(CLIPBOARD)), NULL);
    bool ok = r && r->owner == g_clip.win;
    free(r);
    if (!ok) {
        content_drop(c);
        return false;
    }
    content_drop(g_clip.ours);
    g_clip.ours = c;
    g_clip.since = t;
    g_clip.fetched = false;
    g_clip.taken = g_clip.taken_front = 0;
    return true;
}

static uint8_t *clip_read(xcb_atom_t target, uint64_t until, xcb_atom_t *type, uint8_t *format, size_t *len) {
    g_clip.answered = g_clip.arrived = false;
    x.delete_property(g_clip.x.c, g_clip.win, AT(MINE));
    x.convert_selection(g_clip.x.c, g_clip.win, AT(CLIPBOARD), target, AT(MINE), XCB_CURRENT_TIME);
    CLIP_WAIT(g_clip.answered && g_clip.answer.target == target, until);
    if (!g_clip.answered || g_clip.answer.target != target || !g_clip.answer.property) return NULL;
    g_clip.arrived = false;
    uint8_t *data = property(g_clip.win, AT(MINE), true, type, format, len);
    if (!data || *type != AT(INCR)) return data;
    free(data);
    size_t have = 0;
    data = NULL;
    for (;;) {
        x.flush(g_clip.x.c);
        CLIP_WAIT(g_clip.arrived, until);
        if (!g_clip.arrived) break;
        g_clip.arrived = false;
        size_t n = 0;
        uint8_t *piece = property(g_clip.win, AT(MINE), true, type, format, &n);
        if (piece && !n) { /* the empty piece: that was all */
            *len = have;
            if (!data) return piece;
            free(piece);
            return data;
        }
        uint8_t *more = piece && have + n <= SNAPSHOT_LIMIT ? realloc(data, have + n + 1) : NULL;
        if (!more) {
            free(piece);
            break;
        }
        data = more;
        memcpy(data + have, piece, n);
        have += n;
        data[have] = 0;
        free(piece);
    }
    free(data);
    return NULL;
}

/* Worth keeping? Names that only mean something to the app that offered them, and second copies of the text, are not. */
static bool keep_target(const char *n) {
    static const char *const skip[] = {"TARGETS", "MULTIPLE", "TIMESTAMP", "SAVE_TARGETS", "DELETE", "INSERT_PROPERTY",
        "INSERT_SELECTION", "STRING", "TEXT", "UTF8_STRING", "COMPOUND_TEXT", "text/plain", "GTK_TEXT_BUFFER_CONTENTS",
        "application/x-gtk-text-buffer-rich-text", "x-kde-passwordManagerHint", NULL};
    for (int i = 0; skip[i]; i++)
        if (!strcmp(n, skip[i])) return false;
    return strncmp(n, "text/plain;", 11) != 0 && strncmp(n, "image/", 6) != 0;
}

/* What others offer on Wayland, as a list of X11 would be */
static uint8_t *wl_offered(uint8_t *format, size_t *len) {
    char *const *types;
    int n = lede_wl_clip_types(&types);
    xcb_atom_t *list = n ? calloc((size_t)n, sizeof *list) : NULL;
    for (int i = 0; list && i < n; i++) list[i] = atom_of(types[i]);
    *format = 32;
    *len = (size_t)n * 4;
    return (uint8_t *)list;
}

static uint8_t *wl_read(xcb_atom_t target, uint64_t until, xcb_atom_t *type, uint8_t *format, size_t *len) {
    char name[128];
    name_of(target, name);
    *type = target;
    *format = 8;
    return lede_wl_clip_read(name, until, SNAPSHOT_LIMIT, len);
}

/* All of the clipboard, or NULL: nothing there, too much, or its owner does not answer in time. */
static Content *clip_snapshot(bool wl) {
    uint64_t until = now() + SNAPSHOT_MS;
    xcb_atom_t type = 0;
    uint8_t format = 0;
    size_t len = 0, sum = 0;
    xcb_atom_t *offered = (xcb_atom_t *)(void *)(wl ? wl_offered(&format, &len) : clip_read(AT(TARGETS), until, &type, &format, &len));
    if (!offered || format != 32) {
        free(offered);
        return NULL;
    }
    Content *c = content_new();
    size_t n = len / 4;
    xcb_atom_t text = 0, image = 0, want[MAX_ITEMS + 2];
    int wanted = 0;
    bool secret = false; /* a password: whoever gets it back must be told that again, or it ends in a history */
    xcb_get_atom_name_cookie_t *ask = calloc(n + 1, sizeof *ask);
    for (size_t i = 0; ask && i < n; i++) ask[i] = x.get_atom_name(g_clip.x.c, offered[i]);
    for (size_t i = 0; ask && i < n; i++) {
        xcb_get_atom_name_reply_t *r = x.get_atom_name_reply(g_clip.x.c, ask[i], NULL);
        if (!r) continue;
        char name[128] = {0};
        int l = x.get_atom_name_name_length(r);
        if (l < (int)sizeof name) memcpy(name, x.get_atom_name_name(r), (size_t)l);
        free(r);
        secret |= offered[i] == AT(HINT);
        if (offered[i] == AT(UTF8) || (!text && offered[i] == AT(PLAIN_UTF8))) text = offered[i];
        else if (!strcmp(name, "image/png") || (!image && !strncmp(name, "image/", 6))) image = offered[i];
        else if (name[0] && keep_target(name) && wanted < MAX_ITEMS - 4) want[wanted++] = offered[i];
    }
    free(ask);
    free(offered);
    if (!text && !image && !wanted) text = XCB_ATOM_STRING; /* very old apps */
    if (image) want[wanted++] = image;
    if (text) want[wanted++] = text;
    for (int i = wanted - 1; c && i >= 0; i--) {
        uint8_t *data = (wl ? wl_read : clip_read)(want[i], until, &type, &format, &len);
        bool fits = data && (sum += len) <= SNAPSHOT_LIMIT;
        TALK("kept: %u as %u, %zu bytes, answered %d", want[i], data ? type : 0, data ? len : 0, g_clip.answered);
        if (fits && want[i] == text) content_add(c, AT(UTF8), AT(UTF8), 8, data, len);
        else if (fits) content_add(c, want[i], type, format ? format : 8, data, len);
        free(data);
        if (sum > SNAPSHOT_LIMIT || now() >= until) {
            content_drop(c);
            return NULL;
        }
    }
    if (c && !c->count) content_drop(c), c = NULL;
    if (c && secret) content_add(c, AT(HINT), AT(HINT), 8, "secret", 6);
    return c;
}

static void clip_restore(void) {
    Content *c = g_clip.before;
    g_clip.before = NULL;
    g_clip.restore_at = 0;
    if (c && g_clip.ours) clip_own(c);
    else content_drop(c);
}

/* ------------------------------------------------------------------------------------------------ clip: jobs */

static void *clip_main(void *arg) {
    (void)arg;
    pthread_setname_np(pthread_self(), "bloodhush-clip");
    g_clip.wl = on_wayland() && lede_wl_clip_open();
    for (;;) {
        pthread_mutex_lock(&g_clip.mu);
        Job *j = g_clip.first;
        if (j) g_clip.first = j->next;
        pthread_mutex_unlock(&g_clip.mu);
        if (j) {
            j->run(j);
            x.flush(g_clip.x.c);
            if (j->alone) {
                free(j);
                continue;
            }
            pthread_mutex_lock(&g_clip.mu);
            j->done = true;
            pthread_cond_broadcast(&g_clip.finished);
            pthread_mutex_unlock(&g_clip.mu);
            continue;
        }
        uint64_t t = now(), until = g_clip.restore_at;
        if (until && t >= until) {
            clip_restore();
            continue;
        }
        for (Transfer *tr = g_clip.transfers, *next; tr; tr = next) {
            next = tr->next;
            if (t >= tr->until) transfer_end(tr); /* the asker is gone */
            else if (!until || tr->until < until) until = tr->until;
        }
        clip_turn(until);
        if (x.connection_has_error(g_clip.x.c)) break;
    }
    /* The X server is gone. Whoever waits must not wait for ever. */
    pthread_mutex_lock(&g_clip.mu);
    g_clip.alive = false;
    pthread_cond_broadcast(&g_clip.finished);
    pthread_mutex_unlock(&g_clip.mu);
    return NULL;
}

static bool clip_start_locked(void) {
    if (g_clip.tried) return g_clip.alive;
    g_clip.tried = true;
    if (!x_open(&g_clip.x)) return false;
    XConn *k = &g_clip.x;
    k->xtest = x_extension(k, "XTEST");
    xcb_intern_atom_cookie_t ask[A_COUNT];
    for (int i = 0; i < A_COUNT; i++) ask[i] = x.intern_atom(k->c, 0, (uint16_t)strlen(atom_names[i]), atom_names[i]);
    for (int i = 0; i < A_COUNT; i++) {
        xcb_intern_atom_reply_t *r = x.intern_atom_reply(k->c, ask[i], NULL);
        g_clip.atom[i] = r ? r->atom : 0;
        free(r);
    }
    uint32_t mask = XCB_EVENT_MASK_PROPERTY_CHANGE;
    g_clip.win = x.generate_id(k->c);
    x.create_window(k->c, 0, g_clip.win, k->root, -9, -9, 1, 1, 0, XCB_WINDOW_CLASS_INPUT_ONLY, 0, XCB_CW_EVENT_MASK, &mask);
    x.change_window_attributes(k->c, k->root, XCB_CW_EVENT_MASK, &mask);
    g_clip.active = read_active();
    g_clip.fd = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    g_clip.alive = pthread_create(&g_clip.thread, NULL, clip_main, NULL) == 0;
    return g_clip.alive;
}

/* Runs the job on the clip thread and waits for it. Each job sets itself an end. */
static bool clip_do(Job *j) {
    pthread_mutex_lock(&g_clip.mu);
    bool ok = clip_start_locked();
    if (ok) {
        Job **p = &g_clip.first;
        while (*p) p = &(*p)->next;
        *p = j;
        wake_fd(g_clip.fd);
        while (!j->done && g_clip.alive) pthread_cond_wait(&g_clip.finished, &g_clip.mu);
        ok = j->done;
        for (p = &g_clip.first; *p; p = &(*p)->next)
            if (*p == j) {
                *p = j->next;
                break;
            }
    }
    pthread_mutex_unlock(&g_clip.mu);
    return ok;
}

/* ------------------------------------------------------------------------------------------------ bus: the thread */

#define APP_ID LEDE_LINUX_APP_ID
#define PORTAL "org.freedesktop.portal.Desktop"
#define PORTAL_PATH "/org/freedesktop/portal/desktop"
#define REMOTE "org.freedesktop.portal.RemoteDesktop"
#define SHORTCUTS "org.freedesktop.portal.GlobalShortcuts"
#define STORE "org.freedesktop.impl.portal.PermissionStore"

enum { PORTAL_MS = 1500, BUS_CALL_MS = 2000 };

typedef struct BusJob {
    void (*run)(struct BusJob *);
    _Atomic bool done;
} BusJob;

static struct {
    pthread_mutex_t mu;
    pthread_cond_t finished;
    pthread_t thread;
    bool running;
    _Atomic bool stop;
    _Atomic bool looked; /* the first look around is over */
    void *_Atomic rust;
    _Atomic int keys;    /* LEDE_KEYS_* */
    _Atomic int paste;   /* LEDE_PERM_* */
    _Atomic int32_t repeat_delay; /* of a held key in ms, 0 when it does not repeat, -1 when nobody told */
    _Atomic uint64_t pressed_at; /* the desktop's shortcut: its modifiers may still be held */
    char label[96];      /* under mu */
    char data_dir[512];  /* under mu, set before the thread runs */
    /* of the thread */
    GMainContext *ctx;
    GDBusConnection *bus, *a11y;
    char app[256];       /* how the portal knows this process */
    unsigned serial;
    bool asking_paste, asking_key;
    char key_session[200];
    char paste_session[200]; /* the permission of a desktop that cannot remember one: good while this is open */
    bool key_held, watched;
    char kwin_front[256]; /* KDE: the class of the window in front, as KWin tells */
    uint32_t kwin_pid;
    bool kwin_tells;
    bool kde;            /* Plasma 5: its own shortcut service instead of the portal */
    char a11y_front[2][200]; /* where the app in front was last time */
    char a11y_focus[2][200]; /* and the text with the cursor */
    GSettings *list, *ours;
    char ours_path[256];
    GSettings *keyboard;
} g_bus = {.mu = PTHREAD_MUTEX_INITIALIZER, .finished = PTHREAD_COND_INITIALIZER, .paste = LEDE_PERM_NOT_REQUIRED, .repeat_delay = -1};

typedef struct {
    bool done, late;
    uint32_t code;
    GVariant *results;
} Answer;

static GDBusConnection *bus_open(void) {
    gchar *address = g.g_dbus_address_get_for_bus_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    GDBusConnection *c = address ? g.g_dbus_connection_new_for_address_sync(
        address, G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION, NULL, NULL, NULL) : NULL;
    g.g_free(address);
    return c;
}

static GVariant *bus_call(GDBusConnection *c, const char *to, const char *path, const char *face, const char *method,
                          GVariant *args, int ms) {
    GError *err = NULL;
    GVariant *r = g.g_dbus_connection_call_sync(c, to, path, face, method, args, NULL, G_DBUS_CALL_FLAGS_NONE, ms, NULL, &err);
    if (err) {
        TALK("%s.%s: %s", face, method, err->message);
        g.g_error_free(err);
    }
    return r;
}

static GVariant *bus_property(GDBusConnection *c, const char *to, const char *path, const char *face, const char *name, int ms) {
    GVariant *r = bus_call(c, to, path, "org.freedesktop.DBus.Properties", "Get", g.g_variant_new("(ss)", face, name), ms);
    if (!r) return NULL;
    GVariant *v = NULL;
    g.g_variant_get(r, "(v)", &v);
    g.g_variant_unref(r);
    return v;
}

static uint32_t portal_number(const char *face, const char *name) {
    GVariant *v = bus_property(g_bus.bus, PORTAL, PORTAL_PATH, face, name, BUS_CALL_MS);
    uint32_t n = v && g.g_variant_is_of_type(v, VT("u")) ? g.g_variant_get_uint32(v) : 0;
    if (v) g.g_variant_unref(v);
    return n;
}

static void on_answer(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                      GVariant *args, gpointer data) {
    (void)c, (void)from, (void)path, (void)face, (void)signal;
    Answer *a = data;
    if (a->done) return;
    g.g_variant_get(args, "(u@a{sv})", &a->code, &a->results);
    a->done = true;
}

static gboolean on_late(gpointer data) {
    *(bool *)data = true;
    return FALSE;
}

static void put_option(GVariantBuilder *o, const char *name, GVariant *v) { g.g_variant_builder_add(o, "{sv}", name, v); }

static void my_path(char *out, size_t size, const char *what, const char *token) {
    char me[64];
    snprintf(me, sizeof me, "%s", g.g_dbus_connection_get_unique_name(g_bus.bus) + 1);
    for (char *p = me; *p; p++)
        if (*p == '.') *p = '_';
    snprintf(out, size, PORTAL_PATH "/%s/%s/%s", what, me, token);
}

/* One question to the portal. `make` builds the arguments around the finished options. ms 0: a person answers, wait for them.
 * False: no answer, and the question is taken back. Other signals and jobs go on meanwhile. */
typedef GVariant *(*MakeArgs)(GVariantBuilder *options, const void *with);

static bool portal_ask(const char *face, const char *method, GVariantBuilder *o, MakeArgs make, const void *with, unsigned ms,
                       Answer *a) {
    char token[32], path[200];
    memset(a, 0, sizeof *a);
    snprintf(token, sizeof token, "bloodhush%u", ++g_bus.serial);
    my_path(path, sizeof path, "request", token);
    put_option(o, "handle_token", g.g_variant_new_string(token));
    guint sub = g.g_dbus_connection_signal_subscribe(g_bus.bus, PORTAL, "org.freedesktop.portal.Request", "Response", path, NULL,
                                                     G_DBUS_SIGNAL_FLAGS_NONE, on_answer, a, NULL);
    GVariant *r = bus_call(g_bus.bus, PORTAL, PORTAL_PATH, face, method, make(o, with), BUS_CALL_MS);
    GSource *timer = NULL;
    if (r && ms) {
        timer = g.g_timeout_source_new(ms);
        g.g_source_set_callback(timer, on_late, &a->late, NULL);
        g.g_source_attach(timer, g_bus.ctx);
    }
    while (r && !a->done && !a->late && !atomic_load(&g_bus.stop)) g.g_main_context_iteration(g_bus.ctx, TRUE);
    if (r && !a->done) {
        GVariant *c = bus_call(g_bus.bus, PORTAL, path, "org.freedesktop.portal.Request", "Close", NULL, BUS_CALL_MS);
        if (c) g.g_variant_unref(c);
    }
    if (timer) {
        g.g_source_destroy(timer);
        g.g_source_unref(timer);
    }
    g.g_dbus_connection_signal_unsubscribe(g_bus.bus, sub);
    if (r) g.g_variant_unref(r);
    TALK("%s: %s %u", method, a->done ? "answer" : "no answer", a->code);
    return a->done;
}

static void answer_free(Answer *a) {
    if (a->results) g.g_variant_unref(a->results);
    a->results = NULL;
}

static GVariant *args_options(GVariantBuilder *o, const void *with) { (void)with; return g.g_variant_new("(a{sv})", o); }
static GVariant *args_session(GVariantBuilder *o, const void *with) { return g.g_variant_new("(oa{sv})", with, o); }

static void new_options(GVariantBuilder *o) { g.g_variant_builder_init(o, VT("a{sv}")); }

/* A session of the portal; `path` gets its name. */
static bool portal_session(const char *face, char *path, size_t size) {
    GVariantBuilder o;
    Answer a;
    char token[32];
    snprintf(token, sizeof token, "bloodhush%u", ++g_bus.serial);
    new_options(&o);
    put_option(&o, "session_handle_token", g.g_variant_new_string(token));
    bool ok = portal_ask(face, "CreateSession", &o, args_options, NULL, PORTAL_MS, &a) && a.code == 0;
    const char *handle = NULL;
    if (ok && a.results && g.g_variant_lookup(a.results, "session_handle", "&s", &handle)) snprintf(path, size, "%s", handle);
    else my_path(path, size, "session", token);
    answer_free(&a);
    return ok;
}

static void portal_session_close(const char *path) {
    GVariant *r = bus_call(g_bus.bus, PORTAL, path, "org.freedesktop.portal.Session", "Close", NULL, BUS_CALL_MS);
    if (r) g.g_variant_unref(r);
}

/* ---- Small notes in the data folder, one line each, readable only for this person ---- */

static void note_path(char *out, size_t size, const char *name) {
    pthread_mutex_lock(&g_bus.mu);
    snprintf(out, size, "%s/%s", g_bus.data_dir, name);
    pthread_mutex_unlock(&g_bus.mu);
}

static char *note_read(const char *name) {
    char path[640];
    note_path(path, sizeof path, name);
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return NULL;
    char *text = calloc(1, 8192);
    ssize_t n = text ? read(fd, text, 8191) : -1;
    close(fd);
    if (n < 0) free(text), text = NULL;
    return text;
}

static bool note_write(const char *name, const char *text) {
    char path[640], fresh[660];
    note_path(path, sizeof path, name);
    snprintf(fresh, sizeof fresh, "%s.new", path);
    (void)unlink(fresh);
    int fd = open(fresh, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (fd < 0) return false;
    size_t n = strlen(text);
    bool ok = write(fd, text, n) == (ssize_t)n && fsync(fd) == 0;
    ok &= close(fd) == 0;
    ok = ok && rename(fresh, path) == 0;
    if (!ok) (void)unlink(fresh);
    return ok;
}

/* ---- Who we are for the portal: it keeps its permissions by the name of the systemd unit ---- */

static bool read_unit(char *out, size_t size) {
    char line[512] = {0};
    int fd = open("/proc/self/cgroup", O_RDONLY | O_CLOEXEC);
    ssize_t n = fd < 0 ? -1 : read(fd, line, sizeof line - 1);
    if (fd >= 0) close(fd);
    if (n <= 0) return false;
    line[strcspn(line, "\n")] = 0;
    char *unit = strrchr(line, '/');
    snprintf(out, size, "%s", unit ? unit + 1 : "");
    return true;
}

static bool has_desktop_file(void) {
    const char *home = getenv("XDG_DATA_HOME"), *dirs = getenv("XDG_DATA_DIRS");
    char all[2048], path[2300], *rest = all;
    if (home && *home) snprintf(all, sizeof all, "%s:%s", home, dirs && *dirs ? dirs : "/usr/local/share:/usr/share");
    else snprintf(all, sizeof all, "%s/.local/share:%s", getenv("HOME") ? getenv("HOME") : "", dirs && *dirs ? dirs : "/usr/local/share:/usr/share");
    for (char *d; (d = strsep(&rest, ":"));) {
        snprintf(path, sizeof path, "%s/applications/" APP_ID ".desktop", d);
        if (*d && access(path, R_OK) == 0) return true;
    }
    return false;
}

/* Started from a terminal or by the shortcut of GNOME we would be a part of that program: another name for the portal, which
 * then asks again, and the end of the app when that program is restarted. So it moves into a unit of its own, as if it had
 * been started by its icon. */
static void learn_app_id(void) {
    char unit[300] = "";
    read_unit(unit, sizeof unit);
    bool has_name = has_desktop_file();
    if (has_name) {
        GVariantBuilder none;
        new_options(&none);
        GVariant *r = bus_call(g_bus.bus, PORTAL, PORTAL_PATH, "org.freedesktop.host.portal.Registry", "Register",
                               g.g_variant_new("(sa{sv})", APP_ID, &none), BUS_CALL_MS); /* xdg-desktop-portal 1.20 */
        if (r) g.g_variant_unref(r);
        if (!strstr(unit, APP_ID)) {
            char name[80];
            snprintf(name, sizeof name, "app-" APP_ID "-%d.scope", (int)getpid());
            GVariantBuilder props, pids, aux;
            g.g_variant_builder_init(&props, VT("a(sv)"));
            g.g_variant_builder_init(&pids, VT("au"));
            g.g_variant_builder_init(&aux, VT("a(sa(sv))"));
            g.g_variant_builder_add(&pids, "u", (guint32)getpid());
            g.g_variant_builder_add(&props, "(sv)", "PIDs", g.g_variant_new("au", &pids));
            g.g_variant_builder_add(&props, "(sv)", "Slice", g.g_variant_new_string("app.slice"));
            r = bus_call(g_bus.bus, "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager",
                         "StartTransientUnit", g.g_variant_new("(ssa(sv)a(sa(sv)))", name, "fail", &props, &aux), BUS_CALL_MS);
            if (r) g.g_variant_unref(r);
            for (int i = 0; r && i < 100 && !strstr(unit, APP_ID); i++) {
                usleep(2000);
                read_unit(unit, sizeof unit);
            }
        }
    }
    /* Any name will do, as long as the same way of starting gives the same one: numbers that change are left out. */
    char *o = g_bus.app;
    if (strstr(unit, APP_ID)) snprintf(g_bus.app, sizeof g_bus.app, "%s", APP_ID);
    else if (strncmp(unit, "app-", 4)) snprintf(g_bus.app, sizeof g_bus.app, "-");
    else {
        for (const char *p = unit; *p && o < g_bus.app + sizeof g_bus.app - 1; p++)
            if (!isdigit((unsigned char)*p) && !isspace((unsigned char)*p)) *o++ = *p;
        *o = 0;
    }
}

/* ------------------------------------------------------------------------------------------------ bus: paste by the portal */

/* desktop-paste:  yes <app> <token>   or   no <app> -   one line for each way the app was started.
 * ask <app> -   allowed, but the desktop gave no token (KDE Plasma 5; GNOME with "Remember" off): it has to ask at each start */
#define PASTE_NOTE "desktop-paste"

static bool paste_note(char *word, size_t word_size, char *token, size_t token_size) {
    char *text = note_read(PASTE_NOTE), *rest = text, *line;
    bool found = false;
    while (text && (line = strsep(&rest, "\n"))) {
        char w[8], app[256], t[256];
        if (sscanf(line, "%7s %255s %255s", w, app, t) == 3 && !strcmp(app, g_bus.app)) {
            snprintf(word, word_size, "%s", w);
            snprintf(token, token_size, "%s", t);
            found = true;
            break;
        }
    }
    free(text);
    return found;
}

static void paste_note_put(const char *word, const char *token) {
    char w[8] = "", t[256] = "";
    if (paste_note(w, sizeof w, t, sizeof t) && !strcmp(w, word) && !strcmp(t, token)) return;
    char *old = note_read(PASTE_NOTE), *rest = old, *line, fresh[4096];
    int n = snprintf(fresh, sizeof fresh, "%s %s %s\n", word, g_bus.app, token);
    for (int i = 0; old && i < 8 && (line = strsep(&rest, "\n"));) {
        char app[256] = "";
        if (sscanf(line, "%*s %255s", app) != 1 || !strcmp(app, g_bus.app)) continue;
        if (n + strlen(line) + 2 < sizeof fresh) n += snprintf(fresh + n, sizeof fresh - (size_t)n, "%s\n", line), i++;
    }
    free(old);
    note_write(PASTE_NOTE, fresh);
}

/* Would the portal open the keyboard without a question? Its own list of permissions says so. */
static bool token_is_good(const char *token) {
    GVariant *r = bus_call(g_bus.bus, STORE, "/org/freedesktop/impl/portal/PermissionStore", STORE, "Lookup",
                           g.g_variant_new("(ss)", "remote-desktop", token), BUS_CALL_MS);
    if (r) g.g_variant_unref(r);
    return r != NULL;
}

static void set_paste(int state) {
    if (atomic_exchange(&g_bus.paste, state) != state) lede_linux_input_wake();
}

static void look_at_paste(void) {
    char word[8], token[256];
    if (g_bus.paste_session[0]) set_paste(LEDE_PERM_GRANTED);
    else if (!(portal_number(REMOTE, "AvailableDeviceTypes") & 1) || portal_number(REMOTE, "version") < 2) set_paste(LEDE_PERM_NOT_REQUIRED);
    else if (!paste_note(word, sizeof word, token, sizeof token)) set_paste(LEDE_PERM_UNKNOWN);
    else if (!strcmp(word, "no")) set_paste(LEDE_PERM_DENIED);
    else set_paste(!strcmp(word, "yes") && token_is_good(token) ? LEDE_PERM_GRANTED : LEDE_PERM_UNKNOWN);
}

typedef struct { const char *session, *parent; } Opening;
static GVariant *args_start(GVariantBuilder *o, const void *with) {
    const Opening *w = with;
    return g.g_variant_new("(osa{sv})", w->session, w->parent, o);
}

/* Opens the portal's keyboard. Without a token a person is asked, otherwise nobody may be. */
static bool remote_open(char *session, size_t size, const char *token, const char *parent, uint32_t *answer) {
    *answer = 2;
    if (!portal_session(REMOTE, session, size)) return false;
    GVariantBuilder o;
    Answer a;
    new_options(&o);
    put_option(&o, "types", g.g_variant_new_uint32(1));
    put_option(&o, "persist_mode", g.g_variant_new_uint32(2));
    if (token) put_option(&o, "restore_token", g.g_variant_new_string(token));
    bool ok = portal_ask(REMOTE, "SelectDevices", &o, args_session, session, PORTAL_MS, &a) && a.code == 0;
    answer_free(&a);
    if (ok) {
        const Opening w = {session, parent};
        new_options(&o);
        ok = portal_ask(REMOTE, "Start", &o, args_start, &w, token ? PORTAL_MS : 0, &a);
        uint32_t devices = 0;
        const char *fresh = NULL;
        if (ok) *answer = a.code;
        ok = ok && a.code == 0 && a.results && g.g_variant_lookup(a.results, "devices", "u", &devices) && (devices & 1);
        if (ok && g.g_variant_lookup(a.results, "restore_token", "&s", &fresh) && *fresh) paste_note_put("yes", fresh);
        else if (ok && !token) *answer = 3; /* allowed, and not to be remembered */
        answer_free(&a);
    }
    if (!ok) portal_session_close(session);
    return ok;
}

typedef struct {
    BusJob job;
    bool ok;
    char session[200];
} RemoteJob;

static void remote_open_job(BusJob *j) {
    RemoteJob *r = (RemoteJob *)j;
    char word[8], token[256];
    uint32_t answer;
    if (g_bus.paste_session[0]) {
        snprintf(r->session, sizeof r->session, "%s", g_bus.paste_session);
        r->ok = true;
        return;
    }
    r->ok = atomic_load(&g_bus.paste) == LEDE_PERM_GRANTED && paste_note(word, sizeof word, token, sizeof token)
        && !strcmp(word, "yes") && token_is_good(token)
        && remote_open(r->session, sizeof r->session, token, "", &answer);
    if (!r->ok) look_at_paste();
}

typedef struct {
    BusJob job;
    const char *session;
    int32_t key;      /* evdev. 0: press nothing */
    bool shift, by_sym, plain, ok; /* plain: without Ctrl */
} PressJob;

static void remote_press_job(BusJob *j) {
    PressJob *p = (PressJob *)j;
    const struct { int32_t key; uint32_t down; } step[6] = {
        {KEY_CTRL - 8, 1}, {KEY_SHIFT - 8, 1}, {p->key, 1}, {p->key, 0}, {KEY_SHIFT - 8, 0}, {KEY_CTRL - 8, 0}};
    p->ok = true;
    for (int i = 0; p->key && i < 6; i++) {
        if (!p->shift && (i == 1 || i == 4)) continue;
        if (p->plain && (i == 0 || i == 5)) continue;
        GVariantBuilder o;
        new_options(&o);
        bool sym = p->by_sym && (i == 2 || i == 3);
        GVariant *r = bus_call(g_bus.bus, PORTAL, PORTAL_PATH, REMOTE, sym ? "NotifyKeyboardKeysym" : "NotifyKeyboardKeycode",
                               g.g_variant_new("(oa{sv}iu)", p->session, &o, sym ? SYM_V : step[i].key, step[i].down), BUS_CALL_MS);
        p->ok &= r != NULL;
        if (r) g.g_variant_unref(r);
    }
    if (strcmp(p->session, g_bus.paste_session)) portal_session_close(p->session);
}

/* Shows the question of the desktop. */
typedef struct {
    BusJob job;
    char parent[40];
} AskJob;

static void paste_ask_job(BusJob *j) {
    AskJob *ask = (AskJob *)j;
    if (!g_bus.asking_paste && atomic_load(&g_bus.paste) != LEDE_PERM_NOT_REQUIRED) {
        g_bus.asking_paste = true;
        int32_t was = atomic_load(&g_bus.paste);
        set_paste(LEDE_PERM_UNKNOWN); /* the question is open: a second no is news too */
        char session[200];
        uint32_t answer;
        if (remote_open(session, sizeof session, NULL, ask->parent, &answer)) {
            if (g_bus.paste_session[0]) portal_session_close(g_bus.paste_session);
            g_bus.paste_session[0] = 0;
            if (answer == 3) {
                snprintf(g_bus.paste_session, sizeof g_bus.paste_session, "%s", session);
                paste_note_put("ask", "-");
            } else {
                portal_session_close(session);
            }
            set_paste(LEDE_PERM_GRANTED);
        } else if (answer == 1) {
            paste_note_put("no", "-");
            set_paste(LEDE_PERM_DENIED);
        } else { /* nobody answered */
            set_paste(was);
        }
        g_bus.asking_paste = false;
    }
    free(ask);
}

/* ------------------------------------------------------------------------------------------------ bus: the key */

#define MEDIA_KEYS "org.gnome.settings-daemon.plugins.media-keys"
#define OUR_PATH "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/bloodhush/"
#define KEY_NOTE "desktop-key"

static void set_keys(int mode, const char *label) {
    pthread_mutex_lock(&g_bus.mu);
    bool news = strcmp(g_bus.label, label) != 0;
    snprintf(g_bus.label, sizeof g_bus.label, "%s", label);
    pthread_mutex_unlock(&g_bus.mu);
    if (atomic_exchange(&g_bus.keys, mode) != mode || news) lede_linux_input_wake();
}

enum { M_CTRL = 1, M_ALT = 2, M_SUPER = 4, M_SHIFT = 8 };
typedef struct { uint32_t mods; char key[40]; } Accel;

/* "<Primary><Alt>space", "Ctrl+Alt+Space", "Press <Control><Alt>space" */
static bool accel_parse(const char *s, Accel *a) {
    memset(a, 0, sizeof *a);
    while (*s) {
        while (*s == '<' || *s == '>' || *s == ' ' || (*s == '+' && s[1])) s++;
        size_t n = strcspn(s, "<>+ ");
        if (!n) n = *s ? 1 : 0;
        if (!n) break;
        char w[40];
        snprintf(w, sizeof w, "%.*s", (int)n, s);
        s += n;
        if (!strcasecmp(w, "Press")) continue;
        if (!strcasecmp(w, "Primary") || !strcasecmp(w, "Control") || !strcasecmp(w, "Ctrl") || !strcasecmp(w, "Ctl")) a->mods |= M_CTRL;
        else if (!strcasecmp(w, "Alt") || !strcasecmp(w, "Mod1")) a->mods |= M_ALT;
        else if (!strcasecmp(w, "Super") || !strcasecmp(w, "Mod4") || !strcasecmp(w, "Meta") || !strcasecmp(w, "Logo")) a->mods |= M_SUPER;
        else if (!strcasecmp(w, "Shift") || !strcasecmp(w, "Shft")) a->mods |= M_SHIFT;
        else snprintf(a->key, sizeof a->key, "%s", w);
    }
    return a->key[0] != 0;
}

void lede_linux_accel_label(const char *accel, char *out, size_t size) {
    Accel a;
    *out = 0;
    if (!accel_parse(accel, &a)) return;
    a.key[0] = (char)toupper((unsigned char)a.key[0]);
    snprintf(out, size, "%s%s%s%s%s", a.mods & M_CTRL ? "Ctrl+" : "", a.mods & M_ALT ? "Alt+" : "", a.mods & M_SUPER ? "Super+" : "",
             a.mods & M_SHIFT ? "Shift+" : "", a.key);
}

static bool accel_same(const char *s, const Accel *b) {
    Accel a;
    return strchr(s, '<') && accel_parse(s, &a) && a.mods == b->mods && !strcasecmp(a.key, b->key);
}

static bool schema_exists(const char *name) {
    GSettingsSchemaSource *src = g.g_settings_schema_source_get_default();
    GSettingsSchema *s = src ? g.g_settings_schema_source_lookup(src, name, TRUE) : NULL;
    if (s) g.g_settings_schema_unref(s);
    return s != NULL;
}

static bool settings_use(GSettings *set, const char *schema, const Accel *a) {
    GSettingsSchema *s = g.g_settings_schema_source_lookup(g.g_settings_schema_source_get_default(), schema, TRUE);
    if (!s) return false;
    gchar **keys = g.g_settings_schema_list_keys(s);
    bool used = false;
    for (int i = 0; keys[i] && !used; i++) {
        GVariant *v = g.g_settings_get_value(set, keys[i]);
        if (g.g_variant_is_of_type(v, VT("s"))) used = accel_same(g.g_variant_get_string(v, NULL), a);
        else if (g.g_variant_is_of_type(v, VT("as"))) {
            for (gsize n = g.g_variant_n_children(v), k = 0; k < n && !used; k++) {
                GVariant *one = g.g_variant_get_child_value(v, k);
                used = accel_same(g.g_variant_get_string(one, NULL), a);
                g.g_variant_unref(one);
            }
        }
        g.g_variant_unref(v);
    }
    g.g_strfreev(keys);
    g.g_settings_schema_unref(s);
    return used;
}

/* Does the desktop, one of its extensions or the person already use this combination? */
static bool accel_taken(const char *accel) {
    static const char *const places[] = {"org.gnome.desktop.wm.keybindings", "org.gnome.shell", "org.gnome.mutter", MEDIA_KEYS,
                                         "org.freedesktop.ibus", NULL};
    Accel a;
    if (!accel_parse(accel, &a)) return true;
    bool taken = false;
    gchar **schemas = NULL;
    g.g_settings_schema_source_list_schemas(g.g_settings_schema_source_get_default(), TRUE, &schemas, NULL);
    for (int i = 0; schemas && schemas[i] && !taken; i++) {
        bool look = false;
        for (int p = 0; places[p]; p++) look |= !strncmp(schemas[i], places[p], strlen(places[p]));
        if (!look) continue;
        GSettings *set = g.g_settings_new(schemas[i]);
        taken = settings_use(set, schemas[i], &a);
        g.g_object_unref(set);
    }
    g.g_strfreev(schemas);
    gchar **custom = g.g_settings_get_strv(g_bus.list, "custom-keybindings");
    for (int i = 0; custom[i] && !taken; i++) {
        GSettings *set = g.g_settings_new_with_path(MEDIA_KEYS ".custom-keybinding", custom[i]);
        gchar *b = g.g_settings_get_string(set, "binding");
        taken = accel_same(b, &a);
        g.g_free(b);
        g.g_object_unref(set);
    }
    g.g_strfreev(custom);
    return taken;
}

/* What the shortcut runs: this program where it lies now. */
static bool toggle_command(char *out, size_t size) {
    char path[1024];
    const char *image = getenv("APPIMAGE");
    ssize_t n = image && *image == '/' ? snprintf(path, sizeof path, "%s", image) : readlink("/proc/self/exe", path, sizeof path - 1);
    if (n <= 0 || n >= (ssize_t)sizeof path - 1) return false;
    path[n] = 0;
    char *gone = strstr(path, " (deleted)"); /* an update replaced the file while we ran */
    if (gone && !gone[10]) *gone = 0;
    gchar *q = g.g_shell_quote(path);
    snprintf(out, size, "%s --toggle", q);
    g.g_free(q);
    return true;
}

static bool is_our_command(const char *c) {
    size_t n = strlen(c);
    if (n < 18 || strcmp(c + n - 9, " --toggle")) return false;
    const char *end = c + n - 9;
    if (end[-1] == '\'' || end[-1] == '"') end--;
    return end - c >= 9 && !strncmp(end - 9, "bloodhush", 9);
}

static void gnome_look(void);
static void on_settings(GSettings *s, const gchar *key, gpointer data) {
    (void)s, (void)key, (void)data;
    gnome_look();
}

/* Our entry in the list of GNOME, also one that the person made by hand. */
static bool gnome_find(char *path, size_t size) {
    bool found = false;
    gchar **list = g.g_settings_get_strv(g_bus.list, "custom-keybindings");
    for (int i = 0; list[i] && !found; i++) {
        if (!strcmp(list[i], OUR_PATH)) snprintf(path, size, "%s", list[i]), found = true;
    }
    for (int i = 0; list[i] && !found; i++) {
        GSettings *set = g.g_settings_new_with_path(MEDIA_KEYS ".custom-keybinding", list[i]);
        gchar *c = g.g_settings_get_string(set, "command");
        if (is_our_command(c)) snprintf(path, size, "%s", list[i]), found = true;
        g.g_free(c);
        g.g_object_unref(set);
    }
    g.g_strfreev(list);
    return found;
}

static void gnome_look(void) {
    char path[256], label[96] = "", command[1200];
    bool on = g.g_settings_get_boolean(g_bus.keyboard, "repeat");
    atomic_store(&g_bus.repeat_delay, on ? (int32_t)g.g_settings_get_uint(g_bus.keyboard, "delay") : 0);
    if (!gnome_find(path, sizeof path)) {
        g_bus.ours_path[0] = 0; /* the object stays until another entry comes: this may run inside its signal */
        set_keys(LEDE_KEYS_DESKTOP_SETUP, "");
        return;
    }
    if (strcmp(path, g_bus.ours_path)) {
        if (g_bus.ours) g.g_object_unref(g_bus.ours);
        snprintf(g_bus.ours_path, sizeof g_bus.ours_path, "%s", path);
        g_bus.ours = g.g_settings_new_with_path(MEDIA_KEYS ".custom-keybinding", path);
        g.g_signal_connect_data(g_bus.ours, "changed::binding", (GCallback)on_settings, NULL, NULL, (GConnectFlags)0);
    }
    gchar *c = g.g_settings_get_string(g_bus.ours, "command");
    if (toggle_command(command, sizeof command) && strcmp(c, command)) { /* the app was updated or moved */
        g.g_settings_set_string(g_bus.ours, "command", command);
        g.g_settings_sync();
    }
    g.g_free(c);
    gchar *b = g.g_settings_get_string(g_bus.ours, "binding");
    lede_linux_accel_label(b, label, sizeof label);
    g.g_free(b);
    /* GNOME runs the command again and again while the key is held. That tells when it is let go, see `desktop_key_pressed`. */
    set_keys(!label[0] ? LEDE_KEYS_DESKTOP_SETUP : on ? LEDE_KEYS_DESKTOP_HOLD : LEDE_KEYS_DESKTOP_TOGGLE, label);
}

static bool gnome_there(void) { return schema_exists(MEDIA_KEYS) && schema_exists(MEDIA_KEYS ".custom-keybinding"); }

static bool gnome_start(void) {
    if (!gnome_there() || !schema_exists("org.gnome.desktop.peripherals.keyboard")) return false;
    const char *desktop = getenv("XDG_CURRENT_DESKTOP"); /* the schemas are on other desktops too, and nobody reads them there */
    if (!desktop || !strstr(desktop, "GNOME")) return false;
    g_bus.list = g.g_settings_new(MEDIA_KEYS);
    g_bus.keyboard = g.g_settings_new("org.gnome.desktop.peripherals.keyboard");
    if (!g.g_settings_is_writable(g_bus.list, "custom-keybindings")) return false; /* locked by an administrator */
    g.g_signal_connect_data(g_bus.list, "changed::custom-keybindings", (GCallback)on_settings, NULL, NULL, (GConnectFlags)0);
    g.g_signal_connect_data(g_bus.keyboard, "changed", (GCallback)on_settings, NULL, NULL, (GConnectFlags)0);
    gnome_look();
    return true;
}

static void gnome_install(void) {
    static const char *const wishes[] = {"<Control><Alt>space", "<Super><Alt>space", "<Control><Super>space", "<Control><Alt>j",
                                         "<Control><Alt>b", "<Super>F9", NULL};
    char command[1200], path[256];
    const char *accel = NULL;
    for (int i = 0; wishes[i] && !accel; i++)
        if (!accel_taken(wishes[i])) accel = wishes[i];
    if (!accel || !toggle_command(command, sizeof command)) return;
    bool there = gnome_find(path, sizeof path);
    if (!there) snprintf(path, sizeof path, OUR_PATH);
    GSettings *set = g.g_settings_new_with_path(MEDIA_KEYS ".custom-keybinding", path);
    g.g_settings_set_string(set, "name", "Bloodhush: start or stop dictation");
    g.g_settings_set_string(set, "command", command);
    g.g_settings_set_string(set, "binding", accel);
    g.g_object_unref(set);
    if (!there) {
        gchar **old = g.g_settings_get_strv(g_bus.list, "custom-keybindings");
        size_t n = 0;
        while (old[n]) n++;
        const gchar **list = calloc(n + 2, sizeof *list);
        if (list) {
            for (size_t i = 0; i < n; i++) list[i] = old[i];
            list[n] = path;
            g.g_settings_set_strv(g_bus.list, "custom-keybindings", list);
            free(list);
        }
        g.g_strfreev(old);
    }
    g.g_settings_sync();
    gnome_look();
}

static void gnome_remove(const char *path) {
    gchar **list = g.g_settings_get_strv(g_bus.list, "custom-keybindings");
    size_t o = 0;
    for (size_t i = 0; list[i]; i++) {
        if (strcmp(list[i], path)) list[o++] = list[i];
        else g.g_free(list[i]);
    }
    list[o] = NULL;
    g.g_settings_set_strv(g_bus.list, "custom-keybindings", (const gchar *const *)list);
    g.g_strfreev(list);
    GSettings *set = g.g_settings_new_with_path(MEDIA_KEYS ".custom-keybinding", path);
    g.g_settings_reset(set, "name");
    g.g_settings_reset(set, "command");
    g.g_settings_reset(set, "binding");
    g.g_object_unref(set);
    g.g_settings_sync();
}

/* ---- The portal for shortcuts: GNOME 48, KDE Plasma 6, Hyprland ---- */

static void shortcut_tell(bool down) {
    g_bus.key_held = down;
    pthread_mutex_lock(&g_bus.mu); /* against the end of the app */
    void *rust = atomic_load(&g_bus.rust);
    if (rust) lede_internal_push_tray_cmd(rust, down ? LEDE_TRAY_CMD_DICTATE_DOWN : LEDE_TRAY_CMD_DICTATE_UP);
    pthread_mutex_unlock(&g_bus.mu);
    lede_linux_input_wake();
}

/* When the screen is locked while the key is held, its release is told to nobody (GNOME 50), and the microphone would stay
 * on. The repeats stop too: that is the release. */
static gboolean on_repeat_check(gpointer data) {
    (void)data;
    if (g_bus.key_held && now() - atomic_load(&g_bus.pressed_at) < 700) return TRUE;
    if (g_bus.key_held) shortcut_tell(false);
    g_bus.watched = false;
    return FALSE;
}

static void on_locked(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                      GVariant *args, gpointer data) {
    (void)c, (void)from, (void)path, (void)face, (void)signal, (void)data;
    gboolean locked = FALSE;
    if (g.g_variant_is_of_type(args, VT("(b)"))) g.g_variant_get(args, "(b)", &locked);
    if (locked) g_bus.key_held = false; /* not told: an "up" would paste into the lock screen. LEDE_TRAY_CMD_LOCKED ends it */
}

/* GNOME 50 says "Activated" again and again while the key is held: 500 ms after the press, then every 30 ms. Those belong to
 * the same press. A release that got lost does not block the key for longer than the slowest repeat. */
static void shortcut_moved(bool down) {
    uint64_t t = now(), last = atomic_exchange(&g_bus.pressed_at, t);
    if (down && g_bus.key_held && t - last < 2500) {
        if (g_bus.watched) return;
        g_bus.watched = true;
        GSource *timer = g.g_timeout_source_new(200);
        g.g_source_set_callback(timer, on_repeat_check, NULL, NULL);
        g.g_source_attach(timer, g_bus.ctx);
        g.g_source_unref(timer);
    } else if (down || g_bus.key_held) {
        shortcut_tell(down);
    }
}

static void on_shortcut(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                        GVariant *args, gpointer data) {
    (void)c, (void)from, (void)path, (void)face, (void)data;
    const char *session = NULL, *id = NULL;
    g.g_variant_get_child(args, 0, "&o", &session);
    if (strcmp(session, g_bus.key_session)) return;
    g.g_variant_get_child(args, 1, "&s", &id);
    if (strcmp(id, "dictate")) return;
    shortcut_moved(!strcmp(signal, "Activated"));
}

static void shortcuts_told(GVariant *list) {
    char label[96] = "";
    for (gsize i = 0, n = list ? g.g_variant_n_children(list) : 0; i < n; i++) {
        const char *id = NULL, *trigger = NULL;
        GVariant *about = NULL;
        g.g_variant_get_child(list, i, "(&s@a{sv})", &id, &about);
        if (!strcmp(id, "dictate") && g.g_variant_lookup(about, "trigger_description", "&s", &trigger)) lede_linux_accel_label(trigger, label, sizeof label);
        g.g_variant_unref(about);
    }
    set_keys(label[0] ? LEDE_KEYS_DESKTOP_HOLD : LEDE_KEYS_DESKTOP_SETUP, label);
}

static void on_shortcuts_changed(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                                 GVariant *args, gpointer data) {
    (void)c, (void)from, (void)path, (void)face, (void)signal, (void)data;
    const char *session = NULL;
    g.g_variant_get_child(args, 0, "&o", &session);
    if (strcmp(session, g_bus.key_session)) return;
    GVariant *list = g.g_variant_get_child_value(args, 1);
    shortcuts_told(list);
    g.g_variant_unref(list);
}

static void on_session_closed(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                              GVariant *args, gpointer data) {
    (void)c, (void)from, (void)face, (void)signal, (void)args, (void)data;
    if (!strcmp(path, g_bus.paste_session)) { /* the person ended it, or the desktop did */
        g_bus.paste_session[0] = 0;
        set_paste(LEDE_PERM_UNKNOWN);
    }
    if (strcmp(path, g_bus.key_session)) return;
    g_bus.key_session[0] = 0;
    shortcut_moved(false); /* its release will not come any more */
    set_keys(LEDE_KEYS_DESKTOP_SETUP, "");
}

static GVariant *args_bind(GVariantBuilder *o, const void *with) {
    const Opening *w = with;
    GVariantBuilder list, about;
    g.g_variant_builder_init(&list, VT("a(sa{sv})"));
    new_options(&about);
    put_option(&about, "description", g.g_variant_new_string("Dictate: hold to talk, or tap to start and stop"));
    put_option(&about, "preferred_trigger", g.g_variant_new_string("CTRL+ALT+space"));
    g.g_variant_builder_add(&list, "(sa{sv})", "dictate", &about);
    return g.g_variant_new("(oa(sa{sv})sa{sv})", w->session, &list, w->parent, o);
}

static void portal_bind(const char *parent) {
    char session[200];
    if (!portal_session(SHORTCUTS, session, sizeof session)) return;
    const Opening w = {session, parent};
    GVariantBuilder o;
    Answer a;
    new_options(&o);
    if (portal_ask(SHORTCUTS, "BindShortcuts", &o, args_bind, &w, 0, &a) && a.code == 0) {
        snprintf(g_bus.key_session, sizeof g_bus.key_session, "%s", session);
        GVariant *list = a.results ? g.g_variant_lookup_value(a.results, "shortcuts", VT("a(sa{sv})")) : NULL;
        shortcuts_told(list);
        if (list) g.g_variant_unref(list);
        note_write(KEY_NOTE, "portal\n");
    } else {
        portal_session_close(session);
    }
    answer_free(&a);
}

static bool portal_keys_start(void) {
    if (!portal_number(SHORTCUTS, "version")) return false;
    static const char *const signals[] = {"Activated", "Deactivated"};
    for (int i = 0; i < 2; i++)
        g.g_dbus_connection_signal_subscribe(g_bus.bus, PORTAL, SHORTCUTS, signals[i], PORTAL_PATH, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_shortcut, NULL, NULL);
    g.g_dbus_connection_signal_subscribe(g_bus.bus, PORTAL, SHORTCUTS, "ShortcutsChanged", PORTAL_PATH, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_shortcuts_changed, NULL, NULL);
    set_keys(LEDE_KEYS_DESKTOP_SETUP, "");
    return true;
}

/* ---- The shortcut service of KDE Plasma 5 ----
 * Its portal says yes to everything and then forgets the shortcut (seen with 5.27.11). The service behind it is the one all
 * programs of KDE use. It tells of the press, of repeats and of the release, and its settings list the key. */

#define KDE "org.kde.kglobalaccel"
#define KDE_PATH "/kglobalaccel"
#define KDE_FACE "org.kde.KGlobalAccel"
enum { KDE_PRESENT = 2, KDE_NOT_FROM_BEFORE = 4, KDE_DEFAULT = 8 };
enum { QT_SHIFT = 0x02000000, QT_CTRL = 0x04000000, QT_ALT = 0x08000000, QT_META = 0x10000000 };

static GVariant *kde_action(void) {
    return g.g_variant_new("(^as)", (const char *const[]){"bloodhush", "dictate", "Bloodhush", "Dictate", NULL});
}

/* A key as Qt counts them, for people. Empty when there is none. */
void lede_linux_qt_label(int32_t key, char *out, size_t size) {
    static const struct { int32_t key; const char *name; } names[] = {
        {0x20, "Space"}, {0x01000000, "Esc"}, {0x01000001, "Tab"}, {0x01000003, "Backspace"}, {0x01000004, "Enter"},
        {0x01000005, "Enter"}, {0x01000006, "Insert"}, {0x01000007, "Delete"}, {0x01000008, "Pause"}, {0x01000009, "Print"},
        {0x01000010, "Home"}, {0x01000011, "End"}, {0x01000012, "Left"}, {0x01000013, "Up"}, {0x01000014, "Right"},
        {0x01000015, "Down"}, {0x01000016, "PageUp"}, {0x01000017, "PageDown"}, {0x01000055, "Menu"}};
    int32_t plain = key & 0x01ffffff;
    char name[16] = "";
    *out = 0;
    if (!plain) return;
    for (size_t i = 0; i < sizeof names / sizeof *names; i++)
        if (names[i].key == plain) snprintf(name, sizeof name, "%s", names[i].name);
    if (!name[0] && plain > 0x20 && plain < 0x7f) snprintf(name, sizeof name, "%c", plain);
    if (!name[0] && plain >= 0x01000030 && plain < 0x01000030 + 35) snprintf(name, sizeof name, "F%d", plain - 0x01000030 + 1);
    snprintf(out, size, "%s%s%s%s%s", key & QT_CTRL ? "Ctrl+" : "", key & QT_ALT ? "Alt+" : "", key & QT_SHIFT ? "Shift+" : "",
             key & QT_META ? "Super+" : "", name[0] ? name : "?");
}

/* The first key of a list as KDE gives it: ai, or a(ai), where each key may be a row of up to four pressed one by one. */
static int32_t kde_key(GVariant *keys) {
    int32_t key = 0;
    if (!keys || !g.g_variant_n_children(keys)) return 0;
    if (g.g_variant_is_of_type(keys, VT("ai"))) {
        g.g_variant_get_child(keys, 0, "i", &key);
    } else if (g.g_variant_is_of_type(keys, VT("a(ai)"))) {
        GVariant *first = g.g_variant_get_child_value(keys, 0), *row = g.g_variant_get_child_value(first, 0);
        if (g.g_variant_n_children(row)) g.g_variant_get_child(row, 0, "i", &key);
        g.g_variant_unref(row);
        g.g_variant_unref(first);
    }
    return key;
}

static void kde_told(GVariant *keys) {
    int32_t key = kde_key(keys);
    char label[96];
    lede_linux_qt_label(key, label, sizeof label);
    set_keys(label[0] ? LEDE_KEYS_DESKTOP_HOLD : LEDE_KEYS_DESKTOP_SETUP, label);
}

static void on_kde_key(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                       GVariant *args, gpointer data) {
    (void)c, (void)from, (void)path, (void)face, (void)data;
    const char *id = NULL;
    g.g_variant_get_child(args, 1, "&s", &id);
    if (atomic_load(&g_bus.keys) == LEDE_KEYS_DESKTOP_HOLD && !strcmp(id, "dictate")) shortcut_moved(!strcmp(signal, "globalShortcutPressed"));
}

static void on_kde_changed(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *signal,
                           GVariant *args, gpointer data) {
    (void)c, (void)from, (void)path, (void)face, (void)signal, (void)data;
    const char *who = "";
    GVariant *action = g.g_variant_get_child_value(args, 0), *keys = g.g_variant_get_child_value(args, 1);
    if (g.g_variant_n_children(action)) g.g_variant_get_child(action, 0, "&s", &who);
    if (!strcmp(who, "bloodhush")) kde_told(keys);
    g.g_variant_unref(action);
    g.g_variant_unref(keys);
}

/* Takes the key the person has set, or Ctrl+Alt+Space when there is none yet. `again`: also when they once took it away. */
static void kde_install(bool again) {
    GVariant *r = bus_call(g_bus.bus, KDE, KDE_PATH, KDE_FACE, "doRegister", kde_action(), BUS_CALL_MS);
    if (!r) return;
    g.g_variant_unref(r);
    for (int i = 0; i < 2; i++) {
        GVariantBuilder keys;
        g.g_variant_builder_init(&keys, VT("ai"));
        g.g_variant_builder_add(&keys, "i", (int32_t)(QT_CTRL | QT_ALT | 0x20));
        uint32_t flags = !i ? KDE_PRESENT | KDE_DEFAULT : KDE_PRESENT | (again ? KDE_NOT_FROM_BEFORE : 0);
        GVariant *action = kde_action(), *names = g.g_variant_get_child_value(action, 0);
        r = bus_call(g_bus.bus, KDE, KDE_PATH, KDE_FACE, "setShortcut", g.g_variant_new("(@asaiu)", names, &keys, flags), BUS_CALL_MS);
        g.g_variant_unref(names);
        g.g_variant_unref(action);
        if (r && i) {
            GVariant *set = g.g_variant_get_child_value(r, 0);
            kde_told(set);
            g.g_variant_unref(set);
            note_write(KEY_NOTE, "kde\n");
        }
        if (r) g.g_variant_unref(r);
    }
}

/* The key goes back to the desktop while the app is not there. It keeps the setting. */
static void kde_end(void) {
    GVariant *r = atomic_load(&g_bus.keys) == LEDE_KEYS_DESKTOP_HOLD
        ? bus_call(g_bus.bus, KDE, KDE_PATH, KDE_FACE, "setInactive", kde_action(), BUS_CALL_MS) : NULL;
    if (r) g.g_variant_unref(r);
}

static bool kde_start(void) {
    const char *desktop = getenv("XDG_CURRENT_DESKTOP"), *version = getenv("KDE_SESSION_VERSION");
    if (!desktop || !strstr(desktop, "KDE") || !version || strcmp(version, "5")) return false;
    GVariant *r = bus_call(g_bus.bus, KDE, KDE_PATH, KDE_FACE, "allMainComponents", NULL, BUS_CALL_MS); /* is it there? */
    if (!r) return false;
    g.g_variant_unref(r);
    static const char *const signals[] = {"globalShortcutPressed", "globalShortcutReleased"};
    for (int i = 0; i < 2; i++)
        g.g_dbus_connection_signal_subscribe(g_bus.bus, KDE, KDE ".Component", signals[i], "/component/bloodhush", NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_kde_key, NULL, NULL);
    /* The second is what System Settings of Plasma 5.27 causes, the first what older ones did. */
    static const char *const changes[] = {"yourShortcutGotChanged", "yourShortcutsChanged"};
    for (int i = 0; i < 2; i++)
        g.g_dbus_connection_signal_subscribe(g_bus.bus, KDE, KDE_FACE, changes[i], KDE_PATH, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_kde_changed, NULL, NULL);
    set_keys(LEDE_KEYS_DESKTOP_SETUP, "");
    return g_bus.kde = true;
}

static void open_keyboard_settings(void) {
    const char *desktop = getenv("XDG_CURRENT_DESKTOP");
    bool kde = desktop && strstr(desktop, "KDE");
    gchar *argv[] = {kde ? "systemsettings" : "gnome-control-center", kde ? "kcm_keys" : "keyboard", NULL};
    g.g_spawn_async(NULL, argv, NULL, G_SPAWN_SEARCH_PATH | G_SPAWN_STDOUT_TO_DEV_NULL | G_SPAWN_STDERR_TO_DEV_NULL, NULL, NULL, NULL, NULL);
}

static void key_setup_job(BusJob *j) {
    AskJob *ask = (AskJob *)j;
    bool set_up = atomic_load(&g_bus.keys) != LEDE_KEYS_DESKTOP_SETUP;
    if (set_up) {
        GVariant *r = NULL;
        if (g_bus.key_session[0] && portal_number(SHORTCUTS, "version") >= 2) {
            GVariantBuilder o;
            new_options(&o);
            r = bus_call(g_bus.bus, PORTAL, PORTAL_PATH, SHORTCUTS, "ConfigureShortcuts",
                         g.g_variant_new("(osa{sv})", g_bus.key_session, ask->parent, &o), BUS_CALL_MS);
            if (r) g.g_variant_unref(r);
        }
        if (!r) open_keyboard_settings();
    } else if (g_bus.list) {
        gnome_install();
    } else if (g_bus.kde) {
        kde_install(true);
        if (atomic_load(&g_bus.keys) == LEDE_KEYS_DESKTOP_SETUP) open_keyboard_settings(); /* another program has this key */
    } else if (!g_bus.asking_key) {
        g_bus.asking_key = true;
        portal_bind(ask->parent);
        g_bus.asking_key = false;
    }
    free(ask);
}

/* ------------------------------------------------------------------------------------------------ bus: the app in front */

#define A11Y "org.a11y.atspi.Accessible"
#define A11Y_TEXT "org.a11y.atspi.Text"

typedef struct {
    BusJob job;
    bool found;
    char name[256], title[256];
    uint32_t pid;
    bool want_before;
    uint32_t before;  /* the character left of the cursor, 0 when the app does not tell */
} FrontJob;

typedef struct { int nodes; uint64_t until; uint32_t found; } Search;

static bool a11y_ready(void) {
    if (g_bus.a11y && !g.g_dbus_connection_is_closed(g_bus.a11y)) return true;
    if (g_bus.a11y) g.g_object_unref(g_bus.a11y);
    g_bus.a11y = NULL;
    GVariant *r = bus_call(g_bus.bus, "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress", NULL, 500);
    if (!r) return false;
    const char *address = NULL;
    g.g_variant_get(r, "(&s)", &address);
    g_bus.a11y = g.g_dbus_connection_new_for_address_sync(
        address, G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION, NULL, NULL, NULL);
    g.g_variant_unref(r);
    return g_bus.a11y != NULL;
}

static uint32_t a11y_state(const char *app, const char *path) {
    GVariant *r = bus_call(g_bus.a11y, app, path, A11Y, "GetState", NULL, 40);
    if (!r) return 0;
    GVariant *bits = g.g_variant_get_child_value(r, 0);
    uint32_t low = 0;
    if (g.g_variant_n_children(bits)) g.g_variant_get_child(bits, 0, "u", &low);
    g.g_variant_unref(bits);
    g.g_variant_unref(r);
    return low;
}

/* One character, never more: 0 at the start of a text, -1 when this is no text. What is selected will be replaced. */
static int64_t a11y_before(const char *app, const char *path) {
    GVariant *v = bus_property(g_bus.a11y, app, path, A11Y_TEXT, "CaretOffset", 40);
    if (!v) return -1;
    int32_t at = -1;
    if (g.g_variant_is_of_type(v, VT("i"))) g.g_variant_get(v, "i", &at);
    g.g_variant_unref(v);
    if (at < 0) return -1;
    GVariant *r = bus_call(g_bus.a11y, app, path, A11Y_TEXT, "GetSelection", g.g_variant_new("(i)", 0), 40);
    if (r) {
        int32_t from = 0, to = 0;
        g.g_variant_get(r, "(ii)", &from, &to);
        if (from != to && from >= 0 && to >= 0) at = from < to ? from : to;
        g.g_variant_unref(r);
    }
    if (!at) return 0;
    uint32_t c = 0;
    r = bus_call(g_bus.a11y, app, path, A11Y_TEXT, "GetText", g.g_variant_new("(ii)", at - 1, at), 40);
    if (r) {
        const char *one = "";
        g.g_variant_get(r, "(&s)", &one);
        c = first_char(one);
        g.g_variant_unref(r);
    }
    return c;
}

static bool a11y_look(Search *s, const char *app, const char *path, int depth) {
    if (++s->nodes > 400 || depth > 40 || now() >= s->until) return false;
    uint32_t state = a11y_state(app, path);
    if (state & (1u << 12)) { /* ATSPI_STATE_FOCUSED */
        int64_t c = a11y_before(app, path);
        if (c >= 0) {
            s->found = (uint32_t)c;
            snprintf(g_bus.a11y_focus[0], sizeof g_bus.a11y_focus[0], "%s", app);
            snprintf(g_bus.a11y_focus[1], sizeof g_bus.a11y_focus[1], "%s", path);
            return true;
        }
    }
    if (depth && !(state & (1u << 25))) return false; /* ATSPI_STATE_SHOWING */
    GVariant *r = bus_call(g_bus.a11y, app, path, A11Y, "GetChildren", NULL, 40);
    GVariant *list = r ? g.g_variant_get_child_value(r, 0) : NULL;
    bool found = false;
    gsize n = list ? g.g_variant_n_children(list) : 0;
    if (n > 8) {
        uint32_t role = 0;
        GVariant *what = bus_call(g_bus.a11y, app, path, A11Y, "GetRole", NULL, 40);
        if (what) {
            g.g_variant_get(what, "(u)", &role);
            g.g_variant_unref(what);
        }
        if (role == 34 || role == 54 || role == 63) n = 0; /* menu bar, status bar, tool bar: hundreds of parts, no text */
    }
    for (gsize i = 0; i < n && !found && now() < s->until; i++) {
        const char *owner, *child;
        g.g_variant_get_child(list, i, "(&s&o)", &owner, &child);
        found = owner[0] && a11y_look(s, owner, child, depth + 1);
    }
    if (list) g.g_variant_unref(list);
    if (r) g.g_variant_unref(r);
    return found;
}

/* A second dictation right behind the first must not stick to it. Where the cursor was last time comes first. */
static uint32_t a11y_before_cursor(void) {
    if (g_bus.a11y_focus[0][0] && !strcmp(g_bus.a11y_focus[0], g_bus.a11y_front[0])
        && (a11y_state(g_bus.a11y_focus[0], g_bus.a11y_focus[1]) & (1u << 12))) {
        int64_t c = a11y_before(g_bus.a11y_focus[0], g_bus.a11y_focus[1]);
        if (c >= 0) return (uint32_t)c;
    }
    g_bus.a11y_focus[0][0] = 0;
    Search s = {.until = now() + 80};
    a11y_look(&s, g_bus.a11y_front[0], g_bus.a11y_front[1], 0);
    TALK("looked at %d parts of the window for the cursor", s.nodes);
    return s.found;
}

static bool a11y_active(const char *app, const char *window) {
    return a11y_state(app, window) & (1u << 1); /* ATSPI_STATE_ACTIVE */
}

static void a11y_text(const char *app, const char *path, char *out, size_t size) {
    GVariant *v = bus_property(g_bus.a11y, app, path, A11Y, "Name", 40);
    if (v && g.g_variant_is_of_type(v, VT("s"))) snprintf(out, size, "%s", g.g_variant_get_string(v, NULL));
    if (v) g.g_variant_unref(v);
}

static bool a11y_window(FrontJob *f, const char *app, const char *window) {
    if (!a11y_active(app, window)) return false;
    a11y_text(app, window, f->title, sizeof f->title);
    GVariant *r = bus_call(g_bus.a11y, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                           "GetConnectionUnixProcessID", g.g_variant_new("(s)", app), 40);
    if (r) {
        g.g_variant_get(r, "(u)", &f->pid);
        g.g_variant_unref(r);
    }
    if (app != g_bus.a11y_front[0]) { /* it was the one in front last time */
        snprintf(g_bus.a11y_front[0], sizeof g_bus.a11y_front[0], "%s", app);
        snprintf(g_bus.a11y_front[1], sizeof g_bus.a11y_front[1], "%s", window);
    }
    return f->found = true;
}

/* ---- KWin says it itself, to a script of a few lines that it runs for us. Only the class and the process, no titles ---- */

#define KWIN "org.kde.KWin"
#define KWIN_SCRIPTS "org.kde.kwin.Scripting"
#define FRONT_FACE "app.bloodhush.Front"

static void on_kwin_front(GDBusConnection *c, const gchar *from, const gchar *path, const gchar *face, const gchar *method,
                          GVariant *args, GDBusMethodInvocation *call, gpointer data) {
    (void)c, (void)from, (void)path, (void)face, (void)method, (void)data;
    const char *class = "", *pid = "";
    g.g_variant_get(args, "(&s&s)", &class, &pid);
    snprintf(g_bus.kwin_front, sizeof g_bus.kwin_front, "%s", class);
    g_bus.kwin_pid = (uint32_t)strtoul(pid, NULL, 10);
    g_bus.kwin_tells = true;
    lede_internal_bump_active_app_gen();
    g.g_dbus_method_invocation_return_value(call, NULL);
}

static void kwin_forget(void) {
    GVariant *r = bus_call(g_bus.bus, KWIN, "/Scripting", KWIN_SCRIPTS, "unloadScript", g.g_variant_new("(s)", "bloodhush-front"), BUS_CALL_MS);
    if (r) g.g_variant_unref(r);
}

static void kwin_start(void) {
    const char *desktop = getenv("XDG_CURRENT_DESKTOP"), *run = getenv("XDG_RUNTIME_DIR");
    if (!desktop || !strstr(desktop, "KDE") || !run || *run != '/') return;
    static const GDBusInterfaceVTable table = {.method_call = on_kwin_front};
    GDBusNodeInfo *node = g.g_dbus_node_info_new_for_xml(
        "<node><interface name='" FRONT_FACE "'><method name='Front'><arg type='s' direction='in'/><arg type='s' direction='in'/>"
        "</method></interface></node>", NULL);
    if (!node || !g.g_dbus_connection_register_object(g_bus.bus, "/front", node->interfaces[0], &table, NULL, NULL, NULL)) return;
    char path[512], script[1024];
    snprintf(path, sizeof path, "%s/bloodhush-front.js", run);
    int n = snprintf(script, sizeof script, /* Plasma 6 calls windows what Plasma 5 calls clients */
        "const tell = (w) => callDBus('%s', '/front', '" FRONT_FACE "', 'Front', w ? String(w.resourceClass) : '', w ? String(w.pid) : '');\n"
        "(workspace.windowActivated || workspace.clientActivated).connect(tell);\n"
        "tell(workspace.activeWindow || workspace.activeClient);\n", g.g_dbus_connection_get_unique_name(g_bus.bus));
    (void)unlink(path);
    int fd = open(path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    bool ok = fd >= 0 && write(fd, script, (size_t)n) == n;
    if (fd >= 0) close(fd);
    if (!ok) return;
    kwin_forget(); /* of an app that was killed */
    GVariant *r = bus_call(g_bus.bus, KWIN, "/Scripting", KWIN_SCRIPTS, "loadScript", g.g_variant_new("(ss)", path, "bloodhush-front"), BUS_CALL_MS);
    if (!r) return;
    g.g_variant_unref(r);
    r = bus_call(g_bus.bus, KWIN, "/Scripting", KWIN_SCRIPTS, "start", NULL, BUS_CALL_MS);
    if (r) g.g_variant_unref(r);
}

/* Wayland tells nobody which window is in front. The bus for screen readers does, for apps made with GTK or Qt: the
 * terminals of the desktops among them, and for those it matters, because they paste with another key. */
static void front_job(BusJob *j) {
    FrontJob *f = (FrontJob *)j;
    if (g_bus.kwin_tells) {
        f->found = g_bus.kwin_front[0];
        f->pid = g_bus.kwin_pid;
        snprintf(f->name, sizeof f->name, "%s", g_bus.kwin_front);
        return;
    }
    uint64_t until = now() + 120;
    if (!a11y_ready()) return;
    if (!(g_bus.a11y_front[0][0] && a11y_window(f, g_bus.a11y_front[0], g_bus.a11y_front[1]))) {
        GVariant *apps = bus_call(g_bus.a11y, "org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root", A11Y, "GetChildren", NULL, 100);
        GVariant *list = apps ? g.g_variant_get_child_value(apps, 0) : NULL;
        for (gsize n = list ? g.g_variant_n_children(list) : 0; n-- > 0 && !f->found && now() < until;) {
            const char *app, *root;
            g.g_variant_get_child(list, n, "(&s&o)", &app, &root);
            GVariant *r = bus_call(g_bus.a11y, app, root, A11Y, "GetChildren", NULL, 40);
            GVariant *windows = r ? g.g_variant_get_child_value(r, 0) : NULL;
            for (gsize w = 0, m = windows ? g.g_variant_n_children(windows) : 0; w < m && w < 24 && !f->found; w++) {
                const char *owner, *window;
                g.g_variant_get_child(windows, w, "(&s&o)", &owner, &window);
                char name[64] = "";
                if (a11y_active(owner, window)) a11y_text(app, root, name, sizeof name);
                if (name[0] && strcmp(name, "gnome-shell")) a11y_window(f, owner, window);
            }
            if (windows) g.g_variant_unref(windows);
            if (r) g.g_variant_unref(r);
        }
        if (list) g.g_variant_unref(list);
        if (apps) g.g_variant_unref(apps);
    }
    if (!f->found || !f->pid) return;
    char path[64];
    snprintf(path, sizeof path, "/proc/%u/exe", f->pid);
    char exe[256];
    ssize_t n = readlink(path, exe, sizeof exe - 1);
    exe[n > 0 ? n : 0] = 0;
    char *base = strrchr(exe, '/');
    snprintf(f->name, sizeof f->name, "%s", base ? base + 1 : exe);
    if (f->want_before && lede_linux_how_to_paste(f->name) == CTRL_V) f->before = a11y_before_cursor();
}

/* ------------------------------------------------------------------------------------------------ bus: jobs */

static gboolean bus_job_step(gpointer data) {
    BusJob *j = data;
    void (*run)(BusJob *) = j->run;
    bool waits = !(run == paste_ask_job || run == key_setup_job); /* those belong to nobody and free themselves */
    if (g_bus.bus) run(j);
    else if (!waits) free(j);
    if (waits) {
        pthread_mutex_lock(&g_bus.mu);
        atomic_store(&j->done, true); /* from here on it is the other thread's again */
        pthread_cond_broadcast(&g_bus.finished);
        pthread_mutex_unlock(&g_bus.mu);
        wake_fd(g_clip.fd);
    }
    return FALSE;
}

static void bus_post(BusJob *j) {
    g.g_main_context_invoke_full(g_bus.ctx, G_PRIORITY_DEFAULT, bus_job_step, j, NULL);
}

/* Waits for the job. Not for the clip thread, which has apps to serve meanwhile. */
static void bus_do(BusJob *j) {
    bus_post(j);
    pthread_mutex_lock(&g_bus.mu);
    while (!atomic_load(&j->done)) pthread_cond_wait(&g_bus.finished, &g_bus.mu);
    pthread_mutex_unlock(&g_bus.mu);
}

static void *bus_main(void *arg) {
    (void)arg;
    pthread_setname_np(pthread_self(), "bloodhush-bus");
    g.g_main_context_acquire(g_bus.ctx); /* for good: a job of another thread must never run over there */
    g.g_main_context_push_thread_default(g_bus.ctx);
    g_bus.bus = bus_open();
    if (g_bus.bus) {
        learn_app_id();
        g.g_dbus_connection_signal_subscribe(g_bus.bus, PORTAL, "org.freedesktop.portal.Session", "Closed", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_session_closed, NULL, NULL);
        static const char *const savers[] = {"org.freedesktop.ScreenSaver", "org.gnome.ScreenSaver"};
        for (int i = 0; i < 2; i++)
            g.g_dbus_connection_signal_subscribe(g_bus.bus, NULL, savers[i], "ActiveChanged", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_locked, NULL, NULL);
        kwin_start();
        bool portal = kde_start() || portal_keys_start();
        if (!portal && !gnome_start()) set_keys(LEDE_KEYS_NONE, "");
        look_at_paste();
        atomic_store(&g_bus.looked, true);
        lede_linux_input_wake();
        char *note = portal ? note_read(KEY_NOTE) : NULL;
        if (note && g_bus.kde) kde_install(false);
        else if (note) portal_bind(""); /* said yes before: the desktop knows, and does not ask again */
        free(note);
        char word[8], token[256];
        if (atomic_load(&g_bus.paste) == LEDE_PERM_UNKNOWN && paste_note(word, sizeof word, token, sizeof token) && !strcmp(word, "ask"))
            paste_ask_job(calloc(1, sizeof(AskJob)));
    }
    atomic_store(&g_bus.looked, true);
    /* Also without a bus (Sway without dbus-run-session): somebody has to send back the jobs, or the app waits for ever */
    while (!atomic_load(&g_bus.stop)) g.g_main_context_iteration(g_bus.ctx, TRUE);
    if (g_bus.kde) kde_end();
    if (g_bus.kwin_tells) kwin_forget();
    if (g_bus.bus) g.g_dbus_connection_close_sync(g_bus.bus, NULL, NULL);
    return NULL;
}

static bool bus_start(void) {
    pthread_mutex_lock(&g_bus.mu);
    if (!g_bus.running && gio_ready() && !atomic_load(&g_bus.stop)) {
        g_bus.ctx = g.g_main_context_new();
        g_bus.running = pthread_create(&g_bus.thread, NULL, bus_main, NULL) == 0;
    }
    bool ok = g_bus.running;
    pthread_mutex_unlock(&g_bus.mu);
    return ok && !atomic_load(&g_bus.stop);
}

/* Where the two notes about the desktop's answers are kept. */
void lede_linux_input_data_dir(const char *path) {
    pthread_mutex_lock(&g_bus.mu);
    if (!g_bus.running) snprintf(g_bus.data_dir, sizeof g_bus.data_dir, "%s", path);
    pthread_mutex_unlock(&g_bus.mu);
}

/* Wayland: finds out who can tell about the key, and listens if the person said yes before. Does not wait. */
int32_t lede_linux_desktop_keys_start(void *rust_ctx) {
    /* All of WebKitGTK first, while there is no second thread. Inside the loader, libsoup waits for the lock of GModule; GIO, which
       takes its modules in on the thread of the bus, has that lock and waits for the loader. The app then stood still for ever,
       without a window: in 2 of 350 cold starts, and in 5 of 5 with one library of libsoup made to load 1 s longer. */
    lede_linux_symbol("gtk_init_check");
    atomic_store(&g_bus.rust, rust_ctx);
    return bus_start() ? LEDE_OK : LEDE_ERR_UNSUPPORTED;
}

void lede_linux_desktop_keys_mute(void) {
    pthread_mutex_lock(&g_bus.mu);
    atomic_store(&g_bus.rust, NULL);
    pthread_mutex_unlock(&g_bus.mu);
}

int32_t lede_linux_desktop_key_mode(void) { return atomic_load(&g_bus.keys); }

int32_t lede_linux_desktop_key_label(char *out, size_t size) {
    pthread_mutex_lock(&g_bus.mu);
    int n = snprintf(out, size, "%s", g_bus.label);
    pthread_mutex_unlock(&g_bus.mu);
    return n;
}

/* After how many ms a held key repeats, 0 when it does not, -1 when nobody tells. GNOME says it, and every X server does;
 * it is asked each time, because desktops set it a while after the login. */
int32_t lede_linux_key_repeat(void) {
    if (on_wayland()) return atomic_load(&g_bus.repeat_delay);
    XConn k;
    if (!x_open(&k)) return -1;
    uint8_t req[8] = {0, 6}; /* XkbGetControls */
    uint16_t core = 0x100, delay = 0;
    uint32_t on = 0;
    memcpy(req + 4, &core, 2);
    uint8_t *r = k.xkb ? x_reply(&k, x_request(&k, k.xkb, req, sizeof req, true)) : NULL;
    if (r) memcpy(&delay, r + 20, 2), memcpy(&on, r + 56, 4);
    free(r);
    x_close(&k);
    return !r ? -1 : on & 1 ? delay : 0;
}

void lede_linux_desktop_key_seen(void) { atomic_store(&g_bus.pressed_at, now()); }

static int32_t ask_job(void (*run)(BusJob *), unsigned long parent) {
    if (!bus_start()) return LEDE_ERR_UNSUPPORTED;
    AskJob *a = calloc(1, sizeof *a);
    if (!a) return LEDE_ERR_INTERNAL;
    a->job.run = run;
    if (parent) snprintf(a->parent, sizeof a->parent, "x11:%lx", parent);
    bus_post(&a->job);
    return LEDE_OK;
}

int32_t lede_linux_desktop_key_setup(unsigned long parent) {
    return atomic_load(&g_bus.keys) == LEDE_KEYS_NONE ? LEDE_ERR_UNSUPPORTED : ask_job(key_setup_job, parent);
}

/* LEDE_PERM_*: may this app press Ctrl+V in others? Asks nobody. */
int32_t lede_linux_paste_permission(void) { return atomic_load(&g_bus.paste); }

int32_t lede_linux_paste_ask(unsigned long parent) { return ask_job(paste_ask_job, parent); }

/* Takes back what the setup did in GNOME and Plasma 5, for a process of its own. Looks there itself: the start of the bus thread would
 * take KWin's news of the app in front away from the running app. Also from ssh, where nothing names the desktop.
 * LEDE_ERR_DEVICE_UNAVAIL: there is no key of ours. LEDE_ERR_UNSUPPORTED: could not look. LEDE_ERR_IO: it is still there. */
int32_t lede_linux_desktop_key_remove(void) {
    GDBusConnection *bus = gio_ready() ? bus_open() : NULL;
    if (!bus) return LEDE_ERR_UNSUPPORTED;
    const char *desktop = getenv("XDG_CURRENT_DESKTOP");
    bool looked = false, gone = false, stays = false;
    if (gnome_there()) {
        char path[256];
        g_bus.list = g.g_settings_new(MEDIA_KEYS);
        looked = desktop && strstr(desktop, "GNOME");
        for (int i = 0; i < 9 && (stays = gnome_find(path, sizeof path)); i++) gnome_remove(path), gone = true; /* one made by hand too */
    }
    /* Only when it runs: a call would start it in GNOME */
    GVariant *r = bus_call(bus, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "NameHasOwner", g.g_variant_new("(s)", KDE), BUS_CALL_MS);
    gboolean runs = FALSE, had = FALSE;
    if (r) g.g_variant_get(r, "(b)", &runs), g.g_variant_unref(r);
    r = runs ? bus_call(bus, KDE, KDE_PATH, KDE_FACE, "unregister", g.g_variant_new("(ss)", "bloodhush", "dictate"), BUS_CALL_MS) : NULL;
    if (r && g.g_variant_is_of_type(r, VT("(b)"))) g.g_variant_get(r, "(b)", &had), looked = true;
    if (r) g.g_variant_unref(r);
    g.g_dbus_connection_close_sync(bus, NULL, NULL);
    return stays ? LEDE_ERR_IO : gone || had ? LEDE_OK : looked ? LEDE_ERR_DEVICE_UNAVAIL : LEDE_ERR_UNSUPPORTED;
}

/* ------------------------------------------------------------------------------------------------ paste */

typedef struct {
    Job job;
    char app[256], name[256], title[256];
    uint32_t pid;
    bool any; /* an X11 window is in front */
} ActiveJob;

static void window_text(xcb_window_t w, xcb_atom_t prop, char *out, size_t size) {
    char *t = property(w, prop, false, NULL, NULL, NULL);
    if (t) snprintf(out, size, "%s", t);
    free(t);
}

static void active_job(Job *j) {
    ActiveJob *a = (ActiveJob *)j;
    xcb_window_t w = g_clip.active = read_active();
    if (!w) return;
    size_t len = 0;
    char *class = property(w, XCB_ATOM_WM_CLASS, false, NULL, NULL, &len);
    if (!class) return;
    a->any = true;
    snprintf(a->name, sizeof a->name, "%s", class); /* instance, class */
    size_t first = strlen(class) + 1;
    snprintf(a->app, sizeof a->app, "%s", first < len ? class + first : class);
    free(class);
    window_text(w, AT(NAME), a->title, sizeof a->title);
    if (!a->title[0]) window_text(w, XCB_ATOM_WM_NAME, a->title, sizeof a->title);
    uint32_t *pid = property(w, AT(PID), false, NULL, NULL, &len);
    if (pid && len >= 4) a->pid = *pid;
    free(pid);
}

/* How a program wants a paste. Most take Ctrl+V; terminals give that to the shell. */

static void fake_key(uint8_t key, bool down) {
    uint8_t req[36] = {0};
    req[1] = 2; /* XTestFakeInput */
    req[4] = down ? XCB_KEY_PRESS : XCB_KEY_RELEASE;
    req[5] = key;
    uint64_t t = now();
    if (t - atomic_load(&g_mine_at[down][key]) >= MINE_FOR_MS) atomic_store(&g_mine[down][key], 0); /* never told of them */
    atomic_store(&g_mine_at[down][key], t);
    atomic_fetch_add(&g_mine[down][key], 1);
    x_request(&g_clip.x, g_clip.x.xtest, req, sizeof req, false);
}

/* While the key of a chord of ours is down, all keys go to us, and a Ctrl+V of ours too. */
static bool held_chord_key(void) {
    uint32_t keys[8], any = 0;
    for (int i = 0; i < 8; i++) any |= keys[i] = atomic_load(&g_keep.keys[i]) | atomic_load(&g_keep.spoken_keys[i]);
    xcb_query_keymap_reply_t *r = any ? x.query_keymap_reply(g_clip.x.c, x.query_keymap(g_clip.x.c), NULL) : NULL;
    if (!r) return false;
    uint32_t down[8], both = 0;
    memcpy(down, r->keys, sizeof down);
    for (int i = 0; i < 8; i++) both |= down[i] & keys[i];
    free(r);
    return both != 0;
}

/* Shift, Ctrl, Alt, Super and AltGr as held right now, and the layout in use */
static bool held_modifiers(int *group) {
    uint8_t req[8] = {0, 4}; /* XkbGetState */
    uint16_t core = 0x100;
    memcpy(req + 4, &core, 2);
    uint8_t *r = g_clip.x.xkb ? x_reply(&g_clip.x, x_request(&g_clip.x, g_clip.x.xkb, req, sizeof req, true)) : NULL;
    if (!r) return false;
    uint8_t held = r[9] & (1 | 4 | 8 | 64 | 128);
    *group = r[12];
    free(r);
    return held != 0;
}

static const Keymap *keymap(void) {
    if (!g_clip.map_known) g_clip.map_known = x_keymap(&g_clip.x, &g_clip.map);
    return &g_clip.map;
}

static bool press_x11(int how) {
    int group = 0;
    uint64_t until = now() + MODIFIER_MS;
    while (held_modifiers(&group) || held_chord_key()) { /* the person still holds the key of the dictation */
        if (now() >= until || lede_internal_press_waits()) return false;
        clip_sleep(5);
    }
    const Keymap *m = keymap();
    uint8_t ctrl = key_for(m, SYM_CTRL_L, KEY_CTRL), shift = key_for(m, SYM_SHIFT_L, KEY_SHIFT);
    uint8_t v = how == SHIFT_INSERT ? key_for(m, SYM_INSERT, KEY_INSERT) : v_key(m, group);
    if (!v) v = KEY_V; /* no Latin layout at all: apps then go by the place of the key */
    if (how != SHIFT_INSERT) fake_key(ctrl, true);
    if (how != CTRL_V) fake_key(shift, true);
    fake_key(v, true);
    fake_key(v, false);
    if (how != CTRL_V) fake_key(shift, false);
    if (how != SHIFT_INSERT) fake_key(ctrl, false);
    x.flush(g_clip.x.c);
    return true;
}

/* With `by_sym` the desktop may be asked for "the key that types v", and tells whether it was. */
static bool press_wayland(const RemoteJob *remote, int how, bool *by_sym) {
    if (!remote->ok) return false;
    const Keymap *m = keymap();
    uint8_t v = v_key(m, 0);
    PressJob p = {.job.run = remote_press_job, .session = remote->session, .shift = how != CTRL_V, .key = (v ? v : KEY_V) - 8};
    /* XWayland knows the person's layouts, but not which one is in use. It matters only for a Dvorak beside a Qwerty. */
    for (int i = 1; by_sym && i < m->groups; i++) p.by_sym |= v_key(m, i) != v;
    if (by_sym) *by_sym = p.by_sym;
    bus_post(&p.job);
    CLIP_WAIT(atomic_load(&p.job.done), 0);
    return p.ok;
}

/* After the app in front has fetched the text. Not when the person holds a key again: then it is the next text that counts,
 * and a Return with Ctrl would be another shortcut. */
static void press_return(bool wayland) {
    xcb_window_t front = g_clip.active;
    int group = 0;
    clip_sleep(RETURN_MS);
    if (lede_internal_press_waits()) return;
    if (wayland) {
        RemoteJob remote = {.job.run = remote_open_job};
        bus_post(&remote.job);
        CLIP_WAIT(atomic_load(&remote.job.done), 0);
        if (!remote.ok) return;
        PressJob p = {.job.run = remote_press_job, .session = remote.session, .plain = true, .key = KEY_RETURN - 8};
        bus_post(&p.job);
        CLIP_WAIT(atomic_load(&p.job.done), 0);
        return;
    }
    if (g_clip.active != front || held_modifiers(&group)) return;
    uint8_t key = key_for(keymap(), SYM_RETURN, KEY_RETURN);
    fake_key(key, true);
    fake_key(key, false);
    x.flush(g_clip.x.c);
}

typedef struct {
    Job job;
    const char *text;
    uint32_t delay, flags;
    int32_t rc;
} PasteJob;

static void leave_on_clipboard(const char *text) {
    forget_before();
    clip_own(text_content(text, false));
}

static void paste_job(Job *job) {
    PasteJob *p = (PasteJob *)job;
    const bool wayland = on_wayland(), keep = p->flags & LEDE_INJECT_FLAG_KEEP_CLIPBOARD;
    const uint64_t began = now();
    ActiveJob front = {0};
    active_job(&front.job);
    const bool ours = front.any && front.pid == (uint32_t)getpid();
    const bool may = wayland ? atomic_load(&g_bus.paste) == LEDE_PERM_GRANTED : g_clip.x.xtest != 0;
    if (!may) {
        leave_on_clipboard(p->text);
        p->rc = !g_clip.ours ? LEDE_ERR_IO : ours ? LEDE_INJECT_OWN_WINDOW : wayland ? LEDE_INJECT_COPIED_WAYLAND : LEDE_INJECT_CLIPBOARD_ONLY;
        return;
    }
    RemoteJob remote = {.job.run = remote_open_job};
    FrontJob other = {.job.run = front_job, .want_before = !(p->flags & LEDE_INJECT_FLAG_TERMINAL_SHIFT)};
    uint32_t before = 0;
    if (wayland) {
        if (!front.any) bus_post(&other.job);
        bus_post(&remote.job);
        if (!front.any) CLIP_WAIT(atomic_load(&other.job.done), 0);
        before = other.before;
    } else if (other.want_before && g_clip.behind && g_clip.behind_window == g_clip.active && atomic_load(&g_keys.moved_at) <= g_clip.behind_at) {
        before = g_clip.behind; /* nobody wrote, clicked or went elsewhere since our last text */
    }
    const char *text = p->text;
    char *spaced = NULL;
    if (!ours && lede_internal_needs_space(before, first_char(text)) && asprintf(&spaced, " %s", text) > 0) text = spaced;
    g_clip.behind = 0;

    if (ours || keep) {
        leave_on_clipboard(text);
    } else {
        if (!(g_clip.restore_at && g_clip.before && g_clip.ours)) { /* otherwise the last paste is not over: keep what was there before it */
            forget_before();
            g_clip.before = g_clip.ours ? g_clip.ours : clip_snapshot(g_clip.wl);
            if (g_clip.ours) g_clip.ours->refs++;
        }
        g_clip.restore_at = 0;
        Content *old = g_clip.before;
        g_clip.before = NULL; /* SelectionClear must not take it */
        clip_own(text_content(text, old != NULL));
        g_clip.before = old;
    }
    free(spaced);
    if (!g_clip.ours) {
        if (wayland) CLIP_WAIT(atomic_load(&remote.job.done), 0);
        if (remote.ok) {
            PressJob only_close = {.job.run = remote_press_job, .session = remote.session};
            bus_post(&only_close.job);
            CLIP_WAIT(atomic_load(&only_close.job.done), 0);
        }
        p->rc = LEDE_ERR_IO;
        return;
    }
    TALK("text on the clipboard after %llu ms", (unsigned long long)(now() - began));

    int how = front.any ? lede_linux_how_to_paste(front.app) : CTRL_V;
    bool pressed;
    if (wayland) {
        /* The desktop learns of the new text on its own way. Once it has fetched it, the next paste gets it. */
        uint64_t soon = now() + (g_clip.wl && g_clip.ours->temporary ? 20 : 120); /* no desktop reads a secret: no use to wait */
        CLIP_WAIT(g_clip.taken, soon);
        CLIP_WAIT(atomic_load(&remote.job.done), 0);
        if (other.found) how = lede_linux_how_to_paste(other.name);
        /* Nobody tells a Wayland app which keys are held. The shortcut of the desktop was pressed a moment ago: give the
         * fingers time to leave it. */
        uint64_t last = atomic_load(&g_bus.pressed_at);
        while (last && now() < last + 250 && !lede_internal_press_waits()) clip_sleep(10);
    } else {
        pressed = false;
    }
    const bool unsure = how == CTRL_V_UNSURE; /* fetches the clipboard to look for files: that proves nothing */
    if (unsure) how = CTRL_V;
    if (how == CTRL_V && (p->flags & LEDE_INJECT_FLAG_TERMINAL_SHIFT)) how = CTRL_SHIFT_V;
    if (how == SHIFT_INSERT && g_clip.ours) { /* pastes the other selection */
        content_drop(g_clip.ours_primary);
        g_clip.ours_primary = g_clip.ours;
        g_clip.ours->refs++;
        x.set_selection_owner(g_clip.x.c, g_clip.win, XCB_ATOM_PRIMARY, g_clip.since);
    }
    g_clip.taken = g_clip.taken_front = 0;
    bool by_sym = false;
    bool later = lede_internal_press_waits();
    if (!later) {
        if (wayland) pressed = press_wayland(&remote, how, &by_sym);
        else pressed = press_x11(how);
        /* Who rests a finger on Enter still wants the text: it goes in when the key is let go. Not so for a modifier, which
         * can be locked for good. */
        later = !pressed && (lede_internal_press_waits() || (!wayland && held_chord_key()));
    }
    if (later) { /* the person already speaks the next text, with the key held: Ctrl+V would not arrive, and end that recording */
        if (remote.ok) {
            PressJob only_close = {.job.run = remote_press_job, .session = remote.session};
            bus_post(&only_close.job);
            CLIP_WAIT(atomic_load(&only_close.job.done), 0);
        }
        if (g_clip.before) clip_restore();
        p->rc = LEDE_INJECT_LATER;
        return;
    }
    TALK("pressed: %d way %d after %llu ms", pressed, how, (unsigned long long)(now() - began));
    if (ours) { /* a field of our own window takes the text too, but where it went only the person can see */
        p->rc = LEDE_INJECT_OWN_WINDOW;
        return;
    }
    uint64_t patience = now() + TAKEN_MS;
    if (pressed) CLIP_WAIT(wayland ? g_clip.taken : g_clip.taken_front, patience);
    if (pressed && by_sym && !g_clip.taken) {
        /* The layout in use has no v, so the desktop pressed nothing at all. Then the place of the key counts. */
        RemoteJob again = {.job.run = remote_open_job};
        bus_post(&again.job);
        CLIP_WAIT(atomic_load(&again.job.done), 0);
        pressed = press_wayland(&again, how, NULL);
        patience = now() + TAKEN_MS;
        if (pressed) CLIP_WAIT(g_clip.taken, patience);
    }
    bool landed = wayland ? g_clip.taken : g_clip.taken_front;
    TALK("taken: %d after %llu ms", landed, (unsigned long long)(now() - began));
    if (!landed || unsure) {
        /* Nothing came for it: no text field, or a busy app. Then it must not go away again. */
        leave_on_clipboard(p->text);
        p->rc = pressed ? LEDE_INJECT_TRIED : wayland ? LEDE_INJECT_COPIED_WAYLAND : LEDE_INJECT_CLIPBOARD_ONLY;
        return;
    }
    if (g_clip.before) {
        uint32_t d = p->delay < 50 ? 50 : p->delay > 5000 ? 5000 : p->delay;
        g_clip.restore_at = now() + d;
    }
    if (!wayland && atomic_load(&g_keys.rust)) { /* only while the keys are heard is it known what happens after this */
        g_clip.behind = last_char(p->text);
        g_clip.behind_window = g_clip.active;
        g_clip.behind_at = now();
    }
    if (p->flags & LEDE_INJECT_FLAG_RETURN) {
        press_return(wayland);
        g_clip.behind = 0;
    }
    p->rc = LEDE_OK;
}

/* LEDE_INJECT_*, or LEDE_ERR_UNSUPPORTED without an X server */
int32_t lede_linux_paste(const char *text, uint32_t restore_delay_ms, uint32_t flags) {
    PasteJob p = {.job.run = paste_job, .text = text, .delay = restore_delay_ms, .flags = flags, .rc = LEDE_ERR_UNSUPPORTED};
    return clip_do(&p.job) ? p.rc : LEDE_ERR_UNSUPPORTED;
}

static void copy_job(Job *job) {
    PasteJob *p = (PasteJob *)job;
    leave_on_clipboard(p->text);
    p->rc = g_clip.ours ? LEDE_OK : LEDE_ERR_IO;
}

int32_t lede_linux_copy(const char *text) {
    PasteJob p = {.job.run = copy_job, .text = text, .rc = LEDE_ERR_UNSUPPORTED};
    return clip_do(&p.job) ? p.rc : LEDE_ERR_UNSUPPORTED;
}

static xcb_window_t clip_owner(void) {
    xcb_get_selection_owner_reply_t *r =
        x.get_selection_owner_reply(g_clip.x.c, x.get_selection_owner(g_clip.x.c, AT(CLIPBOARD)), NULL);
    xcb_window_t owner = r ? r->owner : 0;
    free(r);
    return owner;
}

static void adopt_job(Job *job) {
    (void)job;
    xcb_window_t owner = clip_owner();
    if (!owner || owner == g_clip.win) return;
    Content *c = clip_snapshot(false);
    if (c && clip_owner() == owner) clip_own(c);
    else content_drop(c);
}

/* Something was copied in our own window. This thread takes it over: GTK serves it on the main thread, and that one waits
 * during a paste, so the paste would ask a clipboard that cannot answer. Does not wait. */
void lede_linux_clip_adopt(void) {
    Job *j = calloc(1, sizeof *j);
    if (!j) return;
    *j = (Job){.run = adopt_job, .alone = true};
    pthread_mutex_lock(&g_clip.mu);
    if (clip_start_locked()) {
        Job **p = &g_clip.first;
        while (*p) p = &(*p)->next;
        *p = j;
        j = NULL;
        wake_fd(g_clip.fd);
    }
    pthread_mutex_unlock(&g_clip.mu);
    free(j);
}

/* The app in front: 1 when somebody told. */
int32_t lede_linux_front_app(char *app, char *name, char *title, size_t each, uint32_t *pid) {
    ActiveJob a = {.job.run = active_job};
    *app = *name = *title = 0;
    *pid = 0;
    bool told = clip_do(&a.job);
    if (told && a.any) {
        snprintf(app, each, "%s", a.app);
        snprintf(name, each, "%s", a.name);
        snprintf(title, each, "%s", a.title);
        *pid = a.pid;
        return 1;
    }
    if (!on_wayland() || !atomic_load(&g_bus.looked) || atomic_load(&g_bus.stop)) return 0;
    FrontJob f = {.job.run = front_job};
    bus_do(&f.job);
    if (!f.found) return 0;
    snprintf(app, each, "%s", f.name);
    snprintf(name, each, "%s", f.name);
    snprintf(title, each, "%s", f.title);
    *pid = f.pid;
    return 1;
}

/* The end of the app: the text goes to the clipboard manager of the desktop, if there is one. */
static void hand_over_job(Job *job) {
    (void)job;
    if (g_clip.restore_at) clip_restore();
    if (!g_clip.ours || g_clip.ours->temporary) return;
    xcb_get_selection_owner_reply_t *r =
        x.get_selection_owner_reply(g_clip.x.c, x.get_selection_owner(g_clip.x.c, AT(MANAGER)), NULL);
    bool manager = r && r->owner;
    free(r);
    if (!manager) { /* GNOME reads every new text by itself, and keeps it: a moment for that */
        uint64_t soon = now() + 300;
        CLIP_WAIT(g_clip.fetched && !g_clip.transfers, soon);
        clip_sleep(50); /* and for putting it away */
        return;
    }
    g_clip.answered = false;
    x.delete_property(g_clip.x.c, g_clip.win, AT(MINE));
    x.convert_selection(g_clip.x.c, g_clip.win, AT(MANAGER), AT(SAVE_TARGETS), AT(MINE), g_clip.since);
    uint64_t until = now() + 1000;
    CLIP_WAIT(g_clip.answered, until);
}

/* Ends every thread. Nothing of this file may be called afterwards, except this. */
void lede_linux_input_shutdown(void) {
    lede_linux_keys_stop();
    pthread_mutex_lock(&g_clip.mu);
    bool clip = g_clip.alive;
    pthread_mutex_unlock(&g_clip.mu);
    if (clip) {
        Job j = {.run = hand_over_job};
        clip_do(&j);
    }
    lede_linux_desktop_keys_mute();
    pthread_mutex_lock(&g_bus.mu);
    bool bus = g_bus.running;
    g_bus.running = false;
    pthread_mutex_unlock(&g_bus.mu);
    atomic_store(&g_bus.stop, true);
    if (bus) {
        g.g_main_context_wakeup(g_bus.ctx);
        pthread_join(g_bus.thread, NULL);
    }
}
