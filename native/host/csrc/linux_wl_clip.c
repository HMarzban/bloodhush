/* The clipboard of Wayland itself, by the protocol "data control": KDE Plasma, Sway, Hyprland, labwc, COSMIC and others have
 * it, GNOME has not. It is needed because KWin passes on what an X11 program copies only while a window of X11 is in front,
 * and the app that waits for the text of a dictation mostly is none.
 *
 * Everything here belongs to the clip thread of linux_input.c. libwayland is there wherever GTK is; it is looked up at run
 * time like the rest. There are two protocols of the same shape: the one of wlroots, and the newer one of freedesktop. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <wayland-client-core.h>

#include "linux_internal.h"

#define WL_FUNCTIONS(F) \
    F(display_connect) F(display_disconnect) F(display_get_fd) F(display_roundtrip) F(display_flush) F(display_prepare_read) \
    F(display_cancel_read) F(display_read_events) F(display_dispatch_pending) F(proxy_marshal_flags) F(proxy_add_listener) \
    F(proxy_get_version) F(proxy_destroy)
#define FIELD(name) __typeof__(&wl_##name) name;
static struct { WL_FUNCTIONS(FIELD) } w;
#undef FIELD

/* ---- The protocol ---- */
enum { DISPLAY_GET_REGISTRY = 1, REGISTRY_BIND = 0 };
enum { MANAGER_CREATE_SOURCE = 0, MANAGER_GET_DEVICE = 1 };
enum { DEVICE_SET_SELECTION = 0 };
enum { SOURCE_OFFER = 0, SOURCE_DESTROY = 1 };
enum { OFFER_RECEIVE = 0, OFFER_DESTROY = 1 };

static const struct wl_interface *t_source[1], *t_device[2], *t_offer[1], *t_none[2];

/* `since` is "2" where the primary selection came with version 2: then sizeof since is 2 as well, and otherwise 1 */
#define PROTOCOL(p, name, since) \
    static const struct wl_message p##_offer_ask[] = {{"receive", "sh", t_none}, {"destroy", "", t_none}}; \
    static const struct wl_message p##_offer_say[] = {{"offer", "s", t_none}}; \
    static const struct wl_interface p##_offer = {name "_offer_v1", 1, 2, p##_offer_ask, 1, p##_offer_say}; \
    static const struct wl_message p##_source_ask[] = {{"offer", "s", t_none}, {"destroy", "", t_none}}; \
    static const struct wl_message p##_source_say[] = {{"send", "sh", t_none}, {"cancelled", "", t_none}}; \
    static const struct wl_interface p##_source = {name "_source_v1", 1, 2, p##_source_ask, 2, p##_source_say}; \
    static const struct wl_message p##_device_ask[] = { \
        {"set_selection", "?o", t_source}, {"destroy", "", t_none}, {"set_primary_selection", since "?o", t_source}}; \
    static const struct wl_message p##_device_say[] = {{"data_offer", "n", t_offer}, {"selection", "?o", t_offer}, \
        {"finished", "", t_none}, {"primary_selection", since "?o", t_offer}}; \
    static const struct wl_interface p##_device = {name "_device_v1", sizeof since, 3, p##_device_ask, 4, p##_device_say}; \
    static const struct wl_message p##_manager_ask[] = { \
        {"create_data_source", "n", t_source}, {"get_data_device", "no", t_device}, {"destroy", "", t_none}}; \
    static const struct wl_interface p##_manager = {name "_manager_v1", sizeof since, 3, p##_manager_ask, 0, NULL};
PROTOCOL(ext, "ext_data_control", "")
PROTOCOL(wlr, "zwlr_data_control", "2")

/* ---- State ---- */
enum { MAX_TYPES = 64 };
typedef struct {
    struct wl_proxy *proxy;
    char *type[MAX_TYPES];
    int count;
} Offer;

static struct {
    struct wl_display *display;
    struct wl_proxy *registry, *seat, *manager, *device, *source;
    const struct wl_interface *i_manager, *i_device, *i_source, *i_seat, *i_registry;
    uint32_t ext, wlr, wlr_version, seat_name; /* the names of what the desktop has; 0: it has not */
    Offer *fresh, *there; /* being told, and what is on the clipboard */
    bool told;
} g_wl;

static void offer_free(Offer *o) {
    if (!o) return;
    w.proxy_marshal_flags(o->proxy, OFFER_DESTROY, NULL, 1, WL_MARSHAL_FLAG_DESTROY);
    for (int i = 0; i < o->count; i++) free(o->type[i]);
    free(o);
}

static void on_type(void *data, struct wl_proxy *p, const char *type) {
    (void)p;
    Offer *o = data;
    if (o->count < MAX_TYPES && (o->type[o->count] = strdup(type))) o->count++;
}

static void on_offer(void *data, struct wl_proxy *device, struct wl_proxy *proxy) {
    (void)data, (void)device;
    static void (*const says[])(void) = {(void (*)(void))on_type};
    offer_free(g_wl.fresh);
    g_wl.fresh = calloc(1, sizeof *g_wl.fresh);
    if (!g_wl.fresh) abort();
    g_wl.fresh->proxy = proxy;
    w.proxy_add_listener(proxy, (void (**)(void))(uintptr_t)says, g_wl.fresh);
}

static void on_selection(void *data, struct wl_proxy *device, struct wl_proxy *proxy) {
    (void)data, (void)device;
    offer_free(g_wl.there);
    g_wl.there = NULL;
    if (proxy && g_wl.fresh && g_wl.fresh->proxy == proxy) g_wl.there = g_wl.fresh, g_wl.fresh = NULL;
    g_wl.told = true;
}

static void on_primary(void *data, struct wl_proxy *device, struct wl_proxy *proxy) {
    (void)data, (void)device;
    if (!proxy || !g_wl.fresh || g_wl.fresh->proxy != proxy) return;
    offer_free(g_wl.fresh);
    g_wl.fresh = NULL;
}

static void on_finished(void *data, struct wl_proxy *device) { (void)data, (void)device; }

/* ---- What we offer ---- */
typedef struct {
    int fd;
    size_t len;
    uint8_t bytes[];
} Rest;

static bool write_all(int fd, const uint8_t **bytes, size_t *len) {
    while (*len) {
        ssize_t n = write(fd, *bytes, *len);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return errno != EAGAIN; /* true also for a reader that went away: nothing is left to do */
        *bytes += n;
        *len -= (size_t)n;
    }
    return true;
}

static void *write_rest(void *arg) {
    Rest *r = arg;
    const uint8_t *bytes = r->bytes;
    struct pollfd p = {r->fd, POLLOUT, 0};
    while (!write_all(r->fd, &bytes, &r->len) && poll(&p, 1, 5000) > 0) {}
    close(r->fd);
    free(r);
    return NULL;
}

/* A pipe takes 64 KB at once. For more, a slow reader must not hold up the clipboard. */
static void on_send(void *data, struct wl_proxy *source, const char *type, int32_t fd) {
    (void)data;
    size_t len = 0;
    const uint8_t *bytes = source == g_wl.source ? lede_clip_give(type, &len) : NULL;
    fcntl(fd, F_SETFL, O_NONBLOCK);
    if (bytes && !write_all(fd, &bytes, &len)) {
        Rest *r = malloc(sizeof *r + len);
        pthread_t t;
        if (r) {
            r->fd = fd;
            r->len = len;
            memcpy(r->bytes, bytes, len);
            if (pthread_create(&t, NULL, write_rest, r) == 0) {
                pthread_detach(t);
                return;
            }
            free(r);
        }
    }
    close(fd);
}

static void source_free(struct wl_proxy *source) {
    if (source) w.proxy_marshal_flags(source, SOURCE_DESTROY, NULL, 1, WL_MARSHAL_FLAG_DESTROY);
}

static void on_cancelled(void *data, struct wl_proxy *source) {
    (void)data;
    if (source == g_wl.source) {
        g_wl.source = NULL;
        lede_clip_lost();
    }
    source_free(source);
}

bool lede_wl_clip_own(const char *const *types, int count) {
    if (!g_wl.device) return false;
    static void (*const says[])(void) = {(void (*)(void))on_send, (void (*)(void))on_cancelled};
    struct wl_proxy *old = g_wl.source, *s = w.proxy_marshal_flags(g_wl.manager, MANAGER_CREATE_SOURCE, g_wl.i_source, 1, 0, NULL);
    if (!s) return false;
    w.proxy_add_listener(s, (void (**)(void))(uintptr_t)says, NULL);
    for (int i = 0; i < count; i++) w.proxy_marshal_flags(s, SOURCE_OFFER, NULL, 1, 0, types[i]);
    g_wl.source = s;
    g_wl.told = false;
    w.proxy_marshal_flags(g_wl.device, DEVICE_SET_SELECTION, NULL, 1, 0, s);
    source_free(old); /* not earlier: for a moment there would be nothing on the clipboard */
    w.display_flush(g_wl.display);
    return true;
}

/* The desktop has answered: it knows our text. */
bool lede_wl_clip_told(void) { return g_wl.told || !g_wl.device; }

/* ---- What others offer ---- */
int lede_wl_clip_types(char *const **types) {
    *types = g_wl.there ? g_wl.there->type : NULL;
    return g_wl.there ? g_wl.there->count : 0;
}

uint8_t *lede_wl_clip_read(const char *type, uint64_t until, size_t limit, size_t *len) {
    int fd[2];
    if (!g_wl.there || pipe2(fd, O_CLOEXEC | O_NONBLOCK) != 0) return NULL;
    w.proxy_marshal_flags(g_wl.there->proxy, OFFER_RECEIVE, NULL, 1, 0, type, fd[1]);
    w.display_flush(g_wl.display);
    close(fd[1]);
    uint8_t *data = NULL;
    size_t have = 0, room = 0;
    bool whole = false;
    for (;;) {
        if (have == room) {
            uint8_t *more = room > limit ? NULL : realloc(data, (room = room ? room * 2 : 4096) + 1);
            if (!more) break;
            data = more;
        }
        ssize_t n = read(fd[0], data + have, room - have);
        if (n > 0) have += (size_t)n;
        if ((whole = n == 0) || (n < 0 && errno != EAGAIN && errno != EINTR)) break;
        uint64_t t = lede_internal_now_ms();
        struct pollfd p = {fd[0], POLLIN, 0};
        if (n < 0 && (t >= until || poll(&p, 1, (int)(until - t)) == 0)) break;
    }
    close(fd[0]);
    if (!whole) {
        free(data);
        return NULL;
    }
    data[have] = 0;
    *len = have;
    return data;
}

/* ---- The connection ---- */
static void on_global(void *data, struct wl_proxy *registry, uint32_t name, const char *interface, uint32_t version) {
    (void)data, (void)registry;
    if (!strcmp(interface, ext_manager.name)) g_wl.ext = name;
    else if (!strcmp(interface, wlr_manager.name)) g_wl.wlr = name, g_wl.wlr_version = version < 2 ? version : 2;
    else if (!strcmp(interface, "wl_seat") && !g_wl.seat_name) g_wl.seat_name = name;
}

static void on_global_gone(void *data, struct wl_proxy *registry, uint32_t name) { (void)data, (void)registry, (void)name; }

static struct wl_proxy *bind_to(uint32_t name, const struct wl_interface *i, uint32_t version) {
    return w.proxy_marshal_flags(g_wl.registry, REGISTRY_BIND, i, version, 0, name, i->name, version, NULL);
}

static void wl_end(void) {
    if (g_wl.display) w.display_disconnect(g_wl.display);
    memset(&g_wl, 0, sizeof g_wl);
}

/* True when this desktop has data control. */
bool lede_wl_clip_open(void) {
    void *lib = dlopen("libwayland-client.so.0", RTLD_NOW | RTLD_LOCAL);
    if (!lib) return false;
    bool ok = true;
#define LOOK(name) ok &= (w.name = (__typeof__(w.name))dlsym(lib, "wl_" #name)) != NULL;
    WL_FUNCTIONS(LOOK)
#undef LOOK
    g_wl.i_registry = dlsym(lib, "wl_registry_interface");
    g_wl.i_seat = dlsym(lib, "wl_seat_interface");
    if (!ok || !g_wl.i_registry || !g_wl.i_seat || !(g_wl.display = w.display_connect(NULL))) return false;
    static void (*const registry_says[])(void) = {(void (*)(void))on_global, (void (*)(void))on_global_gone};
    static void (*const device_says[])(void) = {(void (*)(void))on_offer, (void (*)(void))on_selection,
                                                (void (*)(void))on_finished, (void (*)(void))on_primary};
    g_wl.registry = w.proxy_marshal_flags((struct wl_proxy *)g_wl.display, DISPLAY_GET_REGISTRY, g_wl.i_registry, 1, 0, NULL);
    if (g_wl.registry) w.proxy_add_listener(g_wl.registry, (void (**)(void))(uintptr_t)registry_says, NULL);
    if (!g_wl.registry || w.display_roundtrip(g_wl.display) < 0 || !(g_wl.ext || g_wl.wlr) || !g_wl.seat_name) {
        wl_end();
        return false;
    }
    bool ext = g_wl.ext;
    uint32_t version = ext ? 1 : g_wl.wlr_version;
    g_wl.i_source = t_source[0] = ext ? &ext_source : &wlr_source;
    g_wl.i_device = t_device[0] = ext ? &ext_device : &wlr_device;
    t_device[1] = g_wl.i_seat;
    t_offer[0] = ext ? &ext_offer : &wlr_offer;
    g_wl.seat = bind_to(g_wl.seat_name, g_wl.i_seat, 1);
    g_wl.manager = bind_to(ext ? g_wl.ext : g_wl.wlr, ext ? &ext_manager : &wlr_manager, version);
    if (g_wl.seat && g_wl.manager)
        g_wl.device = w.proxy_marshal_flags(g_wl.manager, MANAGER_GET_DEVICE, g_wl.i_device, version, 0, NULL, g_wl.seat);
    if (g_wl.device) w.proxy_add_listener(g_wl.device, (void (**)(void))(uintptr_t)device_says, NULL);
    if (!g_wl.device || w.display_roundtrip(g_wl.display) < 0) {
        wl_end();
        return false;
    }
    return true;
}

/* Around every poll(): begin gives the descriptor to wait for (-1: none), or says with `news` that something came already. */
int lede_wl_clip_begin(bool *news) {
    if (!g_wl.display) return -1;
    while (w.display_prepare_read(g_wl.display) != 0) {
        if (w.display_dispatch_pending(g_wl.display) < 0) {
            wl_end();
            return -1;
        }
        *news = true;
    }
    w.display_flush(g_wl.display);
    if (*news) w.display_cancel_read(g_wl.display);
    return w.display_get_fd(g_wl.display);
}

void lede_wl_clip_end(bool readable) {
    if (!g_wl.display) return;
    if (!readable) w.display_cancel_read(g_wl.display);
    else if (w.display_read_events(g_wl.display) < 0 || w.display_dispatch_pending(g_wl.display) < 0) wl_end();
}
