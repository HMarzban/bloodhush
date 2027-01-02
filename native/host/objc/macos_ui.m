#import <Cocoa/Cocoa.h>
#import <Carbon/Carbon.h>
#import <WebKit/WebKit.h>
#import <QuartzCore/QuartzCore.h>
#import <AVFoundation/AVFoundation.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#import <dispatch/dispatch.h>
#import <stdatomic.h>
#import <sys/sysctl.h>
#import <sys/stat.h>
#import <limits.h>
#import <math.h>
#import <stddef.h>
#import <stdlib.h>
#import <pthread.h>
#import <stdint.h>
#import <string.h>

#include "macos_internal.h"

/* Internal Rust hooks (push into thread-safe Rust queues ONLY; NEVER call into Blood) */
extern void lede_internal_push_ipc(void *ctx, const char *utf8, size_t len);
extern void lede_internal_push_tray_cmd(void *ctx, uint32_t cmd_id);
extern void lede_internal_push_key_event(void *ctx, uint8_t kind, uint8_t is_repeat,
                                         uint16_t raw_keycode, uint32_t modifiers,
                                         uint64_t timestamp_ms);
extern uint64_t lede_internal_now_ms(void);

static NSString *lede_mime_for_ext(NSString *ext) {
    NSString *e = [ext lowercaseString];
    if ([e isEqualToString:@"html"] || [e isEqualToString:@"htm"]) return @"text/html; charset=utf-8";
    if ([e isEqualToString:@"css"]) return @"text/css; charset=utf-8";
    if ([e isEqualToString:@"js"] || [e isEqualToString:@"mjs"]) return @"application/javascript; charset=utf-8";
    if ([e isEqualToString:@"json"]) return @"application/json; charset=utf-8";
    if ([e isEqualToString:@"svg"]) return @"image/svg+xml";
    if ([e isEqualToString:@"png"]) return @"image/png";
    if ([e isEqualToString:@"woff2"]) return @"font/woff2";
    if ([e isEqualToString:@"ico"]) return @"image/x-icon";
    return @"application/octet-stream";
}

/* ---- CSP & security headers shared across LedeSchemeHandler responses ---- */
static NSString *const kLedeCspHeader =
    @"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    @"img-src 'self' data:; connect-src 'self'; object-src 'none'; "
    @"base-uri 'none'; frame-ancestors 'none'";

/* ---- Coalesced main-loop wakeup & dynamic App Nap state ---- */
#define LEDE_WAKE_EVENT_SUBTYPE ((short)0x4C44)
static _Atomic int g_wake_queued = 0;
static _Atomic int g_nsapp_ready = 0;
static _Atomic int g_workspace_observer_active = 0;
static NSEvent *g_wake_event = nil;

/* Headless (--ui-server / CLI) CoreFoundation RunLoop source so NSApplication/SkyLight is never
   loaded without GUI, while still servicing CFRunLoop / dispatch_get_main_queue() timers (e.g. clipboard restore). */
static pthread_mutex_t g_headless_mu = PTHREAD_MUTEX_INITIALIZER;
static void *g_headless_owner = NULL;
static CFRunLoopRef g_headless_rl = NULL;
static CFRunLoopSourceRef g_headless_src = NULL;
static int g_headless_woke = 0;

static void lede_headless_src_perform(void *info) { (void)info; }

static _Atomic int g_app_nap_active = 0;
/* Behind the lock screen the keys still come here, and nobody sees that the microphone is on */
static _Atomic int g_screen_locked = 0;
static pthread_mutex_t g_app_nap_mu = PTHREAD_MUTEX_INITIALIZER;
static id<NSObject> g_app_nap_activity = nil;

static void lede_post_wake_event_main(void *unused) {
    (void)unused;
    if (!NSApp) {
        atomic_store_explicit(&g_wake_queued, 0, memory_order_release);
        return;
    }
    if (!g_wake_event) {
        g_wake_event = [NSEvent otherEventWithType:NSEventTypeApplicationDefined
                                          location:NSZeroPoint
                                     modifierFlags:0
                                         timestamp:0
                                      windowNumber:0
                                           context:nil
                                           subtype:LEDE_WAKE_EVENT_SUBTYPE
                                             data1:0
                                             data2:0];
    }
    atomic_store_explicit(&g_wake_queued, 0, memory_order_release);
    if (g_wake_event) {
        [NSApp postEvent:g_wake_event atStart:NO];
    }
}

/* ---- WKURLSchemeHandler serving ui/ via bloodhush://app/... ---- */
@interface LedeSchemeHandler : NSObject <WKURLSchemeHandler>
@property (nonatomic, copy) NSString *uiRoot;
@end

@implementation LedeSchemeHandler
- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)task {
    (void)webView;
    NSURL *url = task.request.URL;
    NSString *rel = url.path;
    if (!rel || rel.length == 0 || [rel isEqualToString:@"/"]) {
        rel = @"index.html";
    }
    while ([rel hasPrefix:@"/"]) {
        rel = [rel substringFromIndex:1];
    }

    NSData *data = nil;
    NSString *resolvedExt = @"";

    if (self.uiRoot && self.uiRoot.length > 0 && rel.length > 0 && ![rel hasPrefix:@"~"]) {
        const char *rootC = [self.uiRoot fileSystemRepresentation];
        char rootReal[PATH_MAX];
        if (rootC && rootC[0] != '\0' && realpath(rootC, rootReal) != NULL) {
            NSString *rootNS = [NSString stringWithUTF8String:rootReal];
            NSString *joined = [rootNS stringByAppendingPathComponent:rel];
            const char *joinedC = [joined fileSystemRepresentation];
            char fullReal[PATH_MAX];
            if (joinedC && realpath(joinedC, fullReal) != NULL) {
                size_t rootLen = strlen(rootReal);
                BOOL inside = (rootLen > 0)
                    && strncmp(fullReal, rootReal, rootLen) == 0
                    && fullReal[rootLen] == '/';
                struct stat sb;
                if (inside && stat(fullReal, &sb) == 0 && S_ISREG(sb.st_mode)) {
                    NSString *safePath = [NSString stringWithUTF8String:fullReal];
                    data = [NSData dataWithContentsOfFile:safePath];
                    resolvedExt = [safePath pathExtension];
                }
            }
        }
    }

    if (!data) {
        NSHTTPURLResponse *resp = [[NSHTTPURLResponse alloc]
            initWithURL:url statusCode:404 HTTPVersion:@"HTTP/1.1"
            headerFields:@{
                @"Content-Type": @"text/plain; charset=utf-8",
                @"Content-Security-Policy": kLedeCspHeader,
                @"X-Content-Type-Options": @"nosniff",
                @"X-Frame-Options": @"DENY"
            }];
        [task didReceiveResponse:resp];
        [task didReceiveData:[@"Not Found" dataUsingEncoding:NSUTF8StringEncoding]];
        [task didFinish];
        return;
    }

    NSString *mime = lede_mime_for_ext(resolvedExt);
    NSDictionary *headers = @{
        @"Content-Type": mime,
        @"Content-Length": [NSString stringWithFormat:@"%lu", (unsigned long)data.length],
        @"Cache-Control": @"no-cache",
        @"Content-Security-Policy": kLedeCspHeader,
        @"X-Content-Type-Options": @"nosniff",
        @"X-Frame-Options": @"DENY"
    };
    NSHTTPURLResponse *resp = [[NSHTTPURLResponse alloc]
        initWithURL:url statusCode:200 HTTPVersion:@"HTTP/1.1" headerFields:headers];
    [task didReceiveResponse:resp];
    [task didReceiveData:data];
    [task didFinish];
}

- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)task {
    (void)webView;
    (void)task;
}
@end

/* ---- WKScriptMessageHandler forwarding window.webkit.messageHandlers.bloodhush.postMessage ---- */
@interface LedeMessageHandler : NSObject <WKScriptMessageHandler>
@property (nonatomic, assign) void *rustCtx;
@end

@implementation LedeMessageHandler
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)controller;
    NSString *str = nil;
    if ([message.body isKindOfClass:[NSString class]]) {
        str = (NSString *)message.body;
    } else if ([NSJSONSerialization isValidJSONObject:message.body]) {
        NSData *d = [NSJSONSerialization dataWithJSONObject:message.body options:0 error:nil];
        if (d) {
            str = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
        }
    }
    if (str && self.rustCtx) {
        const char *utf8 = [str UTF8String];
        if (utf8) {
            lede_internal_push_ipc(self.rustCtx, utf8, strlen(utf8));
        }
    }
}
@end

/* ---- Studio WKWebView subclass forwarding real dropped file paths to JS ---- */
@interface LedeStudioWebView : WKWebView
@end

static NSArray<NSString *> *lede_dropped_paths(id<NSDraggingInfo> sender) {
    NSPasteboard *pb = [sender draggingPasteboard];
    if (!pb) return @[];
    NSDictionary *opts = @{ NSPasteboardURLReadingFileURLsOnlyKey: @YES };
    NSArray<NSURL *> *urls = [pb readObjectsForClasses:@[[NSURL class]] options:opts];
    if (!urls || urls.count == 0) return @[];
    /* The page says which of them it cannot read */
    NSMutableArray<NSString *> *paths = [NSMutableArray array];
    for (NSURL *u in urls) {
        if (u.isFileURL && u.path) [paths addObject:u.path];
    }
    return paths;
}

@implementation LedeStudioWebView
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
    NSArray<NSString *> *paths = lede_dropped_paths(sender);
    if (paths.count > 0) {
        [self evaluateJavaScript:@"document.getElementById('file-dropzone')?.classList.add('is-dragover');"
               completionHandler:nil];
        return NSDragOperationCopy;
    }
    return [super draggingEntered:sender];
}

/* WebKit answers for the page, and only the Files page takes files: on every other one macOS then drops nothing. */
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
    return lede_dropped_paths(sender).count > 0 ? NSDragOperationCopy : [super draggingUpdated:sender];
}

- (void)draggingExited:(id<NSDraggingInfo>)sender {
    [self evaluateJavaScript:@"document.getElementById('file-dropzone')?.classList.remove('is-dragover');"
           completionHandler:nil];
    [super draggingExited:sender];
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
    NSArray<NSString *> *paths = lede_dropped_paths(sender);
    if (paths.count > 0) {
        [self evaluateJavaScript:@"document.getElementById('file-dropzone')?.classList.remove('is-dragover');"
               completionHandler:nil];
        NSData *jsonData = [NSJSONSerialization dataWithJSONObject:paths options:0 error:nil];
        if (jsonData) {
            NSString *jsonStr = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
            if (jsonStr) {
                NSString *js = [NSString stringWithFormat:
                    @"window.dispatchEvent(new CustomEvent('bloodhush-native-file-drop',{detail:{paths:%@}}));",
                    jsonStr];
                [self evaluateJavaScript:js completionHandler:nil];
                return YES;
            }
        }
    }
    return [super performDragOperation:sender];
}
@end

/* ---- Non-activating HUD NSPanel & first-mouse WKWebView subclasses ----
   The keys belong to the app in front. Only while a text field of the display is typed in (the search of its language list)
   does the display take them, and it gives them back when the field closes, and before every paste. The app in front stays
   the active one all the time. */
@interface LedeHudPanel : NSPanel
@property (nonatomic, assign) BOOL typing;
- (void)setTyping:(BOOL)typing into:(NSView *)page;
@end

/* What is typed there is for the field: Escape closes the list, and must not cancel the running dictation as well. */
static _Atomic int g_hud_typing = 0;

@implementation LedeHudPanel
- (BOOL)canBecomeKeyWindow { return self.typing; }
- (BOOL)canBecomeMainWindow { return NO; }
- (void)setTyping:(BOOL)typing into:(NSView *)page {
    if (typing && self.isVisible) {
        self.typing = YES;
        [self makeFirstResponder:page];
        [self makeKeyWindow];
        return;
    }
    self.typing = NO;
    if (!self.isKeyWindow || !self.isVisible) return;
    if (NSApp.active && NSApp.mainWindow) { /* our own window is the one in front */
        [NSApp.mainWindow makeKeyWindow];
        return;
    }
    /* Only a window that leaves the screen gives the keys back to another app. Nothing is drawn in between. */
    [NSAnimationContext beginGrouping];
    [self orderOut:nil];
    [self orderFrontRegardless];
    [NSAnimationContext endGrouping];
}
- (void)becomeKeyWindow {
    [super becomeKeyWindow];
    atomic_store(&g_hud_typing, 1);
}
- (void)resignKeyWindow {
    atomic_store(&g_hud_typing, 0);
    [super resignKeyWindow];
}
@end

void lede_macos_hud_give_back_keys(void) {
    for (NSWindow *window in NSApp.windows) {
        if ([window isKindOfClass:LedeHudPanel.class]) [(LedeHudPanel *)window setTyping:NO into:nil];
    }
}

/* Hears from the page of the display, by the script below, whether a text field is typed in. */
@interface LedeHudTypingHandler : NSObject <WKScriptMessageHandler>
@end

@implementation LedeHudTypingHandler
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)controller;
    NSWindow *panel = message.webView.window;
    if ([panel isKindOfClass:LedeHudPanel.class] && [message.body isKindOfClass:NSNumber.class]) {
        [(LedeHudPanel *)panel setTyping:[message.body boolValue] into:message.webView];
    }
}
@end

/* A window without the keys gets no focus events, so the page is looked at after every click and every change of its parts. */
static NSString *const kLedeHudTypingScript =
    @"(function(){"
    @"  var typing = false;"
    @"  function look(ev) {"
    @"    var el = document.activeElement;"
    @"    var now = !!el && el.matches('input:not([type=button]):not([type=checkbox]):not([type=radio]):not([type=range]),textarea');"
    @"    if (now === typing && !(now && ev && ev.type === 'click' && !document.hasFocus())) return;"
    @"    typing = now;"
    @"    window.webkit.messageHandlers.bloodhushTyping.postMessage(now);"
    @"  }"
    @"  document.addEventListener('click', look);"
    @"  document.addEventListener('focusin', look);"
    @"  new MutationObserver(function() { look(null); }).observe(document, { childList: true, subtree: true });"
    @"})();";

/* The notch stays on the screen while it rests, and a window takes every click in its frame. So its window shrinks to the shape
   that is seen, while the page inside keeps its size and place: nothing in it moves when the window grows again. */
#define LEDE_NOTCH_PAGE_W 560.0
#define LEDE_NOTCH_PAGE_H 180.0

/* A window takes every click in its frame, also where nothing is drawn. So the page is asked what is under the pointer. Beside
   its shapes the window ignores the mouse, and the app below gets the click. Such a window hears nothing of the pointer any
   more: for as long as the pointer is there, and no longer, two monitors tell where it goes. */
@interface LedeHudContainer : NSView
@property (nonatomic, assign) BOOL notch;
@property (nonatomic, assign) BOOL clickThrough; /* the app wants no clicks at all */
@property (nonatomic, assign) BOOL beside;       /* the pointer is in the frame, where nothing is drawn */
@property (nonatomic, strong) NSArray *watchers;
- (NSPoint)pointer;
- (void)look;
@end

@implementation LedeHudContainer
- (void)resizeSubviewsWithOldSize:(NSSize)old {
    (void)old;
    NSRect frame = self.bounds;
    if (self.notch) {
        CGFloat w = fmax(LEDE_NOTCH_PAGE_W, NSWidth(self.bounds)), h = fmax(LEDE_NOTCH_PAGE_H, NSHeight(self.bounds));
        frame = NSMakeRect(floor((NSWidth(self.bounds) - w) * 0.5), NSHeight(self.bounds) - h, w, h);
    }
    for (NSView *view in self.subviews) view.frame = frame;
}
- (void)setNotch:(BOOL)notch {
    if (_notch == notch) return;
    _notch = notch;
    [self resizeSubviewsWithOldSize:self.bounds.size];
}
/* WebKit follows the pointer only in the key window, and this one never is. So the notch hears from here where the pointer is. */
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (self.trackingAreas.count) return;
    [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                       options:NSTrackingMouseEnteredAndExited | NSTrackingMouseMoved
                                                               | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                         owner:self
                                                      userInfo:nil]];
}
- (NSPoint)pointer { return NSEvent.mouseLocation; }
- (void)look {
    NSWindow *window = self.window;
    NSPoint p = self.pointer;
    /* NSMouseInRect: the topmost row of the screen belongs to the notch */
    [self tellPointer:p inside:window.isVisible && NSMouseInRect(p, window.frame, NO)];
}
- (void)tellPointer:(NSPoint)p inside:(BOOL)inside {
    WKWebView *page = self.subviews.firstObject;
    if (!inside) self.beside = NO;
    if (!page) return;
    NSRect frame = self.window.frame;
    NSPoint at = inside ? NSMakePoint(p.x - NSMinX(frame) - NSMinX(page.frame), NSMaxY(frame) - p.y) : NSMakePoint(-1.0, -1.0);
    __weak LedeHudContainer *weak = self;
    /* The answers come in the order of the questions. Without one, from a page that is not there yet, clicks stay here. */
    [page evaluateJavaScript:[NSString stringWithFormat:@"!window.__HUD_POINTER__||window.__HUD_POINTER__(%.1f,%.1f)", at.x, at.y]
           completionHandler:^(id drawn, NSError *error) {
        (void)error;
        weak.beside = inside && [drawn isKindOfClass:NSNumber.class] && ![drawn boolValue];
    }];
}
- (void)setClickThrough:(BOOL)clickThrough {
    _clickThrough = clickThrough;
    self.window.ignoresMouseEvents = _clickThrough || _beside;
}
- (void)setBeside:(BOOL)beside {
    if (_beside == beside) return;
    if (beside) {
        __weak LedeHudContainer *weak = self;
        id other = [NSEvent addGlobalMonitorForEventsMatchingMask:NSEventMaskMouseMoved handler:^(NSEvent *event) {
            (void)event;
            [weak look];
        }];
        if (!other) return; /* nobody would say when the pointer comes back */
        id own = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskMouseMoved handler:^NSEvent *(NSEvent *event) {
            [weak look];
            return event;
        }];
        self.watchers = own ? @[ other, own ] : @[ other ];
    } else {
        for (id watcher in self.watchers) [NSEvent removeMonitor:watcher];
        self.watchers = nil;
    }
    _beside = beside;
    self.window.ignoresMouseEvents = _clickThrough || _beside;
}
- (void)mouseEntered:(NSEvent *)event { (void)event; [self look]; }
- (void)mouseMoved:(NSEvent *)event { (void)event; [self look]; }
/* It also comes when the window begins to ignore the mouse; then the pointer is still there. */
- (void)mouseExited:(NSEvent *)event {
    (void)event;
    if (self.beside) [self look];
    else [self tellPointer:NSZeroPoint inside:NO];
}
@end

@interface LedeHudWebView : WKWebView
@end

@implementation LedeHudWebView
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    (void)event;
    return YES;
}
- (BOOL)shouldDelayWindowOrderingForEvent:(NSEvent *)event {
    (void)event;
    return YES;
}
@end

/* ---- Shared WKNavigationDelegate: notch sync (HUD) + rate-limited crash reload (Studio & HUD) ---- */
@interface LedeWebNavDelegate : NSObject <WKNavigationDelegate> {
    uint64_t _reloadTimestampsMs[3];
    int _reloadCount;
}
@property (nonatomic, assign) void *macState;
@property (nonatomic, assign) BOOL isHud;
@end

/* ---- Tray action target ---- */
@interface LedeTrayTarget : NSObject
@property (nonatomic, assign) void *rustCtx;
@end

@implementation LedeTrayTarget
- (void)onOpenStudio:(id)sender {
    (void)sender;
    if (self.rustCtx) lede_internal_push_tray_cmd(self.rustCtx, 1);
}
- (void)onToggleDictation:(id)sender {
    (void)sender;
    if (self.rustCtx) lede_internal_push_tray_cmd(self.rustCtx, 2);
}
- (void)onToggleHud:(id)sender {
    (void)sender;
    if (self.rustCtx) lede_internal_push_tray_cmd(self.rustCtx, 3);
}
- (void)onQuit:(id)sender {
    (void)sender;
    if (self.rustCtx) lede_internal_push_tray_cmd(self.rustCtx, 4);
}
@end

/* ---- Studio window close-to-hide delegate ---- */
@interface LedeWindowDelegate : NSObject <NSWindowDelegate>
@end

@implementation LedeWindowDelegate
- (BOOL)windowShouldClose:(NSWindow *)sender {
    [sender orderOut:nil];
    return NO;
}
@end

/* ---- NSApplicationDelegate: Dock icon reopen + Quit ----
   Quit has to save a running dictation first, and that happens in Blood's main loop, not in here. The usual
   NSTerminateLater would keep that loop waiting for ever: AppKit then runs a loop of its own inside `terminate:`. So the
   Quit request that other programs send (the Dock, logout, "Quit & Reopen" of System Settings) is put aside with
   suspendCurrentAppleEvent. Its sender waits: either the process ends, which is a yes, or it gets the no of `refuseQuit`. */
@interface LedeAppDelegate : NSObject <NSApplicationDelegate>
@property (nonatomic, weak) NSWindow *studioWindow;
@property (nonatomic, assign) void *rustCtx;
@property (nonatomic, assign) int *quitFlag;
@property (nonatomic, strong) NSMutableArray<NSValue *> *waitingQuits;
- (void)takeQuitEvents;
- (void)refuseQuit;
- (void)watchScreenLock;
- (BOOL)checkScreenLock;
@end

/* When the lock began or will begin, in seconds since 1970; 0 when the screen is not locked. A display that only sleeps is
   called locked too, with the moment from which the password is wanted: now, in 5 minutes, or 68 years ahead for "Never"
   (macOS 27.3). About 0.1 ms. */
static int64_t lede_locked_since(void) {
    NSDictionary *session = CFBridgingRelease(CGSessionCopyCurrentDictionary());
    if (![session[@"CGSSessionScreenIsLocked"] boolValue]) return 0;
    return MAX([session[@"CGSSessionScreenLockedTime"] longLongValue], 1);
}

static void lede_give_back_option_escape(void *unused);

@implementation LedeAppDelegate
/* Main thread. The key listener is told first, so that no press comes after the command. */
- (void)setScreenLocked:(BOOL)locked {
    if (atomic_exchange(&g_screen_locked, locked) == (int)locked || !locked || !self.rustCtx) return;
    /* A key that is held now is let go behind the lock, where nobody tells us */
    lede_internal_push_key_event(self.rustCtx, LEDE_KEY_FLAGS, 0, 0, 0, lede_internal_now_ms());
    lede_give_back_option_escape(NULL);
    lede_internal_push_tray_cmd(self.rustCtx, LEDE_TRAY_CMD_LOCKED);
    lede_macos_wake_main_loop();
}
- (BOOL)checkScreenLock {
    int64_t since = lede_locked_since(), now = time(NULL);
    BOOL locked = lede_internal_screen_is_locked(since, now, atomic_load(&g_screen_locked) != 0);
    [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(checkScreenLock) object:nil];
    /* No second notification comes when the password is wanted from now on */
    if (!locked && since > now && since - now < 86400) {
        [self performSelector:@selector(checkScreenLock) withObject:nil afterDelay:(NSTimeInterval)(since - now)
                      inModes:@[NSRunLoopCommonModes]];
    }
    [self setScreenLocked:locked];
    return locked;
}
- (void)onOtherUser:(NSNotification *)note {
    (void)note;
    [self setScreenLocked:YES];
}
- (void)onScreenLock:(NSNotification *)note {
    (void)note;
    [self checkScreenLock];
}
- (void)watchScreenLock {
    for (NSString *name in @[@"com.apple.screenIsLocked", @"com.apple.screenIsUnlocked"]) {
        /* At once: AppKit holds these back while another app is in front */
        [[NSDistributedNotificationCenter defaultCenter] addObserver:self selector:@selector(onScreenLock:) name:name object:nil
                                                  suspensionBehavior:NSNotificationSuspensionBehaviorDeliverImmediately];
    }
    NSNotificationCenter *workspace = [[NSWorkspace sharedWorkspace] notificationCenter];
    [workspace addObserver:self selector:@selector(onOtherUser:) name:NSWorkspaceSessionDidResignActiveNotification object:nil];
    [workspace addObserver:self selector:@selector(onScreenLock:) name:NSWorkspaceSessionDidBecomeActiveNotification object:nil];
    [self checkScreenLock];
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)flag {
    (void)sender;
    (void)flag;
    if (self.studioWindow) {
        [self.studioWindow makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
    }
    return YES;
}
- (void)askToQuit {
    if (self.rustCtx) {
        lede_internal_push_tray_cmd(self.rustCtx, 4);
    }
    if (self.quitFlag) {
        *(self.quitFlag) = 1;
    }
    lede_macos_wake_main_loop();
}
/* Only for a `terminate:` from inside the app. Nobody outside waits for this answer. */
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender {
    (void)sender;
    [self askToQuit];
    return NSTerminateCancel;
}
- (void)takeQuitEvents {
    self.waitingQuits = [NSMutableArray array];
    [[NSAppleEventManager sharedAppleEventManager] setEventHandler:self
                                                       andSelector:@selector(onQuitEvent:withReplyEvent:)
                                                     forEventClass:kCoreEventClass
                                                        andEventID:kAEQuitApplication];
}
- (void)onQuitEvent:(NSAppleEventDescriptor *)event withReplyEvent:(NSAppleEventDescriptor *)reply {
    (void)event;
    if (NSApp.modalWindow) { /* an open file dialog comes first, as in every app */
        [reply setParamDescriptor:[NSAppleEventDescriptor descriptorWithInt32:userCanceledErr] forKeyword:keyErrorNumber];
        [NSApp activateIgnoringOtherApps:YES];
        return;
    }
    NSAppleEventManagerSuspensionID waiting = [[NSAppleEventManager sharedAppleEventManager] suspendCurrentAppleEvent];
    if (waiting) [self.waitingQuits addObject:[NSValue valueWithPointer:waiting]];
    [self askToQuit];
}
- (void)refuseQuit {
    NSAppleEventManager *events = [NSAppleEventManager sharedAppleEventManager];
    for (NSValue *v in self.waitingQuits) {
        NSAppleEventManagerSuspensionID waiting = (NSAppleEventManagerSuspensionID)v.pointerValue;
        [[events replyAppleEventForSuspensionID:waiting]
            setParamDescriptor:[NSAppleEventDescriptor descriptorWithInt32:userCanceledErr] forKeyword:keyErrorNumber];
        [events resumeWithSuspensionID:waiting];
    }
    [self.waitingQuits removeAllObjects];
}
@end

/* ---- Option+Escape while Option is held to dictate ----
   Escape cancels the dictation, but the listener below only listens, so the app in front gets Option+Escape as well: "complete
   the word", and TextEdit writes one. A listener that may swallow keys would have every key of the Mac wait for this process.
   So macOS is asked for this one shortcut instead (our listener still hears it), from the moment the microphone goes on with
   Option down until Option is let go. All other keys, and Option+Escape at any other time, are left alone.
   Before the microphone is open, and on macOS 15.0 and 15.1, which refuse a shortcut with Option alone, the keeper below takes
   it, if it has its permission. */
#define LEDE_MODS_SHIFT ((1u << 0) | (1u << 1))
#define LEDE_MODS_OPTION ((1u << 4) | (1u << 5))
static EventHotKeyRef g_option_escape = NULL; /* main thread */
static _Atomic int g_option_escape_held = 0;

static void lede_give_back_option_escape(void *unused) {
    (void)unused;
    atomic_store(&g_option_escape_held, 0);
    if (g_option_escape) UnregisterEventHotKey(g_option_escape);
    g_option_escape = NULL;
}

static bool lede_option_is_down(void) {
    return (CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState) & kCGEventFlagMaskAlternate) != 0;
}

void lede_macos_mic_is_on(void) {
    if (!NSApp || g_option_escape || !pthread_main_np() || !lede_option_is_down()) return;
    atomic_store(&g_option_escape_held, 1);
    EventHotKeyID name = { 'LEDE', 1 };
    if (RegisterEventHotKey(kVK_Escape, optionKey, name, GetApplicationEventTarget(), 0, &g_option_escape) != noErr) {
        g_option_escape = NULL;
    }
    /* Let go in the meantime: the listener may have heard it before it knew */
    if (!lede_option_is_down()) lede_give_back_option_escape(NULL);
}

/* ---- Global CGEventTap hotkey state (mutex synchronized) ---- */
#define LEDE_MAX_CHORDS 30
typedef struct {
    pthread_mutex_t mu;
    int sync_inited;
    void *rust_ctx;
    pthread_t thread;
    int thread_alive;
    int init_done;
    int init_ok;
    int stop_requested;
    uint32_t prev_mods;
    uint64_t last_flags_ms;
    uint64_t down_keys[2]; /* 128-bit mask of forwarded non-modifier keydowns for paired keyup delivery */
    CFRunLoopRef runloop;
    CFMachPortRef tap;
    /* Keys that the app in front does not get, see "Keys that are ours alone" */
    uint32_t chords[LEDE_MAX_CHORDS];   /* under mu: the key in the low 16 bits, LEDE_MOD_* above */
    uint32_t speaking[LEDE_MAX_CHORDS]; /* under mu: only while somebody speaks */
    size_t n_chords, n_speaking;
    CFMachPortRef keeper;      /* of the thread, like the rest */
    CFRunLoopSourceRef keeper_src;
    int keeper_on;
    uint64_t kept[2]; /* keys whose press the app in front did not get */
} LedeEventTapState;

/* ---- Consolidated macOS runtime state ---- */
typedef struct {
    void *rust_ctx;
    NSString *ui_dir;
    WKWebsiteDataStore *shared_data_store;
    LedeSchemeHandler *scheme_handler;
    LedeMessageHandler *msg_handler;
    LedeWindowDelegate *win_delegate;
    LedeAppDelegate *app_delegate;
    LedeWebNavDelegate *studio_nav_delegate;
    LedeWebNavDelegate *hud_nav_delegate;
    LedeTrayTarget *tray_target;
    id<NSObject> workspace_observer;
    NSWindow *studio_window;
    WKWebView *studio_webview;
    LedeHudPanel *hud_panel;
    WKWebView *hud_webview;
    int32_t hud_anchor_mode; /* 0=bottom_center, 1=macbook_notch, 2=bottom_end, 3=side_dock */
    int32_t hud_visible;
    NSStatusItem *status_item;
    LedeEventTapState key_tap;
    int quit_requested;
    int quit_told; /* Blood heard of a Quit. When it pumps again after that, the answer was no. */
} LedeMacState;

static WKWebViewConfiguration *lede_make_webview_config(LedeMacState *st, BOOL isStudio) {
    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    if (!st->shared_data_store) {
        st->shared_data_store = [WKWebsiteDataStore nonPersistentDataStore];
    }
    cfg.websiteDataStore = st->shared_data_store;
    [cfg setURLSchemeHandler:st->scheme_handler forURLScheme:@"bloodhush"];
    WKUserContentController *ucc = [[WKUserContentController alloc] init];
    [ucc addScriptMessageHandler:st->msg_handler name:@"bloodhush"];

    NSString *bootstrap =
        @"window.__LEDE_IPC__ = function(msg) {"
        @"  var payload = (typeof msg === 'string') ? msg : JSON.stringify(msg);"
        @"  window.webkit.messageHandlers.bloodhush.postMessage(payload);"
        @"};"
        @"if (!window.__LEDE_ON_MESSAGE__) {"
        @"  window.__LEDE_ON_MESSAGE__ = function(_msg) {};"
        @"}";
    if (isStudio) {
        bootstrap = [bootstrap stringByAppendingString:
            @"(function(){"
            @"  function applyChrome(){"
            @"    if (document.documentElement) {"
            @"      document.documentElement.dataset.windowChrome = 'custom';"
            @"      document.documentElement.dataset.nativePlatform = 'macos';"
            @"    }"
            @"  }"
            @"  applyChrome();"
            @"  if (!document.documentElement) {"
            @"    document.addEventListener('DOMContentLoaded', applyChrome, { once: true });"
            @"  }"
            @"})();"];
    }
    if (!isStudio) {
        bootstrap = [bootstrap stringByAppendingString:kLedeHudTypingScript];
        [ucc addScriptMessageHandler:[[LedeHudTypingHandler alloc] init] name:@"bloodhushTyping"];
    }
    WKUserScript *script = [[WKUserScript alloc]
        initWithSource:bootstrap
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart
        forMainFrameOnly:YES];
    [ucc addUserScript:script];
    cfg.userContentController = ucc;
    return cfg;
}

static uint32_t lede_cg_flags_to_mods(CGEventFlags flags) {
    uint32_t m = 0;
    /* NX_DEVICEL* / NX_DEVICER* device-dependent bits with generic fallback */
    if (flags & kCGEventFlagMaskShift) {
        int l = (flags & 0x00000002) != 0;
        int r = (flags & 0x00000004) != 0;
        if (l) m |= (1u << 0);
        if (r) m |= (1u << 1);
        if (!l && !r) m |= (1u << 0);
    }
    if (flags & kCGEventFlagMaskControl) {
        int l = (flags & 0x00000001) != 0;
        int r = (flags & 0x00002000) != 0;
        if (l) m |= (1u << 2);
        if (r) m |= (1u << 3);
        if (!l && !r) m |= (1u << 2);
    }
    if (flags & kCGEventFlagMaskAlternate) {
        int l = (flags & 0x00000020) != 0;
        int r = (flags & 0x00000040) != 0;
        if (l) m |= (1u << 4);
        if (r) m |= (1u << 5);
        if (!l && !r) m |= (1u << 4);
    }
    if (flags & kCGEventFlagMaskCommand) {
        int l = (flags & 0x00000008) != 0;
        int r = (flags & 0x00000010) != 0;
        if (l) m |= (1u << 6);
        if (r) m |= (1u << 7);
        if (!l && !r) m |= (1u << 6);
    }
    if (flags & kCGEventFlagMaskSecondaryFn) {
        m |= (1u << 8);
    }
    return m;
}

static BOOL lede_is_special_unmodified_key(uint16_t kc) {
    /* Non-prose keys: Section (10), Return (36), Tab (48), Backquote (50), Escape (53),
       Keypad keys (65,67,69,71,75,76,78,81..89,91,92), Help/Insert (114), Home (115),
       PageUp (116), ForwardDelete (117), End (119), PageDown (121), and F1..F20 */
    switch (kc) {
        case 10: case 36: case 48: case 50: case 53:
        case 65: case 67: case 69: case 71: case 75: case 76: case 78:
        case 81: case 82: case 83: case 84: case 85: case 86: case 87: case 88: case 89:
        case 91: case 92:
        case 114: case 115: case 116: case 117: case 119: case 121:
        case 122: case 120: case 99: case 118: case 96: case 97:
        case 98: case 100: case 101: case 109: case 103: case 111:
        case 105: case 107: case 113: case 106: case 64: case 79: case 80: case 90:
            return YES;
        default:
            return NO;
    }
}

/* While CGEventTapCreate runs on one thread, CGPreflightListenEventAccess on another wrongly
   answers "not granted" (macOS 27.3, every time). Never let the two overlap. */
static pthread_mutex_t g_listen_access_mu = PTHREAD_MUTEX_INITIALIZER;

/* ---- Keys that are ours alone ----
   The listener only listens: Option+M also writes its "µ", and the Enter that ends a dictation sends the message before the
   text is there. A second listener may keep a key from the app in front, and macOS makes every key wait for it. So it is
   switched on only while somebody speaks, and while exactly the modifiers of one of our chords are held. It needs the
   permission for every app: without it nothing is kept, and nothing is asked. All of this runs on the thread of the listener. */
#define LEDE_MODS_SIDES 0xffu

static bool lede_has_key(const uint64_t set[2], uint16_t kc) { return kc < 128 && (set[kc >> 6] >> (kc & 63) & 1); }

static void lede_switch_keeper(LedeEventTapState *tap_st);

static CGEventRef lede_keeper_cb(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *refcon) {
    (void)proxy;
    LedeEventTapState *tap_st = (LedeEventTapState *)refcon;
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        if (tap_st->keeper && tap_st->keeper_on) CGEventTapEnable(tap_st->keeper, true);
        return event;
    }
    uint16_t kc = (uint16_t)CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode);
    if (kc >= 128 || (type != kCGEventKeyDown && type != kCGEventKeyUp)) return event;
    uint64_t bit = 1ULL << (kc & 63);
    if (type == kCGEventKeyUp) {
        bool ours = lede_has_key(tap_st->kept, kc);
        tap_st->kept[kc >> 6] &= ~bit;
        if (ours) lede_switch_keeper(tap_st);
        return ours ? NULL : event;
    }
    if (lede_has_key(tap_st->kept, kc)) return NULL; /* its repeats */
    if (atomic_load_explicit(&g_screen_locked, memory_order_acquire)) return event;
    uint32_t mods = lede_cg_flags_to_mods(CGEventGetFlags(event)) & LEDE_MODS_SIDES, chord = kc | mods << 16;
    bool ours = kc == kVK_Escape && mods && !(mods & ~LEDE_MODS_OPTION) && atomic_load(&g_option_escape_held);
    pthread_mutex_lock(&tap_st->mu);
    for (size_t i = 0; i < tap_st->n_chords; i++) ours |= tap_st->chords[i] == chord;
    for (size_t i = 0; i < tap_st->n_speaking; i++) ours |= tap_st->speaking[i] == chord;
    pthread_mutex_unlock(&tap_st->mu);
    if (!ours) return event;
    tap_st->kept[kc >> 6] |= bit;
    return NULL;
}

static bool lede_make_keeper(LedeEventTapState *tap_st) {
    if (lede_macos_paste_permission() != LEDE_PERM_GRANTED) return false; /* macOS would ask for it */
    /* Behind the listener, or that one would not hear what is kept here */
    pthread_mutex_lock(&g_listen_access_mu);
    tap_st->keeper = CGEventTapCreate(kCGSessionEventTap, kCGTailAppendEventTap, kCGEventTapOptionDefault,
                                      CGEventMaskBit(kCGEventKeyDown) | CGEventMaskBit(kCGEventKeyUp), lede_keeper_cb, tap_st);
    pthread_mutex_unlock(&g_listen_access_mu);
    if (!tap_st->keeper) return false;
    CGEventTapEnable(tap_st->keeper, false);
    tap_st->keeper_src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap_st->keeper, 0);
    if (tap_st->keeper_src) CFRunLoopAddSource(CFRunLoopGetCurrent(), tap_st->keeper_src, kCFRunLoopCommonModes);
    return true;
}

static void lede_drop_keeper(LedeEventTapState *tap_st) {
    if (tap_st->keeper_src) {
        CFRunLoopRemoveSource(CFRunLoopGetCurrent(), tap_st->keeper_src, kCFRunLoopCommonModes);
        CFRelease(tap_st->keeper_src);
    }
    if (tap_st->keeper) {
        CFMachPortInvalidate(tap_st->keeper);
        CFRelease(tap_st->keeper);
    }
    tap_st->keeper = NULL;
    tap_st->keeper_src = NULL;
    tap_st->keeper_on = 0;
    tap_st->kept[0] = tap_st->kept[1] = 0;
}

/* After every change of the modifiers, the chords or the recording. */
static void lede_switch_keeper(LedeEventTapState *tap_st) {
    uint32_t mods = tap_st->prev_mods & LEDE_MODS_SIDES;
    pthread_mutex_lock(&tap_st->mu);
    bool on = tap_st->n_speaking > 0 || (tap_st->kept[0] | tap_st->kept[1]) != 0;
    on |= (mods & LEDE_MODS_OPTION) && atomic_load(&g_option_escape_held);
    for (size_t i = 0; mods && i < tap_st->n_chords; i++) on |= tap_st->chords[i] >> 16 == mods;
    pthread_mutex_unlock(&tap_st->mu);
    if (on == (tap_st->keeper_on != 0)) return;
    if (on && !tap_st->keeper && !lede_make_keeper(tap_st)) return;
    tap_st->keeper_on = on;
    CGEventTapEnable(tap_st->keeper, on);
}

void lede_macos_keep_chords(void *ptr, bool speaking, const uint32_t *chords, size_t n) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return;
    LedeEventTapState *tap_st = &st->key_tap;
    if (n > LEDE_MAX_CHORDS) n = LEDE_MAX_CHORDS;
    pthread_mutex_lock(&tap_st->mu);
    /* A dictation begins. Its microphone can take half a second to open, the first time above all */
    if (speaking && n && !tap_st->n_speaking && lede_option_is_down()) {
        atomic_store(&g_option_escape_held, 1);
        if (!lede_option_is_down()) atomic_store(&g_option_escape_held, 0); /* let go in the meantime, as above */
    }
    if (n) memcpy(speaking ? tap_st->speaking : tap_st->chords, chords, n * sizeof *chords);
    *(speaking ? &tap_st->n_speaking : &tap_st->n_chords) = n;
    if (tap_st->runloop && !tap_st->stop_requested) {
        CFRunLoopPerformBlock(tap_st->runloop, kCFRunLoopDefaultMode, ^{ lede_switch_keeper(tap_st); });
        CFRunLoopWakeUp(tap_st->runloop);
    }
    pthread_mutex_unlock(&tap_st->mu);
}

/* When the key moved, not when it was heard: switching the keeper on can hold this thread up for 0.2 s on a busy Mac, and a
   tap would then count as a hold. Events carry nanoseconds of the clock that stands still while the Mac sleeps. */
static uint64_t lede_event_ms(CGEventRef event) {
    uint64_t ms = lede_internal_now_ms(), now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW), at = CGEventGetTimestamp(event);
    uint64_t late = at != 0 && at < now ? (now - at) / 1000000 : 0;
    return late < 5000 && late < ms ? ms - late : ms; /* a program may send any number */
}

static CGEventRef lede_event_tap_cb(CGEventTapProxy proxy, CGEventType type,
                                    CGEventRef event, void *refcon) {
    (void)proxy;
    LedeEventTapState *tap_st = (LedeEventTapState *)refcon;
    if (!tap_st) return event;

    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        pthread_mutex_lock(&tap_st->mu);
        CFMachPortRef tap = tap_st->tap;
        int stopping = tap_st->stop_requested;
        pthread_mutex_unlock(&tap_st->mu);
        if (tap && !stopping) {
            CGEventTapEnable(tap, true);
        }
        return event;
    }

    uint8_t kind = 0;
    if (type == kCGEventKeyDown) kind = LEDE_KEY_DOWN;
    else if (type == kCGEventKeyUp) kind = LEDE_KEY_UP;
    else if (type == kCGEventFlagsChanged) kind = LEDE_KEY_FLAGS;
    else return event;

    /* Should the word of the unlocking ever get lost, the key works again all the same */
    if (atomic_load_explicit(&g_screen_locked, memory_order_acquire)) {
        if (lede_locked_since() != 0) return event;
        atomic_store(&g_screen_locked, 0);
    }

    uint16_t kc = (uint16_t)CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode);
    uint32_t mods = lede_cg_flags_to_mods(CGEventGetFlags(event));
    if (!(mods & LEDE_MODS_OPTION) && atomic_load(&g_option_escape_held)) {
        dispatch_async_f(dispatch_get_main_queue(), NULL, lede_give_back_option_escape);
    }
    uint32_t prev_mods = tap_st->prev_mods;
    tap_st->prev_mods = mods;
    if (mods != prev_mods) lede_switch_keeper(tap_st);
    if (kind == LEDE_KEY_DOWN && atomic_load(&g_hud_typing) && !(mods & ~LEDE_MODS_SHIFT)) return event;
    uint64_t ts = lede_event_ms(event);
    if (kind == LEDE_KEY_FLAGS) {
        tap_st->last_flags_ms = ts;
    }

    /* Passive-typing filter: skip plain unmodified prose typing when idle so CPU stays <0.1 Hz,
       while passing unmodified KeyDown within 600ms of modifier activity (for DoubleTap
       intervening-key abort) and always delivering paired KeyUp for any forwarded KeyDown. */
    BOOL paired_up = (kind == LEDE_KEY_UP && kc < 128
        && ((tap_st->down_keys[kc >> 6] & (1ULL << (kc & 63))) != 0));
    BOOL in_double_tap_window = (kind == LEDE_KEY_DOWN
        && tap_st->last_flags_ms != 0
        && ts >= tap_st->last_flags_ms
        && (ts - tap_st->last_flags_ms) <= 600u);
    BOOL pass_all = (atomic_load_explicit(&g_app_nap_active, memory_order_acquire) != 0)
                 || lede_is_special_unmodified_key(kc);
    if (!(kind == LEDE_KEY_FLAGS || mods != 0 || prev_mods != 0
          || paired_up || in_double_tap_window || pass_all)) {
        return event;
    }
    if (kc < 128) {
        if (kind == LEDE_KEY_DOWN) {
            tap_st->down_keys[kc >> 6] |= (1ULL << (kc & 63));
        } else if (kind == LEDE_KEY_UP) {
            tap_st->down_keys[kc >> 6] &= ~(1ULL << (kc & 63));
        }
    }

    uint8_t is_rep = (uint8_t)(CGEventGetIntegerValueField(event, kCGKeyboardEventAutorepeat) != 0);

    pthread_mutex_lock(&tap_st->mu);
    void *qctx = tap_st->stop_requested ? NULL : tap_st->rust_ctx;
    pthread_mutex_unlock(&tap_st->mu);
    if (qctx) {
        lede_internal_push_key_event(qctx, kind, is_rep, kc, mods, ts);
        lede_macos_wake_main_loop();
    }
    return event;
}

static CGEventRef lede_ignore_event(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *refcon) {
    (void)proxy; (void)type; (void)refcon;
    return event;
}

/* CGPreflightListenEventAccess keeps its first "no" until the process ends (macOS 27.3), although a listener that is
   made after the yes works at once. So a no is checked with a listener that is thrown away: without permission macOS
   makes none for key presses. (One that also asks for modifier keys is made, and is called enabled while this app is in
   front, but hears nothing from other apps.) The caller holds g_listen_access_mu. */
static bool lede_hears_keys_locked(void) {
    if (CGPreflightListenEventAccess()) return true;
    CFMachPortRef trial = CGEventTapCreate(kCGSessionEventTap, kCGTailAppendEventTap, kCGEventTapOptionListenOnly,
                                           CGEventMaskBit(kCGEventKeyDown), lede_ignore_event, NULL);
    if (!trial) return false;
    CFMachPortInvalidate(trial);
    CFRelease(trial);
    return true;
}

/* May this process hear the keyboard? The trial is only for the running app, never for --doctor. */
static bool lede_may_listen(void) {
    pthread_mutex_lock(&g_listen_access_mu);
    bool may = atomic_load_explicit(&g_nsapp_ready, memory_order_acquire) != 0
        ? lede_hears_keys_locked()
        : CGPreflightListenEventAccess();
    pthread_mutex_unlock(&g_listen_access_mu);
    return may;
}

static void *lede_event_tap_thread(void *arg) {
    LedeEventTapState *tap_st = (LedeEventTapState *)arg;
    (void)pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0); /* keys wait for it while somebody speaks */
    CGEventMask mask = CGEventMaskBit(kCGEventKeyDown)
                     | CGEventMaskBit(kCGEventKeyUp)
                     | CGEventMaskBit(kCGEventFlagsChanged);
    pthread_mutex_lock(&g_listen_access_mu);
    CFMachPortRef tap = CGEventTapCreate(
        kCGSessionEventTap,
        kCGHeadInsertEventTap,
        kCGEventTapOptionListenOnly,
        mask,
        lede_event_tap_cb,
        tap_st
    );
    int allowed = tap && lede_hears_keys_locked();
    pthread_mutex_unlock(&g_listen_access_mu);
    if (!tap) {
        pthread_mutex_lock(&tap_st->mu);
        tap_st->init_ok = 0;
        tap_st->init_done = 1;
        pthread_mutex_unlock(&tap_st->mu);
        return NULL;
    }

    CFRunLoopRef rl = CFRunLoopGetCurrent();
    CFRunLoopSourceRef src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0);
    if (!src) {
        CFRelease(tap);
        pthread_mutex_lock(&tap_st->mu);
        tap_st->init_ok = 0;
        tap_st->init_done = 1;
        pthread_mutex_unlock(&tap_st->mu);
        return NULL;
    }
    CFRunLoopAddSource(rl, src, kCFRunLoopCommonModes);
    CGEventTapEnable(tap, true);

    pthread_mutex_lock(&tap_st->mu);
    tap_st->tap = tap;
    tap_st->runloop = rl;
    tap_st->init_ok = allowed; /* without permission this one hears only this app: the next start replaces it */
    tap_st->init_done = 1;
    pthread_mutex_unlock(&tap_st->mu);

    for (;;) {
        pthread_mutex_lock(&tap_st->mu);
        int stop_now = tap_st->stop_requested;
        pthread_mutex_unlock(&tap_st->mu);
        if (stop_now) break;
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1.0e9, false);
    }

    pthread_mutex_lock(&tap_st->mu);
    tap_st->tap = NULL;
    tap_st->runloop = NULL;
    pthread_mutex_unlock(&tap_st->mu);

    lede_drop_keeper(tap_st);
    CFRunLoopRemoveSource(rl, src, kCFRunLoopCommonModes);
    CFRelease(src);
    CFRelease(tap);
    return NULL;
}

/* ---- C entry points called by src/platform/macos.rs ---- */

void *lede_macos_init(void *rust_ctx, const char *ui_dir) {
    @autoreleasepool {
        LedeMacState *st = (LedeMacState *)calloc(1, sizeof(LedeMacState));
        if (!st) return NULL;
        pthread_mutex_init(&st->key_tap.mu, NULL);
        st->key_tap.sync_inited = 1;
        st->rust_ctx = rust_ctx;
        st->ui_dir = ui_dir ? [NSString stringWithUTF8String:ui_dir] : @"";
        st->scheme_handler = [[LedeSchemeHandler alloc] init];
        st->scheme_handler.uiRoot = st->ui_dir;
        st->msg_handler = [[LedeMessageHandler alloc] init];
        st->msg_handler.rustCtx = rust_ctx;
        st->win_delegate = [[LedeWindowDelegate alloc] init];
        st->app_delegate = [[LedeAppDelegate alloc] init];
        st->app_delegate.rustCtx = rust_ctx;
        st->app_delegate.quitFlag = &st->quit_requested;
        st->studio_nav_delegate = [[LedeWebNavDelegate alloc] init];
        st->studio_nav_delegate.macState = st;
        st->studio_nav_delegate.isHud = NO;
        st->hud_nav_delegate = [[LedeWebNavDelegate alloc] init];
        st->hud_nav_delegate.macState = st;
        st->hud_nav_delegate.isHud = YES;
        st->tray_target = [[LedeTrayTarget alloc] init];
        st->tray_target.rustCtx = rust_ctx;
        return st;
    }
}

void lede_ensure_nsapp(void) {
    if (!NSApp) {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        [NSApp finishLaunching];
    }
    atomic_store_explicit(&g_nsapp_ready, 1, memory_order_release);
}

bool lede_macos_screen_is_locked(void) {
    return [NSApp.delegate isKindOfClass:LedeAppDelegate.class] && [(LedeAppDelegate *)NSApp.delegate checkScreenLock];
}

int32_t lede_macos_has_workspace_observer(void) {
    return atomic_load_explicit(&g_workspace_observer_active, memory_order_acquire) != 0 ? 1 : 0;
}

void lede_macos_wake_main_loop(void) {
    if (atomic_load_explicit(&g_nsapp_ready, memory_order_acquire) == 0) {
        pthread_mutex_lock(&g_headless_mu);
        g_headless_woke = 1;
        CFRunLoopSourceRef src = g_headless_src;
        CFRunLoopRef rl = g_headless_rl;
        if (src && rl) {
            CFRunLoopSourceSignal(src);
            CFRunLoopWakeUp(rl);
        }
        pthread_mutex_unlock(&g_headless_mu);
        return;
    }
    if (atomic_exchange_explicit(&g_wake_queued, 1, memory_order_acq_rel) == 0) {
        dispatch_async_f(dispatch_get_main_queue(), NULL, lede_post_wake_event_main);
    }
}

void lede_macos_set_app_nap_active(int32_t active) {
    @autoreleasepool {
        pthread_mutex_lock(&g_app_nap_mu);
        if (active) {
            if (!g_app_nap_activity) {
                g_app_nap_activity = [[NSProcessInfo processInfo]
                    beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep
                                      reason:@"Bloodhush active dictation or transcription"];
            }
            atomic_store_explicit(&g_app_nap_active, 1, memory_order_release);
        } else {
            if (g_app_nap_activity) {
                [[NSProcessInfo processInfo] endActivity:g_app_nap_activity];
                g_app_nap_activity = nil;
            }
            atomic_store_explicit(&g_app_nap_active, 0, memory_order_release);
        }
        pthread_mutex_unlock(&g_app_nap_mu);
    }
}

static NSMenu *lede_add_menu(NSMenu *bar, NSString *title) {
    NSMenuItem *holder = [[NSMenuItem alloc] initWithTitle:title action:nil keyEquivalent:@""];
    holder.submenu = [[NSMenu alloc] initWithTitle:title];
    [bar addItem:holder];
    return holder.submenu;
}

/* The menu bar of the app. Without it Cmd+Q, Cmd+W, Cmd+C and Cmd+V do nothing in its window. */
static void lede_make_main_menu(LedeMacState *st) {
    NSMenu *bar = [[NSMenu alloc] initWithTitle:@""];

    NSMenu *app = lede_add_menu(bar, @"Bloodhush");
    [app addItemWithTitle:@"About Bloodhush" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [app addItem:[NSMenuItem separatorItem]];
    [app addItemWithTitle:@"Hide Bloodhush" action:@selector(hide:) keyEquivalent:@"h"];
    NSMenuItem *others = [app addItemWithTitle:@"Hide Others" action:@selector(hideOtherApplications:) keyEquivalent:@"h"];
    others.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    [app addItemWithTitle:@"Show All" action:@selector(unhideAllApplications:) keyEquivalent:@""];
    [app addItem:[NSMenuItem separatorItem]];
    /* The same way as Quit in the menu bar item: the running dictation is saved first */
    [app addItemWithTitle:@"Quit Bloodhush" action:@selector(onQuit:) keyEquivalent:@"q"].target = st->tray_target;

    NSMenu *edit = lede_add_menu(bar, @"Edit");
    [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItem:[NSMenuItem separatorItem]];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];

    NSMenu *window = lede_add_menu(bar, @"Window");
    [window addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    [window addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];

    NSApp.mainMenu = bar;
    NSApp.windowsMenu = window;
}

static void lede_bind_app_delegate(LedeMacState *st) {
    if (!st) return;
    if (NSApp) lede_make_main_menu(st);
    if (st->app_delegate && NSApp && NSApp.delegate != st->app_delegate) {
        NSApp.delegate = st->app_delegate;
        [st->app_delegate takeQuitEvents];
        [st->app_delegate watchScreenLock];
    }
    if (!st->workspace_observer && NSApp) {
        st->workspace_observer = [[[NSWorkspace sharedWorkspace] notificationCenter]
            addObserverForName:NSWorkspaceDidActivateApplicationNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *note) {
                        (void)note;
                        lede_internal_bump_active_app_gen();
                    }];
        if (st->workspace_observer) {
            lede_internal_bump_active_app_gen();
            atomic_store_explicit(&g_workspace_observer_active, 1, memory_order_release);
        }
    }
}

static NSScreen *lede_active_screen(void) {
    NSPoint mouse = [NSEvent mouseLocation];
    for (NSScreen *scr in [NSScreen screens]) {
        if (NSPointInRect(mouse, scr.frame)) {
            return scr;
        }
    }
    NSScreen *mainScr = [NSScreen mainScreen];
    if (mainScr) return mainScr;
    return [NSScreen screens].firstObject;
}

typedef struct {
    CGFloat notch_width;
    CGFloat notch_height;
    BOOL has_notch;
} LedeNotchGeometry;

static LedeNotchGeometry lede_detect_notch_geometry(NSScreen *scr) {
    LedeNotchGeometry g = { 0.0, 0.0, NO };
    if (!scr) return g;
    if (@available(macOS 12.0, *)) {
        NSEdgeInsets insets = scr.safeAreaInsets;
        if (insets.top > 0.0) {
            g.has_notch = YES;
            g.notch_height = insets.top;
            NSRect leftArea = scr.auxiliaryTopLeftArea;
            NSRect rightArea = scr.auxiliaryTopRightArea;
            if (!NSIsEmptyRect(leftArea) && !NSIsEmptyRect(rightArea)) {
                CGFloat gap = NSMinX(rightArea) - NSMaxX(leftArea);
                if (gap > 0.0) {
                    g.notch_width = gap;
                }
            }
            if (g.notch_width <= 0.0) {
                g.notch_width = 200.0;
            }
        }
    }
    return g;
}

static void lede_sync_notch_metrics_to_hud(LedeMacState *st, NSScreen *scr) {
    if (!st || !st->hud_webview) return;
    LedeNotchGeometry g = lede_detect_notch_geometry(scr);
    NSString *js = [NSString stringWithFormat:
        @"(function(){"
        @"var d=document.documentElement;"
        @"window.__LEDE_NOTCH__={hasNotch:%@,width:%.1f,height:%.1f,anchor:%d};"
        @"if(d){"
        @"d.style.setProperty('--bloodhush-notch-width','%.1fpx');"
        @"d.style.setProperty('--bloodhush-notch-height','%.1fpx');"
        @"d.setAttribute('data-has-notch','%@');"
        @"d.setAttribute('data-hud-anchor','%d');"
        @"}"
        @"if(window.__HUD_SIZED__)window.__HUD_SIZED__(%d,%d);"
        @"})();",
        g.has_notch ? @"true" : @"false",
        g.notch_width, g.notch_height, st->hud_anchor_mode,
        g.notch_width > 0.0 ? g.notch_width : 200.0,
        g.notch_height > 0.0 ? g.notch_height : 32.0,
        g.has_notch ? @"true" : @"false",
        st->hud_anchor_mode,
        (int)NSWidth(st->hud_panel.frame), (int)NSHeight(st->hud_panel.frame)
    ];
    [st->hud_webview evaluateJavaScript:js completionHandler:nil];
}

@implementation LedeWebNavDelegate
- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    (void)webView;
    (void)navigation;
    LedeMacState *st = (LedeMacState *)self.macState;
    if (st && self.isHud) {
        lede_sync_notch_metrics_to_hud(st, lede_active_screen());
    }
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    if (!webView || !self.macState) return;
    uint64_t now_ms = lede_internal_now_ms();
    int kept = 0;
    for (int i = 0; i < _reloadCount; i++) {
        if (now_ms >= _reloadTimestampsMs[i] && (now_ms - _reloadTimestampsMs[i]) <= 10000ULL) {
            _reloadTimestampsMs[kept++] = _reloadTimestampsMs[i];
        }
    }
    _reloadCount = kept;
    if (_reloadCount >= 3) {
        return; /* Rate-limited: <= 3 reloads per 10 seconds */
    }
    _reloadTimestampsMs[_reloadCount++] = now_ms;
    NSURL *fallback = [NSURL URLWithString:self.isHud ? @"bloodhush://app/hud.html" : @"bloodhush://app/index.html"];
    if (webView.URL) {
        [webView reload];
    } else if (fallback) {
        [webView loadRequest:[NSURLRequest requestWithURL:fallback]];
    }
}
@end

static void lede_apply_hud_window_level(LedeMacState *st) {
    if (!st || !st->hud_panel) return;
    ((LedeHudContainer *)st->hud_panel.contentView).notch = (st->hud_anchor_mode == 1);
    if (st->hud_anchor_mode == 1) {
        /* Float cleanly over the macOS menu bar & flush with the physical MacBook notch */
        [st->hud_panel setLevel:NSMainMenuWindowLevel + 3];
    } else {
        [st->hud_panel setLevel:NSFloatingWindowLevel];
    }
}

static NSRect lede_compute_hud_frame(LedeMacState *st, int32_t x, int32_t y,
                                     int32_t width, int32_t height, NSScreen **out_screen) {
    int32_t anchor = st ? st->hud_anchor_mode : 0;
    NSWindow *existing = st ? st->hud_panel : nil;
    CGFloat w = (width > 0) ? (CGFloat)width
              : (existing ? NSWidth(existing.frame) : 368.0);
    CGFloat h = (height > 0) ? (CGFloat)height
              : (existing ? NSHeight(existing.frame) : 48.0);

    NSScreen *scr = lede_active_screen();
    if (out_screen) *out_screen = scr;
    NSRect sf = scr ? scr.frame : NSMakeRect(0.0, 0.0, 1440.0, 900.0);
    NSRect vf = scr ? scr.visibleFrame : sf;

    /* Explicit non-origin coordinates win when not locked to notch bezel */
    if (anchor != 1 && x >= 0 && y >= 0 && !(x == 0 && y == 0)) {
        return NSMakeRect((CGFloat)x, (CGFloat)y, w, h);
    }

    if (anchor == 1) {
        /* MacBook Dynamic Notch / top-edge bezel flush overlay (full display frame, NOT visibleFrame) */
        CGFloat cx = floor(NSMidX(sf) - w * 0.5);
        CGFloat cy = NSMaxY(sf) - h;
        return NSMakeRect(cx, cy, w, h);
    }
    if (anchor == 2) {
        /* Bottom-end (Kinetic Orb) inside visibleFrame */
        CGFloat cx = floor(NSMaxX(vf) - w - 24.0);
        CGFloat cy = floor(NSMinY(vf) + 24.0);
        return NSMakeRect(cx, cy, w, h);
    }
    if (anchor == 3) {
        /* Side-dock (Studio Dock) along right edge of visibleFrame */
        CGFloat cx = floor(NSMaxX(vf) - w - 18.0);
        CGFloat cy = floor(NSMinY(vf) + (NSHeight(vf) - h) * 0.5);
        return NSMakeRect(cx, cy, w, h);
    }

    /* anchor == 0: Bottom-center floating pill cleanly above the Dock on the active screen */
    CGFloat cx = floor(NSMinX(vf) + (NSWidth(vf) - w) * 0.5);
    CGFloat cy = floor(NSMinY(vf) + 28.0);
    return NSMakeRect(cx, cy, w, h);
}

static void lede_set_hud_frame(LedeHudPanel *panel, NSRect rect, BOOL animate) {
    (void)animate;
    if (!panel) return;
    /* Apply frame synchronously: overlapping NSWindow animator transitions on rapid preset
       switches read stale mid-flight frames and can push or shrink the overlay off-layout. */
    if (!NSEqualRects(panel.frame, rect)) {
        [panel setFrame:rect display:YES];
    }
}

/* Reports each Cmd+Q once: the app may stay open when the last dictation could not be saved. */
static int32_t lede_take_quit(LedeMacState *st) {
    int32_t wanted = st->quit_requested ? 1 : 0;
    st->quit_requested = 0;
    if (wanted) st->quit_told = 1;
    return wanted;
}

int32_t lede_macos_pump_events(void *ptr, uint32_t timeout_ms) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return -1;
    if (st->quit_told) {
        st->quit_told = 0;
        @autoreleasepool { [st->app_delegate refuseQuit]; }
    }
    if (st->quit_requested) return lede_take_quit(st);
    if (atomic_load_explicit(&g_nsapp_ready, memory_order_acquire) == 0) {
        pthread_mutex_lock(&g_headless_mu);
        CFRunLoopRef cur_rl = CFRunLoopGetCurrent();
        if (!g_headless_src || g_headless_rl != cur_rl) {
            if (g_headless_src && g_headless_rl) {
                CFRunLoopRemoveSource(g_headless_rl, g_headless_src, kCFRunLoopDefaultMode);
                CFRunLoopSourceInvalidate(g_headless_src);
                CFRelease(g_headless_src);
                CFRelease(g_headless_rl);
                g_headless_src = NULL;
                g_headless_rl = NULL;
                g_headless_owner = NULL;
            }
            CFRunLoopSourceContext rctx;
            memset(&rctx, 0, sizeof(rctx));
            rctx.perform = lede_headless_src_perform;
            g_headless_src = CFRunLoopSourceCreate(kCFAllocatorDefault, 0, &rctx);
            if (g_headless_src) {
                g_headless_rl = (CFRunLoopRef)CFRetain(cur_rl);
                g_headless_owner = ptr;
                CFRunLoopAddSource(g_headless_rl, g_headless_src, kCFRunLoopDefaultMode);
            }
        } else {
            g_headless_owner = ptr;
        }
        int already_woke = g_headless_woke;
        g_headless_woke = 0;
        pthread_mutex_unlock(&g_headless_mu);
        double wait_sec = (already_woke || timeout_ms == 0) ? 0.0 : ((double)timeout_ms / 1000.0);
        @autoreleasepool {
            CFRunLoopRunInMode(kCFRunLoopDefaultMode, wait_sec, true);
            for (int i = 0; i < 64 && CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.0, true) == kCFRunLoopRunHandledSource; i++) {}
        }
        return lede_take_quit(st);
    }
    @autoreleasepool {
        lede_ensure_nsapp();
        NSDate *until = (timeout_ms == 0)
            ? [NSDate distantPast]
            : [NSDate dateWithTimeIntervalSinceNow:((double)timeout_ms / 1000.0)];
        BOOL had_real_event = NO;
        NSEvent *ev = [NSApp nextEventMatchingMask:NSEventMaskAny
                                         untilDate:until
                                            inMode:NSDefaultRunLoopMode
                                           dequeue:YES];
        while (ev != nil) {
            if (ev.type == NSEventTypeApplicationDefined && ev.subtype == LEDE_WAKE_EVENT_SUBTYPE) {
                /* g_wake_queued is cleared in lede_post_wake_event_main before postEvent. */
            } else {
                had_real_event = YES;
                [NSApp sendEvent:ev];
            }
            ev = [NSApp nextEventMatchingMask:NSEventMaskAny
                                    untilDate:[NSDate distantPast]
                                       inMode:NSDefaultRunLoopMode
                                      dequeue:YES];
        }
        if (had_real_event) {
            [NSApp updateWindows];
        }
    }
    return lede_take_quit(st);
}

int32_t lede_macos_open_studio(void *ptr, int32_t width, int32_t height, const char *title) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return -1;
    @autoreleasepool {
        lede_ensure_nsapp();
        lede_bind_app_delegate(st);
        if (!st->studio_window) {
            NSRect rect = NSMakeRect(0, 0, width > 0 ? width : 1080, height > 0 ? height : 720);
            NSWindowStyleMask mask = NSWindowStyleMaskTitled
                                   | NSWindowStyleMaskClosable
                                   | NSWindowStyleMaskMiniaturizable
                                   | NSWindowStyleMaskResizable
                                   | NSWindowStyleMaskFullSizeContentView;
            NSWindow *win = [[NSWindow alloc] initWithContentRect:rect
                                                        styleMask:mask
                                                          backing:NSBackingStoreBuffered
                                                            defer:NO];
            win.title = title ? [NSString stringWithUTF8String:title] : @"Bloodhush";
            win.titlebarAppearsTransparent = YES;
            win.titleVisibility = NSWindowTitleHidden;
            win.backgroundColor = [NSColor colorWithSRGBRed:0.0392 green:0.0392 blue:0.0392 alpha:1.0];
            win.movableByWindowBackground = NO;
            win.minSize = NSMakeSize(860.0, 560.0);
            if (@available(macOS 11.0, *)) {
                win.toolbarStyle = NSWindowToolbarStyleUnified;
                win.titlebarSeparatorStyle = NSTitlebarSeparatorStyleNone;
            }
            win.delegate = st->win_delegate;
            [win center];

            WKWebViewConfiguration *cfg = lede_make_webview_config(st, YES);
            LedeStudioWebView *wv = [[LedeStudioWebView alloc] initWithFrame:rect configuration:cfg];
            wv.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
            wv.navigationDelegate = st->studio_nav_delegate;
            [wv registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
            [wv setValue:@NO forKey:@"drawsBackground"];
            [win setContentView:wv];

            NSURL *url = [NSURL URLWithString:@"bloodhush://app/index.html"];
            [wv loadRequest:[NSURLRequest requestWithURL:url]];

            st->studio_window = win;
            st->studio_webview = wv;
            if (st->app_delegate) {
                st->app_delegate.studioWindow = win;
            }
        }
        [st->studio_window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
    }
    return 0;
}

int32_t lede_macos_show_studio(void *ptr, int32_t visible) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st || !st->studio_window) return -1;
    @autoreleasepool {
        if (visible) {
            [st->studio_window makeKeyAndOrderFront:nil];
            [NSApp activateIgnoringOtherApps:YES];
        } else {
            [st->studio_window orderOut:nil];
        }
    }
    return 0;
}

int32_t lede_macos_window_action(void *ptr, int32_t action) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st || !st->studio_window) return -1;
    @autoreleasepool {
        if (action == 0) { /* start_drag */
            NSEvent *ev = [NSApp currentEvent];
            if (!ev || ev.type != NSEventTypeLeftMouseDown) {
                if (([NSEvent pressedMouseButtons] & 1u) == 0) {
                    return 0;
                }
                NSPoint loc = [st->studio_window mouseLocationOutsideOfEventStream];
                ev = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                                        location:loc
                                   modifierFlags:[NSEvent modifierFlags]
                                       timestamp:[[NSProcessInfo processInfo] systemUptime]
                                    windowNumber:st->studio_window.windowNumber
                                         context:nil
                                     eventNumber:0
                                      clickCount:1
                                        pressure:1.0];
            }
            if (ev) {
                [st->studio_window performWindowDragWithEvent:ev];
            }
            return 0;
        }
        if (action == 1) { /* toggle_zoom */
            [st->studio_window zoom:nil];
            return 0;
        }
        if (action == 2) { /* minimize */
            [st->studio_window miniaturize:nil];
            return 0;
        }
        if (action == 3) { /* close_to_tray */
            [st->studio_window orderOut:nil];
            return 0;
        }
        return -1;
    }
}

/* The hidden panel keeps its last picture, which is the text of the dictation before. Brought to the front at once, it would
   show that for a few frames and then jump to its new size. So it comes up unseen, and is shown when the page says that the
   new state is drawn, or after a quarter of a second. 0.01 and not 0: a window nobody can see gets no frames to draw. */
static NSUInteger g_hud_reveal = 0;

static void lede_hud_order_front(LedeMacState *st) {
    LedeHudPanel *panel = st->hud_panel;
    if (panel.isVisible) {
        [panel orderFrontRegardless];
        return;
    }
    NSUInteger turn = ++g_hud_reveal;
    panel.alphaValue = 0.01;
    [panel orderFrontRegardless];
    void (^reveal)(void) = ^{
        if (turn == g_hud_reveal) panel.alphaValue = 1.0;
    };
    [st->hud_webview callAsyncJavaScript:@"if (window.__HUD_SETTLED__) await window.__HUD_SETTLED__();"
                               arguments:nil
                                 inFrame:nil
                          inContentWorld:WKContentWorld.pageWorld
                       completionHandler:^(id result, NSError *error) {
        (void)result; (void)error;
        reveal();
    }];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 250 * NSEC_PER_MSEC), dispatch_get_main_queue(), reveal);
}

int32_t lede_macos_open_hud(void *ptr, int32_t x, int32_t y, int32_t width, int32_t height) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return -1;
    @autoreleasepool {
        lede_ensure_nsapp();
        lede_bind_app_delegate(st);
        NSScreen *scr = nil;
        NSRect rect = lede_compute_hud_frame(st, x, y, width, height, &scr);
        if (!st->hud_panel) {
            NSWindowStyleMask mask = NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel;
            LedeHudPanel *panel = [[LedeHudPanel alloc] initWithContentRect:rect
                                                                  styleMask:mask
                                                                    backing:NSBackingStoreBuffered
                                                                      defer:NO];
            panel.floatingPanel = YES;
            panel.becomesKeyOnlyIfNeeded = YES;
            panel.backgroundColor = [NSColor clearColor];
            panel.opaque = NO;
            panel.hasShadow = NO;
            panel.hidesOnDeactivate = NO;
            panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces
                                     | NSWindowCollectionBehaviorFullScreenAuxiliary
                                     | NSWindowCollectionBehaviorStationary
                                     | NSWindowCollectionBehaviorIgnoresCycle;

            WKWebViewConfiguration *cfg = lede_make_webview_config(st, NO);
            LedeHudWebView *wv = [[LedeHudWebView alloc] initWithFrame:NSMakeRect(0, 0, rect.size.width, rect.size.height)
                                                         configuration:cfg];
            wv.navigationDelegate = st->hud_nav_delegate;
            [wv setValue:@NO forKey:@"drawsBackground"];
            LedeHudContainer *box = [[LedeHudContainer alloc] initWithFrame:wv.frame];
            [box addSubview:wv];
            [panel setContentView:box];

            NSURL *url = [NSURL URLWithString:@"bloodhush://app/hud.html"];
            [wv loadRequest:[NSURLRequest requestWithURL:url]];

            st->hud_panel = panel;
            st->hud_webview = wv;
            lede_apply_hud_window_level(st);
        } else {
            lede_apply_hud_window_level(st);
            lede_set_hud_frame(st->hud_panel, rect, st->hud_panel.isVisible);
        }
        st->hud_visible = 1;
        ((LedeHudContainer *)st->hud_panel.contentView).clickThrough = NO;
        [st->hud_panel orderFrontRegardless];
        lede_sync_notch_metrics_to_hud(st, scr);
    }
    return 0;
}

int32_t lede_macos_set_hud(void *ptr, int32_t visible, int32_t click_through,
                           int32_t x, int32_t y, int32_t width, int32_t height) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st || !st->hud_panel) return -1;
    @autoreleasepool {
        st->hud_visible = (visible != 0) ? 1 : 0;
        if (visible) {
            NSScreen *scr = nil;
            BOOL wasVisible = st->hud_panel.isVisible;
            lede_apply_hud_window_level(st);
            NSRect rect = lede_compute_hud_frame(st, x, y, width, height, &scr);
            lede_set_hud_frame(st->hud_panel, rect, wasVisible);
            LedeHudContainer *box = (LedeHudContainer *)st->hud_panel.contentView;
            box.clickThrough = (click_through != 0);
            lede_hud_order_front(st);
            lede_sync_notch_metrics_to_hud(st, scr);
            [box look]; /* the frame or what is drawn in it has changed under a pointer that may not move */
        } else {
            /* Keep frame in sync even while hidden so a subsequent show uses the new preset size. */
            if (width > 0 || height > 0) {
                NSRect rect = lede_compute_hud_frame(st, x, y, width, height, NULL);
                if (!NSEqualRects(st->hud_panel.frame, rect)) {
                    [st->hud_panel setFrame:rect display:NO];
                }
            }
            LedeHudContainer *box = (LedeHudContainer *)st->hud_panel.contentView;
            box.clickThrough = YES;
            g_hud_reveal++;
            st->hud_panel.typing = NO;
            [st->hud_panel orderOut:nil];
            st->hud_panel.alphaValue = 1.0;
            [box look];
        }
    }
    return 0;
}

int32_t lede_macos_hud_set_anchor(void *ptr, int32_t anchor_mode) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st || anchor_mode < 0 || anchor_mode > 3) return -1;
    @autoreleasepool {
        st->hud_anchor_mode = anchor_mode;
        if (!st->hud_panel) {
            return 0;
        }
        NSScreen *scr = nil;
        lede_apply_hud_window_level(st);
        NSRect rect = lede_compute_hud_frame(st, -1, -1, 0, 0, &scr);
        lede_set_hud_frame(st->hud_panel, rect, st->hud_panel.isVisible);
        if (st->hud_visible) {
            [st->hud_panel orderFrontRegardless];
        }
        lede_sync_notch_metrics_to_hud(st, scr);
    }
    return 0;
}

int32_t lede_macos_hud_set_visible(void *ptr, int32_t visible) {
    return lede_macos_set_hud(ptr, visible, 0, -1, -1, 0, 0);
}

static void lede_eval_json_on_webview(WKWebView *wv, NSString *jsonStr) {
    if (!wv || !jsonStr) return;
    /* Encode JSON string safely as a JS string literal using NSJSONSerialization */
    NSData *encoded = [NSJSONSerialization dataWithJSONObject:@[jsonStr] options:0 error:nil];
    if (!encoded) return;
    NSString *arr = [[NSString alloc] initWithData:encoded encoding:NSUTF8StringEncoding];
    if (!arr || arr.length < 2) return;
    NSString *jsLiteral = [arr substringWithRange:NSMakeRange(1, arr.length - 2)];
    NSString *js = [NSString stringWithFormat:
        @"if(window.__LEDE_ON_MESSAGE__){window.__LEDE_ON_MESSAGE__(JSON.parse(%@));}", jsLiteral];
    [wv evaluateJavaScript:js completionHandler:nil];
}

int32_t lede_macos_webview_send(void *ptr, int32_t target, const char *json_utf8) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st || !json_utf8) return LEDE_ERR_INVALID_ARG;
    @autoreleasepool {
        NSString *s = [NSString stringWithUTF8String:json_utf8];
        if (!s) return LEDE_ERR_INVALID_ARG;
        BOOL visible_only = (target & LEDE_TARGET_VISIBLE_ONLY) != 0;
        int32_t base_target = target & ~LEDE_TARGET_VISIBLE_ONLY;
        BOOL want_studio = (base_target == LEDE_TARGET_ALL || base_target == LEDE_TARGET_STUDIO);
        BOOL want_hud = (base_target == LEDE_TARGET_ALL || base_target == LEDE_TARGET_HUD);

        if (want_studio && st->studio_webview) {
            BOOL studio_visible = st->studio_window
                && st->studio_window.isVisible
                && !st->studio_window.isMiniaturized;
            if (!visible_only || studio_visible) {
                lede_eval_json_on_webview(st->studio_webview, s);
            }
        }
        if (want_hud && st->hud_webview) {
            BOOL hud_visible = (st->hud_visible != 0)
                && st->hud_panel
                && st->hud_panel.isVisible;
            if (!visible_only || hud_visible) {
                lede_eval_json_on_webview(st->hud_webview, s);
            }
        }
    }
    return LEDE_OK;
}

/* The Bloodhush mark on its 16 grid. Idle it is a template, so macOS colours it for the menu bar. */
static NSImage *lede_tray_mark(BOOL live) {
    NSImage *img = [NSImage imageWithSize:NSMakeSize(16.0, 16.0) flipped:YES drawingHandler:^BOOL(NSRect r) {
        (void)r;
        static const NSRect body[] = {
            {{2, 2}, {2, 10}}, {{5, 4}, {2, 7}}, {{7, 9}, {5, 2}}, {{8, 2}, {2, 6}}, {{10, 6}, {4, 2}}
        };
        [(live ? NSColor.labelColor : NSColor.blackColor) setFill];
        for (size_t i = 0; i < sizeof(body) / sizeof(body[0]); i++) NSRectFill(body[i]);
        if (live) [NSColor.systemRedColor setFill];
        NSRectFill(NSMakeRect(2, 12, 12, 2));
        return YES;
    }];
    img.template = !live;
    img.accessibilityDescription = @"Bloodhush";
    return img;
}

int32_t lede_macos_tray_init(void *ptr, const char *tooltip) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return -1;
    @autoreleasepool {
        lede_ensure_nsapp();
        lede_bind_app_delegate(st);
        if (!st->status_item) {
            NSStatusItem *item = [[NSStatusBar systemStatusBar]
                statusItemWithLength:NSVariableStatusItemLength];
            item.button.image = lede_tray_mark(NO);
            item.button.imagePosition = NSImageLeading;
            item.button.accessibilityLabel = @"Bloodhush";
            item.button.toolTip = tooltip ? [NSString stringWithUTF8String:tooltip] : @"Bloodhush";

            NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Bloodhush"];
            NSMenuItem *m1 = [[NSMenuItem alloc] initWithTitle:@"Start / Stop Dictation"
                                                        action:@selector(onToggleDictation:)
                                                 keyEquivalent:@""];
            m1.target = st->tray_target;
            NSMenuItem *m2 = [[NSMenuItem alloc] initWithTitle:@"Show Studio"
                                                        action:@selector(onOpenStudio:)
                                                 keyEquivalent:@""];
            m2.target = st->tray_target;
            NSMenuItem *m3 = [[NSMenuItem alloc] initWithTitle:@"Show / Hide Floating HUD"
                                                        action:@selector(onToggleHud:)
                                                 keyEquivalent:@""];
            m3.target = st->tray_target;
            NSMenuItem *m4 = [[NSMenuItem alloc] initWithTitle:@"Quit Bloodhush"
                                                        action:@selector(onQuit:)
                                                 keyEquivalent:@"q"];
            m4.target = st->tray_target;
            [menu addItem:m1];
            [menu addItem:m2];
            [menu addItem:m3];
            [menu addItem:[NSMenuItem separatorItem]];
            [menu addItem:m4];
            item.menu = menu;
            st->status_item = item;
        }
    }
    return 0;
}

int32_t lede_macos_tray_set_state(void *ptr, int32_t state, const char *tooltip) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st || !st->status_item) return -1;
    @autoreleasepool {
        /* the mark says who it is, its line turns red while it listens; words only for the rest */
        NSString *label = @"";
        if (state == 2) label = @"...";
        else if (state == 3) label = @"MTG";
        else if (state == 4) label = @"!";
        st->status_item.button.image = lede_tray_mark(state == 1 || state == 3);
        st->status_item.button.title = label;
        if (tooltip) {
            st->status_item.button.toolTip = [NSString stringWithUTF8String:tooltip];
        }
    }
    return 0;
}

/* Starts the tap thread and returns without waiting for it (creating the tap asks the privacy
   service, about 10 ms). A tap that was refused for lack of permission, or hears only this app (macOS 27.3),
   is replaced by the next call, which the controller makes when Accessibility or Input
   Monitoring is granted. */
int32_t lede_macos_hotkey_stop(void *ptr);

int32_t lede_macos_hotkey_start(void *ptr) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return -1;
    pthread_mutex_lock(&st->key_tap.mu);
    if (st->key_tap.thread_alive) {
        if (!st->key_tap.init_done || st->key_tap.init_ok) {
            if (st->key_tap.tap && !CGEventTapIsEnabled(st->key_tap.tap)) {
                CGEventTapEnable(st->key_tap.tap, true);
            }
            pthread_mutex_unlock(&st->key_tap.mu);
            return 0;
        }
        /* The previous listener was refused, or hears only this app. */
        pthread_mutex_unlock(&st->key_tap.mu);
        lede_macos_hotkey_stop(ptr);
        pthread_mutex_lock(&st->key_tap.mu);
    }
    st->key_tap.rust_ctx = st->rust_ctx;
    st->key_tap.init_done = 0;
    st->key_tap.init_ok = 0;
    st->key_tap.stop_requested = 0;
    st->key_tap.prev_mods = 0;
    st->key_tap.last_flags_ms = 0;
    st->key_tap.down_keys[0] = 0;
    st->key_tap.down_keys[1] = 0;
    st->key_tap.tap = NULL;
    st->key_tap.runloop = NULL;
    if (pthread_create(&st->key_tap.thread, NULL, lede_event_tap_thread, &st->key_tap) != 0) {
        pthread_mutex_unlock(&st->key_tap.mu);
        return -8;
    }
    st->key_tap.thread_alive = 1;
    pthread_mutex_unlock(&st->key_tap.mu);
    return 0;
}

int32_t lede_macos_hotkey_stop(void *ptr) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return -1;
    pthread_mutex_lock(&st->key_tap.mu);
    if (!st->key_tap.thread_alive) {
        pthread_mutex_unlock(&st->key_tap.mu);
        return 0;
    }
    st->key_tap.stop_requested = 1;
    if (st->key_tap.runloop) {
        CFRunLoopRef rl = st->key_tap.runloop;
        CFRunLoopPerformBlock(rl, kCFRunLoopCommonModes, ^{
            CFRunLoopStop(CFRunLoopGetCurrent());
        });
        CFRunLoopStop(rl);
        CFRunLoopWakeUp(rl);
    }
    pthread_mutex_unlock(&st->key_tap.mu);

    pthread_join(st->key_tap.thread, NULL);
    lede_give_back_option_escape(NULL); /* nobody hears any more that Option is let go */

    pthread_mutex_lock(&st->key_tap.mu);
    st->key_tap.thread_alive = 0;
    st->key_tap.stop_requested = 0;
    st->key_tap.init_done = 0;
    st->key_tap.init_ok = 0;
    pthread_mutex_unlock(&st->key_tap.mu);
    return 0;
}

/* ---- Boot probes ----
   The first privacy check, CoreAudio call and window-title query of a process each wait for a
   system service (about 10, 40 and 45 ms). They do not depend on each other, so
   lede_macos_prewarm runs them side by side on worker threads while the main thread opens the
   window. perm_status hands out each probed value once and asks the system again after that. */
#define LEDE_PERM_KINDS 4
static dispatch_group_t g_perm_probe_group[LEDE_PERM_KINDS];
static int32_t g_perm_probe_value[LEDE_PERM_KINDS];
static _Atomic int g_perm_probe_fresh[LEDE_PERM_KINDS];

static int32_t lede_perm_status_now(int32_t perm_kind);

void lede_macos_prewarm(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        dispatch_queue_t q = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
        for (int32_t kind = 0; kind < LEDE_PERM_KINDS; kind++) {
            dispatch_group_t group = dispatch_group_create();
            g_perm_probe_group[kind] = group;
            dispatch_group_async(group, q, ^{
                g_perm_probe_value[kind] = lede_perm_status_now(kind);
            });
            atomic_store_explicit(&g_perm_probe_fresh[kind], 1, memory_order_release);
        }
        dispatch_async(q, ^{ lede_macos_audio_prewarm(); });
        lede_macos_paste_prewarm(q);
    });
}

int32_t lede_macos_perm_status(int32_t perm_kind) {
    if (perm_kind >= 0 && perm_kind < LEDE_PERM_KINDS
        && atomic_exchange_explicit(&g_perm_probe_fresh[perm_kind], 0, memory_order_acq_rel) != 0) {
        dispatch_group_wait(g_perm_probe_group[perm_kind], DISPATCH_TIME_FOREVER);
        return g_perm_probe_value[perm_kind];
    }
    return lede_perm_status_now(perm_kind);
}

static int32_t lede_perm_status_now(int32_t perm_kind) {
    @autoreleasepool {
        if (perm_kind == 0) { /* Mic */
            AVAuthorizationStatus s = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
            if (s == AVAuthorizationStatusAuthorized) return 1;
            if (s == AVAuthorizationStatusDenied || s == AVAuthorizationStatusRestricted) return 2;
            return 0;
        }
        if (perm_kind == 1) return lede_macos_paste_permission(); /* Accessibility */
        if (perm_kind == 2) return lede_may_listen() ? 1 : 2;      /* Input Monitoring */
        if (perm_kind == 3) { /* System Audio / Screen Capture (read-only; never triggers TCC prompt) */
            return CGPreflightScreenCaptureAccess() ? 1 : 2;
        }
        return 0;
    }
}

int32_t lede_macos_perm_open_settings(int32_t perm_kind) {
    @autoreleasepool {
        NSString *urlStr = @"x-apple.systempreferences:com.apple.preference.security?Privacy";
        if (perm_kind == 0) urlStr = @"x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
        else if (perm_kind == 1) urlStr = @"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
        else if (perm_kind == 2) urlStr = @"x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";
        else if (perm_kind == 3) urlStr = @"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
        NSURL *u = [NSURL URLWithString:urlStr];
        return [[NSWorkspace sharedWorkspace] openURL:u] ? 0 : -6;
    }
}

int32_t lede_macos_perm_request(int32_t perm_kind) {
    if (perm_kind >= 0 && perm_kind < LEDE_PERM_KINDS) {
        /* The answer may change now: never hand out the value probed at start. */
        atomic_store_explicit(&g_perm_probe_fresh[perm_kind], 0, memory_order_release);
    }
    @autoreleasepool {
        if (perm_kind == 0) { /* Microphone */
            AVAuthorizationStatus s = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
            if (s == AVAuthorizationStatusAuthorized) {
                return 1;
            }
            if (s == AVAuthorizationStatusNotDetermined) {
                [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted) {
                    (void)granted;
                }];
                return 0;
            }
            /* Denied or Restricted: open System Settings directly to Microphone */
            lede_macos_perm_open_settings(0);
            return 2;
        }
        if (perm_kind == 1) { /* Accessibility */
            int32_t now = lede_macos_paste_permission();
            if (now == LEDE_PERM_DENIED) {
                NSDictionary *opts = @{(__bridge id)kAXTrustedCheckOptionPrompt: @YES};
                (void)AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)opts);
                now = lede_macos_paste_permission();
            }
            if (now != LEDE_PERM_GRANTED) {
                /* Always open System Settings -> Accessibility (even if one-time prompt was dismissed) */
                lede_macos_perm_open_settings(1);
            }
            return now;
        }
        if (perm_kind == 2) { /* Input Monitoring */
            BOOL granted = lede_may_listen() || CGRequestListenEventAccess();
            if (!granted) {
                /* Always open System Settings -> Input Monitoring */
                lede_macos_perm_open_settings(2);
            }
            return granted ? 1 : 2;
        }
        if (perm_kind == 3) { /* System Audio / Screen & System Audio Recording */
            lede_macos_perm_open_settings(3);
            return lede_macos_perm_status(3);
        }
        return -5;
    }
}

uint32_t lede_macos_perf_cores(void) {
    uint32_t cores = 0;
    size_t sz = sizeof(cores);
    if (sysctlbyname("hw.perflevel0.physicalcpu", &cores, &sz, NULL, 0) == 0 && cores > 0) {
        return cores;
    }
    sz = sizeof(cores);
    if (sysctlbyname("hw.physicalcpu", &cores, &sz, NULL, 0) == 0 && cores > 0) {
        return cores;
    }
    return 1;
}

typedef void (*lede_gcd_task_fn)(void *ctx, size_t i);

void lede_macos_gcd_parallel_for(void *user, size_t n, lede_gcd_task_fn task, void *ctx) {
    (void)user;
    if (!task || n == 0) return;
    dispatch_apply_f(n, DISPATCH_APPLY_AUTO, ctx, task);
}

void lede_macos_shutdown(void *ptr) {
    LedeMacState *st = (LedeMacState *)ptr;
    if (!st) return;
    lede_macos_hotkey_stop(ptr);
    lede_macos_set_app_nap_active(0);
    lede_macos_earcon_shutdown();
    lede_macos_paste_shutdown();
    atomic_store_explicit(&g_wake_queued, 0, memory_order_release);
    pthread_mutex_lock(&g_headless_mu);
    if (g_headless_owner == ptr) {
        g_headless_woke = 0;
        if (g_headless_src && g_headless_rl) {
            CFRunLoopRemoveSource(g_headless_rl, g_headless_src, kCFRunLoopDefaultMode);
            CFRunLoopSourceInvalidate(g_headless_src);
            CFRelease(g_headless_src);
            CFRelease(g_headless_rl);
            g_headless_src = NULL;
            g_headless_rl = NULL;
        }
        g_headless_owner = NULL;
    }
    pthread_mutex_unlock(&g_headless_mu);
    @autoreleasepool {
        if (st->workspace_observer) {
            atomic_store_explicit(&g_workspace_observer_active, 0, memory_order_release);
            [[[NSWorkspace sharedWorkspace] notificationCenter]
                removeObserver:st->workspace_observer];
            st->workspace_observer = nil;
        }
        /* Detach all callbacks & null rustCtx BEFORE Rust drops Arc<ShimQueues> */
        pthread_mutex_lock(&st->key_tap.mu);
        st->key_tap.rust_ctx = NULL;
        pthread_mutex_unlock(&st->key_tap.mu);
        st->rust_ctx = NULL;
        if (st->msg_handler) st->msg_handler.rustCtx = NULL;
        if (st->tray_target) st->tray_target.rustCtx = NULL;
        if (st->app_delegate) {
            st->app_delegate.rustCtx = NULL;
            [NSObject cancelPreviousPerformRequestsWithTarget:st->app_delegate];
            [[NSDistributedNotificationCenter defaultCenter] removeObserver:st->app_delegate];
            [[[NSWorkspace sharedWorkspace] notificationCenter] removeObserver:st->app_delegate];
            st->app_delegate.quitFlag = NULL;
            st->app_delegate.studioWindow = nil;
            if (NSApp && NSApp.delegate == st->app_delegate) {
                NSApp.delegate = nil;
            }
        }

        if (st->studio_nav_delegate) {
            st->studio_nav_delegate.macState = NULL;
        }
        if (st->studio_webview) {
            [st->studio_webview stopLoading];
            st->studio_webview.navigationDelegate = nil;
            [st->studio_webview.configuration.userContentController
                removeScriptMessageHandlerForName:@"bloodhush"];
        }
        if (st->hud_nav_delegate) {
            st->hud_nav_delegate.macState = NULL;
        }
        if (st->hud_webview) {
            [st->hud_webview stopLoading];
            st->hud_webview.navigationDelegate = nil;
            [st->hud_webview.configuration.userContentController removeAllScriptMessageHandlers];
        }
        if (st->status_item) {
            [[NSStatusBar systemStatusBar] removeStatusItem:st->status_item];
            st->status_item = nil;
        }
        if (st->hud_panel) {
            [st->hud_panel orderOut:nil];
            ((LedeHudContainer *)st->hud_panel.contentView).beside = NO;
            st->hud_panel = nil;
        }
        if (st->studio_window) {
            st->studio_window.delegate = nil;
            [st->studio_window orderOut:nil];
            st->studio_window = nil;
        }
        st->hud_webview = nil;
        st->studio_webview = nil;
        st->shared_data_store = nil;
        st->scheme_handler = nil;
        st->msg_handler = nil;
        st->win_delegate = nil;
        st->app_delegate = nil;
        st->studio_nav_delegate = nil;
        st->hud_nav_delegate = nil;
        st->tray_target = nil;
        st->ui_dir = nil;
    }
    if (st->key_tap.sync_inited) {
        pthread_mutex_destroy(&st->key_tap.mu);
        st->key_tap.sync_inited = 0;
    }
    free(st);
}
