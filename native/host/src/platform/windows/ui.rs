//! The windows of the app: Studio, the floating display and the mark beside the clock.
//!
//! They live on a thread of their own. Windows keeps a thread busy for as long as somebody drags a window or has a menu
//! open, and the engine keeps the main thread busy while it writes. Apart from each other, neither stops the other. The
//! main thread hands over closures (`post`, `call`); everything that happens here goes into `ShimQueues`.

use std::cell::{Cell, OnceCell, RefCell};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Mutex, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{CreateCoreWebView2CompositionControllerCompletedHandler, CreateCoreWebView2ControllerCompletedHandler};
use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::DirectComposition::{
    DCompositionCreateDevice2, IDCompositionDesktopDevice, IDCompositionTarget, IDCompositionVisual2, IDCompositionVisual3,
};
use windows::Win32::Graphics::Dwm::{DWMWA_CAPTION_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_CLOAK, DwmSetWindowAttribute};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, CreateFontW, CreateSolidBrush, DEFAULT_CHARSET, DT_CENTER, DT_NOPREFIX,
    DT_SINGLELINE, DeleteObject, DrawTextW, EndPaint, FW_NORMAL, FillRect, GetMonitorInfoW, HDC, HMONITOR,
    InvalidateRect, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTONULL, MONITORINFO, MonitorFromPoint, MonitorFromRect,
    OUT_DEFAULT_PRECIS, PAINTSTRUCT, ScreenToClient, SelectObject, SetBkMode, SetTextColor, TRANSPARENT,
};
use windows::Win32::System::LibraryLoader::{GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, GetModuleHandleW};
use windows::Win32::System::Ole::{OleInitialize, OleUninitialize};
use windows::Win32::System::RemoteDesktop::{NOTIFY_FOR_THIS_SESSION, WTSRegisterSessionNotification};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI,
    SetThreadDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{HSTRING, Interface, PCWSTR, w};

use super::tray::{self, Tray};
use super::web::{self, Kind, Page};
use super::{control, keys, shell};
use crate::shim::{lede_internal_bump_active_app_gen, lede_internal_push_ipc, lede_internal_push_tray_cmd};
use crate::{LEDE_ERR_INTERNAL, LEDE_ERR_UNSUPPORTED, LEDE_OK, LEDE_TRAY_CMD_END, LEDE_TRAY_CMD_LOCKED, LEDE_TRAY_CMD_QUIT, push_json_str};

const RUN_JOBS: u32 = WM_APP + 1;
const TIMER_REVEAL: usize = 1;
const TIMER_OPEN: usize = 2;
/// So long the window waits for its page, to come with it. After that it comes alone and says that the app starts.
const OPEN_AT_THE_LATEST: u32 = 400;
const WM_MOUSELEAVE: u32 = 0x02A3;

const ANCHOR_NOTCH: i32 = 1;
const ANCHOR_END: i32 = 2;
const ANCHOR_SIDE: i32 = 3;
/// At the top edge the window is only as large as what is seen, so that it takes no clicks around it. The page keeps
/// this size, and nothing in it moves when the window grows.
const NOTCH_PAGE: (i32, i32) = (560, 180);
const SMALLEST: (i32, i32) = (860, 560);

type Job = Box<dyn FnOnce(&Rc<Ui>) + Send>;

static JOBS: Mutex<VecDeque<Job>> = Mutex::new(VecDeque::new());
/// The root window while the thread runs.
static ROOT: AtomicIsize = AtomicIsize::new(0);
static THREAD: Mutex<Option<JoinHandle<()>>> = Mutex::new(None);
/// Set when the main thread has saved everything, for a Windows that waits to shut down.
static SAVED: AtomicBool = AtomicBool::new(false);
/// Windows sends the same news several times. One look is enough.
static LOOK_AGAIN: AtomicBool = AtomicBool::new(false);
static SCREEN_CHANGED: AtomicBool = AtomicBool::new(false);
static WATCHES_FRONT: AtomicBool = AtomicBool::new(false);
/// The last window in front that belongs to a program and not to the taskbar.
static LAST_FRONT: AtomicIsize = AtomicIsize::new(0);

/* ---- What is remembered between two starts ---- */

/// The themes of the page, in the order of the file that remembers the last one.
const THEMES: [&str; 5] = ["light", "dark", "oled", "blood", "cyberpunk"];

/// Theme and colour of the page, for everything that is there before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Look {
    theme: usize,
    color: [u8; 3],
}

impl Look {
    /// Before the app was ever open the page follows Windows, and so does the window.
    fn of_windows() -> Self {
        if shell::apps_are_light() { Self { theme: 0, color: [245, 245, 247] } } else { Self { theme: 1, color: [10, 10, 10] } }
    }

    pub fn theme(self) -> &'static str {
        THEMES[self.theme]
    }

    fn is_dark(self) -> bool {
        self.theme != 0
    }

    /// "dark:rgb(10, 10, 10)"
    fn parse(word: &str) -> Option<Self> {
        let (theme, color) = word.split_once(':')?;
        let mut numbers = color
            .strip_prefix("rgb(")
            .or_else(|| color.strip_prefix("rgba("))?
            .trim_end_matches(')')
            .split(',')
            .map(|n| n.trim().parse::<u8>());
        let color = [numbers.next()?.ok()?, numbers.next()?.ok()?, numbers.next()?.ok()?];
        if color == [0, 0, 0] && theme == "light" {
            return None; // transparent, asked before the style was there
        }
        Some(Self { theme: THEMES.iter().position(|t| *t == theme)?, color })
    }

    fn colorref(self) -> COLORREF {
        COLORREF(u32::from_le_bytes([self.color[0], self.color[1], self.color[2], 0]))
    }
}

/// Place of the Studio, colour for the first picture, and whether the word about the tray was said.
#[derive(Clone, Debug, PartialEq)]
struct Remembered {
    place: Option<(RECT, bool)>,
    look: Look,
    told_tray: bool,
}

impl Remembered {
    fn nothing() -> Self {
        Self { place: None, look: Look::of_windows(), told_tray: false }
    }

    fn parse(text: &str) -> Self {
        let n: Vec<i32> = text.split_whitespace().filter_map(|w| w.parse().ok()).collect();
        let &[left, top, right, bottom, max, theme, r, g, b, told] = n.as_slice() else { return Self::nothing() };
        let rect = RECT { left, top, right, bottom };
        let sane = right - left >= 200 && bottom - top >= 200 && right - left < 20000 && bottom - top < 20000;
        Self {
            place: sane.then_some((rect, max != 0)),
            look: Look { theme: (theme.max(0) as usize).min(THEMES.len() - 1), color: [r, g, b].map(|c| c.clamp(0, 255) as u8) },
            told_tray: told != 0,
        }
    }

    fn text(&self) -> String {
        let (r, max) = self.place.unwrap_or_default();
        let [red, green, blue] = self.look.color;
        format!(
            "{} {} {} {} {} {} {red} {green} {blue} {}\n",
            r.left, r.top, r.right, r.bottom, u8::from(max), self.look.theme, u8::from(self.told_tray)
        )
    }
}

/// Moves `r` into `work`, and makes it smaller only when it is larger than that.
fn fit(r: RECT, work: RECT) -> RECT {
    let (w, h) = ((r.right - r.left).min(work.right - work.left), (r.bottom - r.top).min(work.bottom - work.top));
    let (left, top) = (r.left.clamp(work.left, work.right - w), r.top.clamp(work.top, work.bottom - h));
    RECT { left, top, right: left + w, bottom: top + h }
}

/// The remembered place, or one on the nearest screen when a corner would lie on none: the screens may have changed.
fn still_on_screen(r: RECT) -> RECT {
    // The edge that Windows adds to a window and nobody sees may hang over
    let (l, t, right, b) = (r.left + 16, r.top + 16, r.right - 16, r.bottom - 16);
    let seen = [(l, t), (right, t), (l, b), (right, b)].into_iter().all(|(x, y)| {
        let monitor = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONULL) };
        !monitor.is_invalid() && y < areas(monitor).1.bottom
    });
    if seen { r } else { fit(r, areas(unsafe { MonitorFromRect(&r, MONITOR_DEFAULTTONEAREST) }).1) }
}

/// The whole monitor and the part of it without the taskbar.
fn areas(monitor: HMONITOR) -> (RECT, RECT) {
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = unsafe { GetMonitorInfoW(monitor, &mut info) };
    (info.rcMonitor, info.rcWork)
}

/* ---- Where the floating display stands ---- */

/// Window and page in pixels. The page may be larger than the window (notch), then it is shifted by `shift`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct HudPlace {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    page_w: i32,
    page_h: i32,
    shift: i32,
}

/// `ask` is position and size in points, `screen` the whole monitor, `work` without the taskbar, both in pixels.
fn hud_place(anchor: i32, ask: (i32, i32, i32, i32), screen: RECT, work: RECT, scale: f64) -> HudPlace {
    let px = |points: i32| (f64::from(points) * scale).round() as i32;
    let (w, h) = (px(ask.2), px(ask.3));
    let mut at = HudPlace { w, h, page_w: w, page_h: h, ..Default::default() };
    (at.x, at.y) = match anchor {
        ANCHOR_NOTCH => {
            at.page_w = w.max(px(NOTCH_PAGE.0));
            at.page_h = h.max(px(NOTCH_PAGE.1));
            at.shift = (w - at.page_w) / 2;
            (screen.left + (screen.right - screen.left - w) / 2, screen.top)
        }
        // A place that was asked for, in points from the corner of this screen
        _ if ask.0 >= 0 && ask.1 >= 0 && (ask.0, ask.1) != (0, 0) => (screen.left + px(ask.0), screen.top + px(ask.1)),
        ANCHOR_END => (work.right - w - px(24), work.bottom - h - px(24)),
        ANCHOR_SIDE => (work.right - w - px(18), work.top + (work.bottom - work.top - h) / 2),
        _ => (work.left + (work.right - work.left - w) / 2, work.bottom - h - px(28)),
    };
    at
}

struct Hud {
    window: HWND,
    page: Page,
    composition: RefCell<Option<ICoreWebView2CompositionController>>,
    _device: IDCompositionDesktopDevice,
    _target: IDCompositionTarget,
    /// Holds the page. Moved for the notch, and made clear until the new picture is there.
    visual: IDCompositionVisual2,
    anchor: Cell<i32>,
    /// Position and size that were asked for, in points.
    ask: Cell<(i32, i32, i32, i32)>,
    place: Cell<HudPlace>,
    scale: Cell<f64>,
    visible: Cell<bool>,
    /// Counts the times it was shown. An answer of the page for an older one is too late.
    turn: Cell<u32>,
    pointer_inside: Cell<bool>,
}

pub struct Ui {
    me: std::rc::Weak<Ui>,
    root: HWND,
    queues: usize,
    /// The folder with the pages, resolved once.
    pub pages_root: Option<PathBuf>,
    folder: PathBuf,
    remembered: RefCell<Remembered>,
    environment: RefCell<Option<ICoreWebView2Environment>>,
    studio: Cell<Option<HWND>>,
    studio_page: Page,
    /// The page of the Studio has drawn itself. Until then it lies below the window, out of sight.
    drawn: Cell<bool>,
    hud: OnceCell<Hud>,
    tray: RefCell<Option<Tray>>,
}

thread_local! {
    static UI: RefCell<Option<Rc<Ui>>> = const { RefCell::new(None) };
}

fn with_ui<R>(f: impl FnOnce(&Rc<Ui>) -> R) -> Option<R> {
    UI.with_borrow(Clone::clone).map(|ui| f(&ui))
}

/* ---- For the main thread ---- */

/// The program (not a library) that the icon and the windows belong to.
pub fn instance() -> HINSTANCE {
    unsafe {
        let mut module = Default::default();
        let here = instance as *const () as *const u16;
        let flags = GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT;
        let _ = GetModuleHandleExW(flags, PCWSTR(here), &mut module);
        module.into()
    }
}

pub fn dpi_of(window: HWND) -> u32 {
    match unsafe { GetDpiForWindow(window) } {
        0 => 96,
        dpi => dpi,
    }
}

/// Starts the thread if it does not run. The slow part, WebView2 itself, begins right away.
pub fn start(queues: usize, pages: &Path) -> bool {
    let Ok(mut thread) = THREAD.lock() else { return false };
    if thread.as_ref().is_some_and(|t| !t.is_finished()) {
        return true;
    }
    SAVED.store(false, Ordering::Release);
    let pages = pages.to_owned();
    let (ready, wait) = mpsc::channel();
    let Ok(handle) = std::thread::Builder::new().name("windows".into()).spawn(move || run(queues, &pages, ready)) else {
        return false;
    };
    *thread = Some(handle);
    wait.recv().unwrap_or(false)
}

pub fn runs() -> bool {
    ROOT.load(Ordering::Acquire) != 0
}

pub fn post(job: impl FnOnce(&Rc<Ui>) + Send + 'static) -> bool {
    let root = ROOT.load(Ordering::Acquire);
    if root == 0 {
        return false;
    }
    let first = JOBS.lock().map(|mut q| {
        q.push_back(Box::new(job));
        q.len() == 1
    });
    if first.unwrap_or(false) {
        let _ = unsafe { PostMessageW(Some(HWND(root as *mut _)), RUN_JOBS, WPARAM(0), LPARAM(0)) };
    }
    true
}

/// The window of the Studio while it is open, for a dialog that belongs to it.
pub fn studio_window() -> Option<Option<HWND>> {
    let window = call(|ui| ui.studio.get().filter(|&w| unsafe { IsWindowVisible(w) }.as_bool()).map(|w| w.0 as isize))?;
    Some(window.map(|w| HWND(w as *mut _)))
}

pub fn call<R: Send + 'static>(job: impl FnOnce(&Rc<Ui>) -> R + Send + 'static) -> Option<R> {
    let (tx, rx) = mpsc::channel();
    post(move |ui| {
        let _ = tx.send(job(ui));
    });
    rx.recv().ok()
}

pub fn stop() {
    SAVED.store(true, Ordering::Release);
    let Ok(mut thread) = THREAD.lock() else { return };
    let Some(handle) = thread.take() else { return };
    post(|ui| ui.close());
    // A program that hangs must not keep this one alive: the process ends right after
    for _ in 0..200 {
        if handle.is_finished() {
            let _ = handle.join();
            return;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

pub fn watches_front() -> bool {
    WATCHES_FRONT.load(Ordering::Acquire)
}

/* ---- The thread ---- */

fn class(name: PCWSTR, proc: WNDPROC, icon: bool) {
    unsafe {
        // The program file carries the icon as group 1
        let own = GetModuleHandleW(None).map(HINSTANCE::from).unwrap_or_default();
        let load = |size| {
            LoadImageW(Some(own), PCWSTR(1 as *const u16), IMAGE_ICON, GetSystemMetrics(size), 0, LR_SHARED)
                .map(|h| HICON(h.0))
                .unwrap_or_default()
        };
        let c = WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: proc,
            hInstance: instance(),
            hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
            hIcon: if icon { load(SM_CXICON) } else { Default::default() },
            hIconSm: if icon { load(SM_CXSMICON) } else { Default::default() },
            lpszClassName: name,
            ..Default::default()
        };
        RegisterClassExW(&c);
    }
}

/// WebView2 takes the focus itself when its page is clicked, whatever the style of the window says. In the display that
/// would take the person out of the text they dictate into, so Windows is told no before it happens.
unsafe extern "system" fn keep_focus_away(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe {
        if code == HCBT_ACTIVATE as i32 || code == HCBT_SETFOCUS as i32 {
            let top = GetAncestor(HWND(wparam.0 as *mut _), GA_ROOT);
            if GetWindowLongPtrW(top, GWL_EXSTYLE) as u32 & WS_EX_NOACTIVATE.0 != 0 {
                return LRESULT(1);
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }
}

fn run(queues: usize, pages: &Path, ready: mpsc::Sender<bool>) {
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let ole = OleInitialize(None).is_ok();
        class(w!("BloodhushRoot"), Some(root_proc), false);
        class(w!("Bloodhush"), Some(studio_proc), true);
        class(w!("BloodhushDisplay"), Some(hud_proc), false);
        // Never seen. It is a real window and not a message window, because only such a one hears of a new Explorer.
        let root = CreateWindowExW(
            WS_EX_TOOLWINDOW, w!("BloodhushRoot"), w!("Bloodhush"), WS_POPUP, 0, 0, 0, 0, None, None, Some(instance()), None,
        );
        let Ok(root) = root else {
            let _ = ready.send(false);
            return;
        };
        let focus_guard = SetWindowsHookExW(WH_CBT, Some(keep_focus_away), None, GetCurrentThreadId());
        let folder = super::local_dir();
        let remembered =
            std::fs::read_to_string(folder.join("window")).map_or_else(|_| Remembered::nothing(), |t| Remembered::parse(&t));
        let ui = Rc::new_cyclic(|me| Ui {
            me: me.clone(),
            root,
            queues,
            pages_root: pages.canonicalize().ok(),
            folder,
            remembered: RefCell::new(remembered),
            environment: RefCell::new(None),
            studio: Cell::new(None),
            studio_page: Page::new(Kind::Studio),
            drawn: Cell::new(false),
            hud: OnceCell::new(),
            tray: RefCell::new(None),
        });
        UI.set(Some(ui.clone()));
        ROOT.store(root.0 as isize, Ordering::Release);
        let _ = ready.send(true);

        ui.start_webview();
        let _ = WTSRegisterSessionNotification(root, NOTIFY_FOR_THIS_SESSION);
        let hooks = [EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_DESKTOPSWITCH]
            .map(|e| SetWinEventHook(e, e, None, Some(on_event), 0, 0, WINEVENT_OUTOFCONTEXT));
        WATCHES_FRONT.store(!hooks[0].is_invalid(), Ordering::Release);
        lede_internal_bump_active_app_gen();
        drop(ui);

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        WATCHES_FRONT.store(false, Ordering::Release);
        ROOT.store(0, Ordering::Release);
        for hook in hooks {
            let _ = UnhookWinEvent(hook);
        }
        if let Ok(hook) = focus_guard {
            let _ = UnhookWindowsHookEx(hook);
        }
        UI.set(None);
        // Answers that somebody still waits for are dropped, which wakes them
        if let Ok(mut jobs) = JOBS.lock() {
            jobs.clear();
        }
        if ole {
            OleUninitialize();
        }
    }
}

/// At the end of the session, for four seconds at most. This thread goes on answering the others meanwhile: a file dialog
/// cannot close without the window it belongs to, and the main thread waits for that dialog.
fn wait_until_saved() {
    let start = Instant::now();
    while !SAVED.load(Ordering::Acquire) && start.elapsed() < Duration::from_secs(4) {
        unsafe {
            MsgWaitForMultipleObjectsEx(None, 20, QS_SENDMESSAGE | QS_POSTMESSAGE, MWMO_NONE);
            let _ = PeekMessageW(&mut MSG::default(), None, 0, 0, PM_NOREMOVE);
        }
        run_jobs();
    }
}

fn run_jobs() {
    while let Some(job) = JOBS.lock().ok().and_then(|mut q| q.pop_front()) {
        with_ui(job);
    }
}

unsafe extern "system" fn on_event(_: HWINEVENTHOOK, event: u32, window: HWND, _: i32, _: i32, _: u32, _: u32) {
    if event == EVENT_SYSTEM_DESKTOPSWITCH {
        keys::desktop_changed();
        return;
    }
    if !shell::belongs_to_the_shell(window) {
        LAST_FRONT.store(window.0 as isize, Ordering::Release);
    }
    lede_internal_bump_active_app_gen();
    // The display names the kind of program, also while nothing else happens
    crate::platform::wake_main_loop();
}

fn monitor_at_pointer() -> (RECT, RECT, f64) {
    unsafe {
        let mut at = POINT::default();
        let _ = GetCursorPos(&mut at);
        let monitor = MonitorFromPoint(at, MONITOR_DEFAULTTONEAREST);
        let (screen, work) = areas(monitor);
        let (mut dpi, mut same) = (96, 96);
        let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut same);
        (screen, work, f64::from(dpi) / 96.0)
    }
}

pub fn say_problem(text: &str) {
    unsafe {
        MessageBoxW(None, &HSTRING::from(text), w!("Bloodhush"), MB_OK | MB_ICONWARNING | MB_SETFOREGROUND);
    }
}

const NO_RUNTIME: &str = "Bloodhush needs the Microsoft Edge WebView2 Runtime to show its window. It is part of Windows 11, \
                          but this computer does not have it.\n\nInstall it from Microsoft, then start Bloodhush again:\n\
                          https://go.microsoft.com/fwlink/p/?LinkId=2124703";

impl Ui {
    fn push_command(&self, cmd: u32) {
        unsafe { lede_internal_push_tray_cmd(self.queues as *mut _, cmd) };
        crate::platform::wake_main_loop();
    }

    pub fn from_page(&self, json: &str) {
        // Wakes the main loop itself
        unsafe { lede_internal_push_ipc(self.queues as *mut _, json.as_ptr().cast(), json.len()) };
    }

    pub fn private_word(&self, kind: Kind, word: &str) {
        if let Some(look) = word.strip_prefix("look:").and_then(Look::parse) {
            self.remembered.borrow_mut().look = look;
            self.apply_look();
        } else if word == "drawn" && kind == Kind::Studio {
            self.drawn.set(true);
            self.place_studio_page();
            if self.studio.get() == Some(unsafe { GetForegroundWindow() }) {
                self.studio_page.take_focus();
            }
            self.uncover_studio();
        } else if let Some(turn) = word.strip_prefix("settled:")
            && kind == Kind::Hud
            && let Some(hud) = self.hud.get()
            && turn.parse() == Ok(hud.turn.get())
        {
            hud.reveal();
        }
    }

    pub fn dropped(&self, paths: &[String]) {
        let mut list = String::new();
        for p in paths {
            if !list.is_empty() {
                list.push(',');
            }
            push_json_str(&mut list, p);
        }
        self.studio_page.run(&format!(
            "window.dispatchEvent(new CustomEvent('bloodhush-native-file-drop',{{detail:{{paths:[{list}]}}}}));"
        ));
    }

    /* ---- WebView2 ---- */

    fn start_webview(self: &Rc<Self>) {
        if web::runtime_version().is_none() {
            return;
        }
        let weak = self.me.clone();
        let started = web::create_environment(&self.folder.join("webview"), move |env| {
            let Some(ui) = weak.upgrade() else { return };
            match env {
                Ok(env) => {
                    ui.environment.replace(Some(env));
                    ui.make_controllers();
                }
                Err(e) => ui.webview_failed(&e),
            }
        });
        if let Err(e) = started {
            self.webview_failed(&e);
        }
    }

    fn webview_failed(&self, e: &windows::core::Error) {
        say_problem(&format!(
            "Bloodhush could not open its window: Microsoft Edge WebView2 does not start ({:#010x}).\n\n\
             Restart the computer. If that does not help, repair \"Microsoft Edge WebView2 Runtime\" in Settings, Apps, Installed apps.",
            e.code().0
        ));
        self.push_command(LEDE_TRAY_CMD_QUIT);
    }

    /// Gives every window that has no page yet its page.
    fn make_controllers(self: &Rc<Self>) {
        let Some(env) = self.environment.borrow().clone() else { return };
        if let Some(window) = self.studio.get()
            && self.studio_page.controller().is_none()
        {
            let (weak, maker) = (self.me.clone(), env.clone());
            let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |rc, controller| {
                let Some(ui) = weak.upgrade() else { return Ok(()) };
                let made = rc.and_then(|()| controller.ok_or_else(windows::core::Error::empty)).and_then(|c| {
                    ui.paint_behind(&c);
                    web::attach(&ui, &ui.studio_page, c, &maker)?;
                    ui.place_studio_page();
                    Ok(())
                });
                if let Err(e) = made {
                    ui.webview_failed(&e);
                }
                Ok(())
            }));
            if let Err(e) = unsafe { env.CreateCoreWebView2Controller(window, &handler) } {
                self.webview_failed(&e);
            }
        }
        if let Some(hud) = self.hud.get()
            && hud.page.controller().is_none()
        {
            let (weak, maker) = (self.me.clone(), env.clone());
            let handler = CreateCoreWebView2CompositionControllerCompletedHandler::create(Box::new(move |rc, made| {
                let Some(ui) = weak.upgrade() else { return Ok(()) };
                let (Some(hud), Some(made), true) = (ui.hud.get(), made, rc.is_ok()) else { return Ok(()) };
                unsafe {
                    made.SetRootVisualTarget(&hud.visual)?;
                    let controller: ICoreWebView2Controller = made.cast()?;
                    let clear = COREWEBVIEW2_COLOR { A: 0, R: 0, G: 0, B: 0 };
                    controller.cast::<ICoreWebView2Controller2>()?.SetDefaultBackgroundColor(clear)?;
                    controller.cast::<ICoreWebView2Controller3>()?.SetShouldDetectMonitorScaleChanges(false)?;
                    hud.composition.replace(Some(made));
                    web::attach(&ui, &hud.page, controller, &maker)?;
                    hud.place_now();
                    hud._device.Commit()?;
                }
                Ok(())
            }));
            if let Ok(env) = env.cast::<ICoreWebView2Environment3>() {
                let _ = unsafe { env.CreateCoreWebView2CompositionController(hud.window, &handler) };
            }
        }
    }

    pub fn process_failed(self: &Rc<Self>, kind: Kind, what: COREWEBVIEW2_PROCESS_FAILED_KIND) {
        let page = match kind {
            Kind::Studio => Some(&self.studio_page),
            Kind::Hud => self.hud.get().map(|h| &h.page),
        };
        let Some(page) = page else { return };
        if what == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
            web::revive(page);
        } else if what == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED && kind == Kind::Studio {
            // Everything of WebView2 is gone with it, also the display
            if web::may_start_again(page) {
                post(Ui::start_webview_over);
            }
        }
    }

    fn start_webview_over(self: &Rc<Self>) {
        self.studio_page.close();
        if let Some(hud) = self.hud.get() {
            hud.composition.take();
            hud.page.close();
        }
        self.environment.take();
        self.start_webview();
    }

    /* ---- Studio ---- */

    /// The colour under the page, so that nothing white is ever seen.
    fn paint_behind(&self, controller: &ICoreWebView2Controller) {
        let [r, g, b] = self.remembered.borrow().look.color;
        if let Ok(c) = controller.cast::<ICoreWebView2Controller2>() {
            let _ = unsafe { c.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { A: 255, R: r, G: g, B: b }) };
        }
    }

    pub fn theme(&self) -> &'static str {
        self.remembered.borrow().look.theme()
    }

    fn apply_look(&self) {
        let look = self.remembered.borrow().look;
        if let Some(window) = self.studio.get() {
            let dark = windows::core::BOOL::from(look.is_dark());
            let color = look.colorref();
            unsafe {
                let _ = DwmSetWindowAttribute(window, DWMWA_USE_IMMERSIVE_DARK_MODE, (&raw const dark).cast(), 4);
                let _ = DwmSetWindowAttribute(window, DWMWA_CAPTION_COLOR, (&raw const color).cast(), 4);
            }
        }
        if let Some(c) = self.studio_page.controller() {
            self.paint_behind(&c);
        }
    }

    pub fn open_studio(self: &Rc<Self>, width: i32, height: i32, title: &str) -> i32 {
        if self.studio.get().is_none() {
            if web::runtime_version().is_none() {
                say_problem(NO_RUNTIME);
                return LEDE_ERR_UNSUPPORTED;
            }
            let (_, work, scale) = monitor_at_pointer();
            let px = |n: i32| (f64::from(n) * scale) as i32;
            let (w, h) = (px(width.max(SMALLEST.0)), px(height.max(SMALLEST.1)));
            let (w, h) = (w.min(work.right - work.left), h.min(work.bottom - work.top));
            let window = unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE(0), w!("Bloodhush"), &HSTRING::from(title), WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
                    (work.left + work.right - w) / 2, (work.top + work.bottom - h) / 2, w, h,
                    None, None, Some(instance()), None,
                )
            };
            let Ok(window) = window else { return LEDE_ERR_INTERNAL };
            self.studio.set(Some(window));
            self.apply_look();
            self.cloak_studio(true);
            self.studio_page.show(true);
            let mut first = SW_SHOWNORMAL;
            let place = self.remembered.borrow().place;
            if let Some((rect, maximized)) = place {
                let place = WINDOWPLACEMENT {
                    length: size_of::<WINDOWPLACEMENT>() as u32,
                    showCmd: SW_HIDE.0 as u32,
                    rcNormalPosition: still_on_screen(rect),
                    ..Default::default()
                };
                let _ = unsafe { SetWindowPlacement(window, &place) };
                if maximized {
                    first = SW_SHOWMAXIMIZED;
                }
            }
            unsafe {
                let _ = ShowWindow(window, first);
                let _ = SetForegroundWindow(window);
                SetTimer(Some(self.root), TIMER_OPEN, OPEN_AT_THE_LATEST, None);
            }
            self.make_controllers();
            control::listen(self.queues as *mut _);
        } else {
            self.show_studio(true);
        }
        LEDE_OK
    }

    /// A cloaked window is open for Windows and for the page, which draws in it, but nobody sees it yet.
    fn cloak_studio(&self, cloaked: bool) {
        let cloaked = windows::core::BOOL::from(cloaked);
        if let Some(window) = self.studio.get() {
            let _ = unsafe { DwmSetWindowAttribute(window, DWMWA_CLOAK, (&raw const cloaked).cast(), 4) };
        }
    }

    fn uncover_studio(&self) {
        let _ = unsafe { KillTimer(Some(self.root), TIMER_OPEN) };
        self.cloak_studio(false);
    }

    fn place_studio_page(&self) {
        let (Some(window), Some(c)) = (self.studio.get(), self.studio_page.controller()) else { return };
        unsafe {
            let mut r = RECT::default();
            if IsIconic(window).as_bool() || GetClientRect(window, &mut r).is_err() {
                return;
            }
            if !self.drawn.get() {
                (r.top, r.bottom) = (r.bottom, r.bottom * 2);
            }
            let _ = c.SetBounds(r);
        }
    }

    /// The picture until the page is there: the mark of the app and one word, in the colours of the page.
    fn paint_waiting(&self, window: HWND, dc: HDC) {
        let look = self.remembered.borrow().look;
        let dpi = dpi_of(window) as i32;
        let px = |n: i32| n * dpi / 96;
        unsafe {
            let mut r = RECT::default();
            let _ = GetClientRect(window, &mut r);
            let own = GetModuleHandleW(None).map(HINSTANCE::from).unwrap_or_default();
            let (x, y) = ((r.right - px(48)) / 2, r.bottom / 2 - px(48));
            if let Ok(icon) = LoadImageW(Some(own), PCWSTR(1 as *const u16), IMAGE_ICON, px(48), px(48), LR_SHARED) {
                let _ = DrawIconEx(dc, x, y, HICON(icon.0), px(48), px(48), 0, None, DI_NORMAL);
            }
            let font = CreateFontW(
                -px(14), 0, 0, 0, FW_NORMAL.0 as i32, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
                CLEARTYPE_QUALITY, 0, w!("Segoe UI"),
            );
            let before = SelectObject(dc, font.into());
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, COLORREF(if look.is_dark() { 0x00b0_b0b0 } else { 0x0060_6060 }));
            r.top = y + px(64);
            DrawTextW(dc, &mut "Starting…".encode_utf16().collect::<Vec<_>>(), &mut r, DT_CENTER | DT_SINGLELINE | DT_NOPREFIX);
            SelectObject(dc, before);
            let _ = DeleteObject(font.into());
        }
    }

    pub fn show_studio(&self, visible: bool) -> i32 {
        let Some(window) = self.studio.get() else { return LEDE_ERR_INTERNAL };
        unsafe {
            if visible {
                let _ = ShowWindow(window, if IsIconic(window).as_bool() { SW_RESTORE } else { SW_SHOW });
                self.studio_page.show(true);
                if !SetForegroundWindow(window).as_bool() {
                    // Windows keeps the keyboard where the person types. The window still has to be seen: it says what is wrong
                    for place in [HWND_TOPMOST, HWND_NOTOPMOST] {
                        let _ = SetWindowPos(window, Some(place), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                    }
                }
                if self.studio_page.was_given_up() {
                    post(Ui::start_webview_over);
                }
            } else {
                let _ = ShowWindow(window, SW_HIDE);
            }
        }
        LEDE_OK
    }

    /// The close button only hides: the key goes on working. Said once, because Windows hides new icons.
    fn hide_to_tray(&self) {
        self.remember_place();
        self.show_studio(false);
        let tell = !std::mem::replace(&mut self.remembered.borrow_mut().told_tray, true);
        if tell && let Some(tray) = &*self.tray.borrow() {
            tray.say("Bloodhush is still here", "Your key goes on working. To quit, right-click this icon beside the clock.");
        }
        self.save();
    }

    fn remember_place(&self) {
        let Some(window) = self.studio.get() else { return };
        let mut place = WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
        if unsafe { GetWindowPlacement(window, &mut place) }.is_ok() {
            let maximized = unsafe { IsZoomed(window) }.as_bool()
                || (unsafe { IsIconic(window) }.as_bool() && place.flags.contains(WPF_RESTORETOMAXIMIZED));
            self.remembered.borrow_mut().place = Some((place.rcNormalPosition, maximized));
        }
    }

    fn save(&self) {
        let _ = std::fs::create_dir_all(&self.folder);
        let _ = std::fs::write(self.folder.join("window"), self.remembered.borrow().text());
    }

    pub fn window_action(&self, action: i32) -> i32 {
        let Some(window) = self.studio.get() else { return LEDE_ERR_INTERNAL };
        unsafe {
            match action {
                0 => {
                    let _ = ReleaseCapture();
                    let _ = PostMessageW(Some(window), WM_NCLBUTTONDOWN, WPARAM(HTCAPTION as usize), LPARAM(0));
                }
                1 => {
                    let _ = ShowWindow(window, if IsZoomed(window).as_bool() { SW_RESTORE } else { SW_MAXIMIZE });
                }
                2 => {
                    let _ = ShowWindow(window, SW_MINIMIZE);
                }
                _ => self.hide_to_tray(),
            }
        }
        LEDE_OK
    }

    /* ---- The floating display ---- */

    pub fn open_hud(self: &Rc<Self>, ask: (i32, i32, i32, i32)) -> i32 {
        if self.hud.get().is_none() {
            match Hud::new() {
                Ok(hud) => {
                    hud.ask.set(ask);
                    let _ = self.hud.set(hud);
                    self.make_controllers();
                }
                Err(_) => return LEDE_ERR_INTERNAL,
            }
        }
        self.set_hud(true, false, ask)
    }

    pub fn set_hud(&self, visible: bool, click_through: bool, ask: (i32, i32, i32, i32)) -> i32 {
        let Some(hud) = self.hud.get() else { return LEDE_ERR_INTERNAL };
        hud.keep(ask);
        if visible {
            hud.let_clicks_through(click_through);
            hud.place_now();
            hud.show(self.root);
        } else {
            hud.hide(self.root);
        }
        LEDE_OK
    }

    pub fn anchor_hud(&self, anchor: i32) -> i32 {
        if let Some(hud) = self.hud.get() {
            hud.anchor.set(anchor);
            let (_, _, w, h) = hud.ask.get();
            hud.ask.set((-1, -1, w, h));
            hud.place_now();
        }
        LEDE_OK
    }

    pub fn send(&self, studio: bool, hud: bool, only_visible: bool, json: &HSTRING) {
        if studio && (!only_visible || self.studio_page.is_shown()) {
            self.studio_page.send(json);
        }
        if let Some(h) = self.hud.get()
            && hud
            && (!only_visible || h.visible.get())
        {
            h.page.send(json);
        }
    }

    /* ---- Tray ---- */

    pub fn tray_init(&self, tip: &str) {
        let mut tray = self.tray.borrow_mut();
        if tray.is_none() {
            *tray = Some(Tray::new(self.root, tip));
        }
    }

    pub fn tray_set(&self, state: i32, tip: &str) {
        if let Some(tray) = &mut *self.tray.borrow_mut() {
            tray.set(state, tip);
        }
    }

    /// Another colour, size or screen.
    fn look_again(self: &Rc<Self>) {
        LOOK_AGAIN.store(false, Ordering::Release);
        if let Some(tray) = &mut *self.tray.borrow_mut() {
            tray.redraw();
        }
        if SCREEN_CHANGED.swap(false, Ordering::AcqRel)
            && let Some(hud) = self.hud.get().filter(|h| h.visible.get())
        {
            hud.place_now();
        }
    }

    fn tray_menu(&self) {
        let before = LAST_FRONT.load(Ordering::Acquire);
        let cmd = tray::menu(self.root);
        if cmd != crate::LEDE_TRAY_CMD_OPEN_STUDIO && before != 0 {
            // The text belongs into the window where the person was
            let _ = unsafe { SetForegroundWindow(HWND(before as *mut _)) };
        }
        if cmd != 0 {
            self.push_command(cmd);
        }
    }

    /* ---- The end ---- */

    fn close(&self) {
        if self.studio.get().is_some() {
            self.remember_place();
            self.save();
        }
        self.tray.take();
        if let Some(hud) = self.hud.get() {
            unsafe {
                let _ = ShowWindow(hud.window, SW_HIDE);
                hud.composition.take();
                hud.page.close();
                let _ = DestroyWindow(hud.window);
            }
        }
        if let Some(window) = self.studio.take() {
            unsafe {
                let _ = ShowWindow(window, SW_HIDE);
                self.studio_page.close();
                let _ = DestroyWindow(window);
            }
        }
        self.environment.take();
        unsafe {
            let _ = DestroyWindow(self.root);
            PostQuitMessage(0);
        }
    }
}

impl Hud {
    fn new() -> windows::core::Result<Self> {
        unsafe {
            let window = CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOREDIRECTIONBITMAP,
                w!("BloodhushDisplay"), w!("Bloodhush"), WS_POPUP, 0, 0, 1, 1, None, None, Some(instance()), None,
            )?;
            let device: IDCompositionDesktopDevice = DCompositionCreateDevice2(None::<&windows::core::IUnknown>)?;
            let target = device.CreateTargetForHwnd(window, true)?;
            let visual = device.CreateVisual()?;
            target.SetRoot(&visual)?;
            device.Commit()?;
            Ok(Self {
                window,
                page: Page::new(Kind::Hud),
                composition: RefCell::new(None),
                _device: device,
                _target: target,
                visual,
                anchor: Cell::new(0),
                ask: Cell::new((-1, -1, 368, 48)),
                place: Cell::default(),
                scale: Cell::new(1.0),
                visible: Cell::new(false),
                turn: Cell::new(0),
                pointer_inside: Cell::new(false),
            })
        }
    }

    /// Zero and less mean: as before.
    fn keep(&self, ask: (i32, i32, i32, i32)) {
        let old = self.ask.get();
        self.ask.set((ask.0, ask.1, if ask.2 > 0 { ask.2 } else { old.2 }, if ask.3 > 0 { ask.3 } else { old.3 }));
    }

    fn place_now(&self) {
        let (screen, work, scale) = monitor_at_pointer();
        let at = hud_place(self.anchor.get(), self.ask.get(), screen, work, scale);
        self.scale.set(scale);
        self.place.set(at);
        unsafe {
            let _ = SetWindowPos(self.window, Some(HWND_TOPMOST), at.x, at.y, at.w, at.h, SWP_NOACTIVATE | SWP_NOOWNERZORDER);
            let _ = self.visual.SetOffsetX2(at.shift as f32);
            if let Some(c) = self.page.controller() {
                if let Ok(c) = c.cast::<ICoreWebView2Controller3>() {
                    let _ = c.SetRasterizationScale(scale);
                }
                let _ = c.SetBounds(RECT { left: 0, top: 0, right: at.page_w, bottom: at.page_h });
            }
            let _ = self._device.Commit();
        }
        self.tell_size();
    }

    /// The page draws the notch by these. No screen here has a real one.
    fn tell_size(&self) {
        let (anchor, (_, _, w, h)) = (self.anchor.get(), self.ask.get());
        self.page.run(&format!(
            "(function(){{var d=document.documentElement;\
             window.__LEDE_NOTCH__={{hasNotch:false,width:0,height:0,anchor:{anchor}}};\
             if(d){{d.style.setProperty('--bloodhush-notch-width','200px');d.style.setProperty('--bloodhush-notch-height','32px');\
             d.setAttribute('data-has-notch','false');d.setAttribute('data-hud-anchor','{anchor}');}}\
             if(window.__HUD_SIZED__)window.__HUD_SIZED__({w},{h});}})();"
        ));
    }

    fn let_clicks_through(&self, through: bool) {
        // Both bits are needed: a window that is not layered still stops the click for other programs
        let bits = (WS_EX_TRANSPARENT | WS_EX_LAYERED).0 as isize;
        unsafe {
            let old = GetWindowLongPtrW(self.window, GWL_EXSTYLE);
            let new = if through { old | bits } else { old & !bits };
            if new != old {
                SetWindowLongPtrW(self.window, GWL_EXSTYLE, new);
                if through {
                    let _ = SetLayeredWindowAttributes(self.window, COLORREF(0), 255, LWA_ALPHA);
                }
            }
        }
    }

    fn set_opacity(&self, opacity: f32) {
        unsafe {
            if let Ok(v) = self.visual.cast::<IDCompositionVisual3>() {
                let _ = v.SetOpacity2(opacity);
            }
            let _ = self._device.Commit();
        }
    }

    /// The hidden page keeps its last picture, which is the text of the dictation before. So the window comes up clear,
    /// and is seen when the page says that the new state is drawn, or after a quarter of a second.
    fn show(&self, root: HWND) {
        if self.visible.replace(true) {
            return;
        }
        let turn = self.turn.get().wrapping_add(1);
        self.turn.set(turn);
        self.set_opacity(0.0);
        self.page.show(true);
        unsafe {
            let _ = ShowWindow(self.window, SW_SHOWNOACTIVATE);
            SetTimer(Some(root), TIMER_REVEAL, 250, None);
        }
        self.page.run(&format!(
            "(window.__HUD_SETTLED__?window.__HUD_SETTLED__():Promise.resolve())\
             .finally(()=>chrome.webview.postMessage('\\u0001settled:{turn}'))"
        ));
    }

    fn reveal(&self) {
        if self.visible.get() {
            self.set_opacity(1.0);
        }
    }

    fn hide(&self, root: HWND) {
        self.pointer_left();
        self.visible.set(false);
        self.turn.set(self.turn.get().wrapping_add(1));
        unsafe {
            let _ = KillTimer(Some(root), TIMER_REVEAL);
            let _ = ShowWindow(self.window, SW_HIDE);
        }
        self.page.show(false);
    }

    fn pointer_left(&self) {
        if self.pointer_inside.replace(false)
            && let Some(c) = &*self.composition.borrow()
        {
            let none = COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE;
            let _ = unsafe { c.SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE, none, 0, POINT::default()) };
        }
    }

    fn mouse(&self, msg: u32, wparam: WPARAM, lparam: LPARAM) {
        let Some(c) = self.composition.borrow().clone() else { return };
        let mut at = POINT { x: i32::from(lparam.0 as i16), y: i32::from((lparam.0 >> 16) as i16) };
        let mut data = 0;
        unsafe {
            if msg == WM_MOUSEWHEEL || msg == WM_MOUSEHWHEEL {
                data = i32::from((wparam.0 >> 16) as i16) as u32;
                let _ = ScreenToClient(self.window, &mut at);
            }
            at.x -= self.place.get().shift;
            if !self.pointer_inside.replace(true) {
                let mut track = TRACKMOUSEEVENT {
                    cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE,
                    hwndTrack: self.window,
                    dwHoverTime: 0,
                };
                let _ = TrackMouseEvent(&mut track);
            }
            match msg {
                WM_LBUTTONDOWN => {
                    SetCapture(self.window);
                }
                WM_LBUTTONUP => {
                    let _ = ReleaseCapture();
                }
                _ => {}
            }
            // WebView2 uses the numbers of the window messages
            let keys = COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS((wparam.0 & 0xFFFF) as i32);
            let _ = c.SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND(msg as i32), keys, data, at);
        }
    }
}

/* ---- Window procedures ---- */

unsafe extern "system" fn root_proc(window: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    thread_local! {
        static NEW_EXPLORER: u32 = unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) };
    }
    match msg {
        RUN_JOBS => {
            run_jobs();
            return LRESULT(0);
        }
        tray::TRAY_MESSAGE => {
            match (lparam.0 & 0xFFFF) as u32 {
                // NIN_SELECT and NIN_KEYSELECT: a click, or Enter
                WM_USER | 0x401 => {
                    with_ui(|ui| ui.show_studio(true));
                }
                WM_CONTEXTMENU => {
                    with_ui(|ui| ui.tray_menu());
                }
                _ => {}
            }
            return LRESULT(0);
        }
        WM_TIMER if wparam.0 == TIMER_OPEN => {
            with_ui(|ui| ui.uncover_studio());
            return LRESULT(0);
        }
        WM_TIMER if wparam.0 == TIMER_REVEAL => {
            let _ = unsafe { KillTimer(Some(window), TIMER_REVEAL) };
            with_ui(|ui| ui.hud.get().map(Hud::reveal));
            return LRESULT(0);
        }
        WM_WTSSESSION_CHANGE => {
            match wparam.0 as u32 {
                WTS_SESSION_LOCK => {
                    keys::set_locked(true);
                    with_ui(|ui| ui.push_command(LEDE_TRAY_CMD_LOCKED));
                }
                WTS_SESSION_UNLOCK => keys::set_locked(false),
                _ => {}
            }
            keys::hook_again();
        }
        WM_POWERBROADCAST if wparam.0 as u32 == PBT_APMRESUMEAUTOMATIC => keys::hook_again(),
        // Explorer can send the next news while it is told about the icon, so this only leaves a note
        WM_SETTINGCHANGE | WM_DPICHANGED | WM_DISPLAYCHANGE => {
            SCREEN_CHANGED.fetch_or(msg != WM_SETTINGCHANGE, Ordering::AcqRel);
            if !LOOK_AGAIN.swap(true, Ordering::AcqRel) {
                post(Ui::look_again);
            }
        }
        // The main thread may wait for a file dialog. It is closed now, because in the next message this thread waits itself.
        WM_QUERYENDSESSION => shell::cancel_dialog(),
        WM_ENDSESSION if wparam.0 != 0 => {
            // Windows ends the process when this returns. A running dictation is saved by the main thread.
            with_ui(|ui| ui.push_command(LEDE_TRAY_CMD_END));
            wait_until_saved();
            return LRESULT(0);
        }
        _ if msg == NEW_EXPLORER.with(|m| *m) => {
            post(|ui| {
                if let Some(tray) = &mut *ui.tray.borrow_mut() {
                    tray.add();
                }
            });
            return LRESULT(0);
        }
        _ => {}
    }
    unsafe { DefWindowProcW(window, msg, wparam, lparam) }
}

unsafe extern "system" fn studio_proc(window: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_CLOSE => {
                with_ui(|ui| ui.hide_to_tray());
                return LRESULT(0);
            }
            WM_ERASEBKGND => {
                let look = with_ui(|ui| ui.remembered.borrow().look).unwrap_or_else(Look::of_windows);
                let mut r = RECT::default();
                let _ = GetClientRect(window, &mut r);
                let brush = CreateSolidBrush(look.colorref());
                FillRect(HDC(wparam.0 as *mut _), &r, brush);
                let _ = DeleteObject(brush.into());
                return LRESULT(1);
            }
            WM_PAINT => {
                with_ui(|ui| {
                    if !ui.drawn.get() {
                        let mut p = PAINTSTRUCT::default();
                        ui.paint_waiting(window, BeginPaint(window, &mut p));
                        let _ = EndPaint(window, &p);
                    }
                });
            }
            WM_SIZE => {
                with_ui(|ui| {
                    ui.studio_page.show(wparam.0 as u32 != SIZE_MINIMIZED && IsWindowVisible(window).as_bool());
                    ui.place_studio_page();
                    if !ui.drawn.get() {
                        let _ = InvalidateRect(Some(window), None, true);
                    }
                });
            }
            WM_SHOWWINDOW => {
                with_ui(|ui| ui.studio_page.show(wparam.0 != 0));
            }
            WM_MOVE => {
                with_ui(|ui| ui.studio_page.controller().map(|c| c.NotifyParentWindowPositionChanged()));
            }
            WM_EXITSIZEMOVE => {
                with_ui(|ui| {
                    ui.remember_place();
                    ui.save();
                });
            }
            WM_SETFOCUS => {
                with_ui(|ui| ui.studio_page.take_focus());
                return LRESULT(0);
            }
            WM_GETMINMAXINFO => {
                let info = &mut *(lparam.0 as *mut MINMAXINFO);
                let dpi = dpi_of(window) as i32;
                info.ptMinTrackSize = POINT { x: SMALLEST.0 * dpi / 96, y: SMALLEST.1 * dpi / 96 };
                return LRESULT(0);
            }
            WM_DPICHANGED => {
                let r = &*(lparam.0 as *const RECT);
                let _ = SetWindowPos(window, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
                return LRESULT(0);
            }
            _ => {}
        }
        DefWindowProcW(window, msg, wparam, lparam)
    }
}

unsafe extern "system" fn hud_proc(window: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_MOUSEMOVE | WM_LBUTTONDOWN | WM_LBUTTONUP | WM_LBUTTONDBLCLK | WM_RBUTTONDOWN | WM_RBUTTONUP | WM_MOUSEWHEEL
        | WM_MOUSEHWHEEL => {
            with_ui(|ui| ui.hud.get().map(|h| h.mouse(msg, wparam, lparam)));
            return LRESULT(0);
        }
        WM_MOUSELEAVE => {
            with_ui(|ui| ui.hud.get().map(Hud::pointer_left));
            return LRESULT(0);
        }
        WM_SETCURSOR => {
            let set = with_ui(|ui| {
                let c = ui.hud.get()?.composition.borrow().clone()?;
                let mut cursor = HCURSOR::default();
                unsafe {
                    c.Cursor(&mut cursor).ok()?;
                    SetCursor(Some(cursor));
                }
                Some(())
            });
            if set.flatten().is_some() {
                return LRESULT(1);
            }
        }
        // The size is set in points for the monitor it stands on
        WM_DPICHANGED => return LRESULT(0),
        _ => {}
    }
    unsafe { DefWindowProcW(window, msg, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: RECT = RECT { left: 0, top: 0, right: 1920, bottom: 1080 };
    const WORK: RECT = RECT { left: 0, top: 0, right: 1920, bottom: 1032 };

    #[test]
    fn the_display_never_gets_the_focus() {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetActiveWindow, GetFocus, SetActiveWindow, SetFocus};
        unsafe {
            let window = |style| {
                CreateWindowExW(style, w!("STATIC"), w!(""), WS_POPUP, 0, 0, 1, 1, None, None, Some(instance()), None).unwrap()
            };
            let (studio, display) = (window(WS_EX_TOOLWINDOW), window(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE));
            let _ = SetActiveWindow(studio);
            let _ = SetFocus(Some(display));
            assert_eq!(GetActiveWindow(), display, "without the guard it does");
            let _ = SetActiveWindow(studio);
            let hook = SetWindowsHookExW(WH_CBT, Some(keep_focus_away), None, GetCurrentThreadId()).unwrap();
            let _ = SetFocus(Some(display));
            let _ = SetActiveWindow(display);
            assert_eq!((GetActiveWindow(), GetFocus()), (studio, studio));
            let _ = UnhookWindowsHookEx(hook);
            let _ = DestroyWindow(display);
            let _ = DestroyWindow(studio);
        }
    }

    #[test]
    fn the_display_stands_where_it_does_on_the_mac() {
        let at = hud_place(0, (0, 0, 560, 140), SCREEN, WORK, 1.0);
        assert_eq!((at.x, at.y, at.w, at.h), (680, 1032 - 140 - 28, 560, 140));
        let at = hud_place(ANCHOR_END, (-1, -1, 140, 140), SCREEN, WORK, 1.0);
        assert_eq!((at.x, at.y), (1920 - 140 - 24, 1032 - 140 - 24));
        let at = hud_place(ANCHOR_SIDE, (-1, -1, 496, 248), SCREEN, WORK, 1.0);
        assert_eq!((at.x, at.y), (1920 - 496 - 18, (1032 - 248) / 2));
    }

    #[test]
    fn at_the_top_edge_the_page_keeps_its_size_in_a_small_window() {
        let at = hud_place(ANCHOR_NOTCH, (-1, -1, 200, 32), SCREEN, WORK, 1.5);
        assert_eq!((at.x, at.y, at.w, at.h), (810, 0, 300, 48));
        assert_eq!((at.page_w, at.page_h, at.shift), (840, 270, -270));
    }

    #[test]
    fn a_second_screen_has_its_own_corner_and_scale() {
        let left = RECT { left: -2560, top: -200, right: 0, bottom: 1240 };
        let at = hud_place(0, (-1, -1, 560, 140), left, left, 2.0);
        assert_eq!((at.x, at.y, at.w), (-1840, 1240 - 280 - 56, 1120));
        let at = hud_place(0, (10, 20, 560, 140), left, left, 2.0);
        assert_eq!((at.x, at.y), (-2540, -160));
    }

    #[test]
    fn a_window_from_a_larger_screen_is_fitted_into_this_one() {
        let work = RECT { left: 0, top: 0, right: 1280, bottom: 752 };
        let r = |left, top, right, bottom| RECT { left, top, right, bottom };
        assert_eq!(fit(r(240, 106, 1360, 846), work), r(160, 12, 1280, 752));
        assert_eq!(fit(r(-900, 10, 900, 1400), work), r(0, 0, 1280, 752));
        assert_eq!(fit(r(10, 20, 900, 700), work), r(10, 20, 900, 700));
        // Far from every screen that there is
        let back = still_on_screen(r(30000, 30000, 30800, 30600));
        assert!(back.left < 30000 && back.top < 30000, "{back:?}");
    }

    #[test]
    fn place_and_colour_survive_a_restart_and_a_damaged_file_does_no_harm() {
        let was = Remembered {
            place: Some((RECT { left: -900, top: 10, right: 220, bottom: 750 }, true)),
            look: Look { theme: 0, color: [250, 249, 245] },
            told_tray: true,
        };
        assert_eq!(Remembered::parse(&was.text()), was);
        for bad in ["", "1 2 3", "0 0 5 5 0 1 10 10 10 0", "x y"] {
            assert_eq!(Remembered::parse(bad).place, None, "{bad}");
        }
    }

    #[test]
    fn the_title_bar_takes_the_colour_of_the_page() {
        assert_eq!(Look::parse("dark:rgb(10, 10, 10)"), Some(Look { theme: 1, color: [10, 10, 10] }));
        assert_eq!(Look::parse("light:rgba(0, 0, 0, 0)"), None);
        assert_eq!(Look::parse("light:rgb(250, 249, 245)").map(Look::is_dark), Some(false));
    }
}
