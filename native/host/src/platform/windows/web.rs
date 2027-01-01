//! The pages inside WebView2: the files of the `ui` folder under `bloodhush://app/`, and the bridge to them.

use std::cell::{Cell, RefCell};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::{Duration, Instant};

use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    AddScriptToExecuteOnDocumentCreatedCompletedHandler, CoreWebView2CustomSchemeRegistration,
    CoreWebView2EnvironmentOptions, ExecuteScriptCompletedHandler, NavigationStartingEventHandler,
    NewWindowRequestedEventHandler, ProcessFailedEventHandler, WebMessageReceivedEventHandler,
    WebResourceRequestedEventHandler, take_pwstr,
};
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows::core::{HSTRING, Interface, PCWSTR, PWSTR, Result};

use super::ui::Ui;

const SCHEME: &str = "bloodhush";
const ORIGIN: &str = "bloodhush://app/";

/// The same headers as on the Mac (`kLedeCspHeader` in `objc/macos_ui.m`).
const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; \
                   connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/// Messages of the script below to this file start with this, all others go to Blood.
const PRIVATE: char = '\u{1}';

/// Runs before the page. Words to the page come as web messages, and go to the function that the page defines.
const COMMON_SCRIPT: &str = r"
window.__LEDE_ON_MESSAGE__ ||= function () {};
// The page starts in the theme it had last, before it has read the settings
const dress = () => {
  const d = document.documentElement;
  if (d) Object.assign(d.dataset, { nativePlatform: 'windows', theme: '@THEME@' });
  return d;
};
dress() || new MutationObserver((_, o) => dress() && o.disconnect()).observe(document, { childList: true });
chrome.webview.addEventListener('message', (e) => window.__LEDE_ON_MESSAGE__(e.data));
// The menu of the browser (Reload, Print) has no place in an app. In a text field it stays.
addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (!(t instanceof Element && t.closest('input, textarea, [contenteditable]')) && !String(getSelection())) e.preventDefault();
});
";

/// Tells the colour of the page for the title bar, and the real path of dropped recordings.
const STUDIO_SCRIPT: &str = r"
(() => {
  const tell = () => {
    const d = document.documentElement;
    if (d) chrome.webview.postMessage('\u0001look:' + d.dataset.theme + ':' + getComputedStyle(document.body || d).backgroundColor);
  };
  // Drawn is the page when it knows its settings and two frames have passed
  let told = false;
  const drawn = () => {
    if (!told) requestAnimationFrame(() => requestAnimationFrame(() => chrome.webview.postMessage('\u0001drawn')));
    told = true;
  };
  addEventListener('DOMContentLoaded', () => {
    // The page has asked for its settings by now, so the next word to it is the answer
    chrome.webview.addEventListener('message', drawn, { once: true });
    setTimeout(drawn, 1000);
    new MutationObserver(tell).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    tell();
  });
  const exts = new Set('@EXTS@'.split(','));
  const zone = (on) => document.getElementById('file-dropzone')?.classList.toggle('is-dragover', on);
  const withFiles = (e) => e.dataTransfer?.types.includes('Files');
  for (const type of ['dragenter', 'dragover']) addEventListener(type, (e) => {
    if (!withFiles(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.dataTransfer.dropEffect = 'copy';
    zone(true);
  }, true);
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) zone(false); }, true);
  addEventListener('drop', (e) => {
    if (!withFiles(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    zone(false);
    const all = [...e.dataTransfer.files];
    const files = all.filter((f) => exts.has(f.name.split('.').pop().toLowerCase()));
    if (files.length) chrome.webview.postMessageWithAdditionalObjects('\u0001drop', files);
    // The page says that it cannot read the others: their names are enough for that
    const paths = all.filter((f) => !files.includes(f)).map((f) => f.name);
    if (paths.length) dispatchEvent(new CustomEvent('bloodhush-native-file-drop', { detail: { paths } }));
  }, true);
})();
";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Studio,
    Hud,
}

impl Kind {
    fn file(self) -> &'static str {
        match self {
            Kind::Studio => "index.html",
            Kind::Hud => "hud.html",
        }
    }
}

/// One page. It is empty until WebView2 has made its controller, which takes longer than everything else at the start.
pub struct Page {
    pub kind: Kind,
    pub controller: RefCell<Option<ICoreWebView2Controller>>,
    pub web: RefCell<Option<ICoreWebView2>>,
    shown: Cell<bool>,
    reloads: RefCell<Vec<Instant>>,
    /// It died too often and was left alone. Opening the window again is a new try.
    gave_up: Cell<bool>,
}

impl Page {
    pub fn new(kind: Kind) -> Self {
        Self {
            kind,
            controller: RefCell::new(None),
            web: RefCell::new(None),
            shown: Cell::new(false),
            reloads: RefCell::new(Vec::new()),
            gave_up: Cell::new(false),
        }
    }

    pub fn controller(&self) -> Option<ICoreWebView2Controller> {
        self.controller.borrow().clone()
    }

    pub fn web(&self) -> Option<ICoreWebView2> {
        self.web.borrow().clone()
    }

    /// A hidden page draws nothing and its timers sleep.
    pub fn show(&self, shown: bool) {
        self.shown.set(shown);
        if let Some(c) = self.controller() {
            let _ = unsafe { c.SetIsVisible(shown) };
        }
    }

    pub fn is_shown(&self) -> bool {
        self.shown.get()
    }

    pub fn send(&self, json: &HSTRING) {
        if let Some(web) = self.web() {
            let _ = unsafe { web.PostWebMessageAsJson(json) };
        }
    }

    pub fn run(&self, script: &str) {
        if let Some(web) = self.web() {
            let done = ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(())));
            let _ = unsafe { web.ExecuteScript(&HSTRING::from(script), &done) };
        }
    }

    /// The keys go to the page, and there to what the page itself has chosen.
    pub fn take_focus(&self) {
        if let Some(c) = self.controller() {
            let _ = unsafe { c.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) };
        }
    }

    pub fn close(&self) {
        self.web.take();
        if let Some(c) = self.controller.take() {
            let _ = unsafe { c.Close() };
        }
    }

    /// At most three in ten seconds: a page that dies at once must not burn the processor.
    fn may_reload(&self) -> bool {
        let mut times = self.reloads.borrow_mut();
        times.retain(|t| t.elapsed() < Duration::from_secs(10));
        let may = times.len() < 3;
        if may {
            times.push(Instant::now());
        }
        self.gave_up.set(!may);
        may
    }

    /// Says once that the page was given up, and lets it start again.
    pub fn was_given_up(&self) -> bool {
        self.reloads.borrow_mut().clear();
        self.gave_up.take()
    }
}

/// The file behind an address, when it lies inside the folder of the pages.
fn file_for(root: &Path, uri: &str) -> Option<PathBuf> {
    let path = uri.strip_prefix(ORIGIN)?.split(['?', '#']).next()?;
    let mut bytes = Vec::with_capacity(path.len());
    let mut it = path.bytes();
    while let Some(b) = it.next() {
        if b == b'%' {
            let hex = [it.next()?, it.next()?];
            bytes.push(u8::from_str_radix(std::str::from_utf8(&hex).ok()?, 16).ok()?);
        } else {
            bytes.push(b);
        }
    }
    let path = String::from_utf8(bytes).ok()?;
    let path = path.trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    // A backslash or a colon (drives, streams) never stands in an address of ours
    if path.starts_with('~') || path.contains(['\\', ':', '\0']) {
        return None;
    }
    let full = root.join(path).canonicalize().ok()?;
    (full.starts_with(root) && full.is_file()).then_some(full)
}

fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn answer(env: &ICoreWebView2Environment, root: Option<&Path>, uri: &str) -> Result<ICoreWebView2WebResourceResponse> {
    let found = root.and_then(|r| file_for(r, uri)).and_then(|p| Some((mime(&p), std::fs::read(&p).ok()?)));
    let (code, reason, mime, body) = match found {
        Some((mime, body)) => (200, "OK", mime, body),
        None => (404, "Not Found", "text/plain; charset=utf-8", b"Not Found".to_vec()),
    };
    let headers = format!(
        "Content-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nContent-Security-Policy: {CSP}\r\n\
         X-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY",
        body.len()
    );
    unsafe {
        let stream = SHCreateMemStream(Some(&body));
        env.CreateWebResourceResponse(stream.as_ref(), code, &HSTRING::from(reason), &HSTRING::from(headers))
    }
}

pub fn options() -> ICoreWebView2EnvironmentOptions {
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        let scheme = CoreWebView2CustomSchemeRegistration::new(SCHEME.to_owned());
        scheme.set_treat_as_secure(true);
        scheme.set_has_authority_component(true);
        options.set_scheme_registrations(vec![Some(scheme.into())]);
        // As in the apps of Windows 11: thin, and over the page
        options.set_scroll_bar_style(COREWEBVIEW2_SCROLLBAR_STYLE_FLUENT_OVERLAY);
        // A crash report would leave the computer
        options.set_is_custom_crash_reporting_enabled(true);
        // The pages come from this program: nothing to look up, to translate or to sync
        options.set_additional_browser_arguments(
            "--disable-background-networking --disable-component-update --disable-domain-reliability --disable-sync \
             --no-first-run --disable-features=msSmartScreenProtection,Translate,msEdgeShopping"
                .to_owned(),
        );
    }
    options.into()
}

fn text(read: impl FnOnce(*mut PWSTR) -> Result<()>) -> Result<String> {
    let mut p = PWSTR::null();
    read(&mut p)?;
    Ok(take_pwstr(p))
}

/// The paths of files that were dropped on the page.
fn dropped(args: &ICoreWebView2WebMessageReceivedEventArgs) -> Result<Vec<String>> {
    let objects = unsafe { args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects()? };
    let mut count = 0;
    unsafe { objects.Count(&mut count)? };
    (0..count)
        .map(|i| {
            let file: ICoreWebView2File = unsafe { objects.GetValueAtIndex(i)? }.cast()?;
            text(|p| unsafe { file.Path(p) })
        })
        .collect()
}

fn quiet_settings(web: &ICoreWebView2) -> Result<()> {
    unsafe {
        let s = web.Settings()?;
        s.SetAreDevToolsEnabled(cfg!(debug_assertions) || std::env::var_os("BLOODHUSH_DEVTOOLS").is_some())?;
        s.SetIsStatusBarEnabled(false)?;
        s.SetIsZoomControlEnabled(false)?;
        s.SetIsBuiltInErrorPageEnabled(false)?;
        if let Ok(s) = s.cast::<ICoreWebView2Settings3>() {
            // F5, Ctrl+P and the like. Copy, paste and undo stay.
            s.SetAreBrowserAcceleratorKeysEnabled(false)?;
        }
        if let Ok(s) = s.cast::<ICoreWebView2Settings4>() {
            s.SetIsGeneralAutofillEnabled(false)?;
            s.SetIsPasswordAutosaveEnabled(false)?;
        }
        if let Ok(s) = s.cast::<ICoreWebView2Settings5>() {
            s.SetIsPinchZoomEnabled(false)?;
        }
        if let Ok(s) = s.cast::<ICoreWebView2Settings6>() {
            s.SetIsSwipeNavigationEnabled(false)?;
        }
        if let Ok(s) = s.cast::<ICoreWebView2Settings8>() {
            s.SetIsReputationCheckingRequired(false)?;
        }
    }
    Ok(())
}

/// Connects a new controller with its page and loads it.
pub fn attach(ui: &Rc<Ui>, page: &Page, controller: ICoreWebView2Controller, env: &ICoreWebView2Environment) -> Result<()> {
    let kind = page.kind;
    unsafe {
        let web = controller.CoreWebView2()?;
        quiet_settings(&web)?;
        let mut token = 0;

        web.AddWebResourceRequestedFilter(&HSTRING::from(format!("{ORIGIN}*")), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?;
        let (files, maker) = (ui.pages_root.clone(), env.clone());
        web.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let request = args.Request()?;
                let uri = text(|p| request.Uri(p))?;
                args.SetResponse(&answer(&maker, files.as_deref(), &uri)?)
            })),
            &mut token,
        )?;

        let weak = Rc::downgrade(ui);
        web.add_WebMessageReceived(
            &WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                let (Some(ui), Some(args)) = (weak.upgrade(), args) else { return Ok(()) };
                let from = text(|p| args.Source(p))?;
                if !from.starts_with(ORIGIN) {
                    return Ok(());
                }
                let message = text(|p| args.TryGetWebMessageAsString(p))?;
                match message.strip_prefix(PRIVATE) {
                    None => ui.from_page(&message),
                    Some("drop") => ui.dropped(&dropped(&args)?),
                    Some(word) => ui.private_word(kind, word),
                }
                Ok(())
            })),
            &mut token,
        )?;

        // The window shows its own pages and nothing else
        web.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(|_, args| {
                let Some(args) = args else { return Ok(()) };
                let uri = text(|p| args.Uri(p))?;
                if !uri.starts_with(ORIGIN) { args.SetCancel(true) } else { Ok(()) }
            })),
            &mut token,
        )?;
        web.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(|_, args| match args {
                Some(args) => args.SetHandled(true),
                None => Ok(()),
            })),
            &mut token,
        )?;

        let weak = Rc::downgrade(ui);
        web.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let (Some(ui), Some(args)) = (weak.upgrade(), args) else { return Ok(()) };
                let mut what = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                args.ProcessFailedKind(&mut what)?;
                ui.process_failed(kind, what);
                Ok(())
            })),
            &mut token,
        )?;

        let mut script = COMMON_SCRIPT.replace("@THEME@", ui.theme());
        if kind == Kind::Studio {
            let exts = std::ffi::CStr::from_ptr(crate::media::lede_internal_supported_media_exts_csv());
            script.push_str(&STUDIO_SCRIPT.replace("@EXTS@", exts.to_str().unwrap_or("wav")));
        }
        web.AddScriptToExecuteOnDocumentCreated(
            &HSTRING::from(script),
            &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(|_, _| Ok(()))),
        )?;

        controller.SetIsVisible(page.is_shown())?;
        page.controller.replace(Some(controller));
        page.web.replace(Some(web.clone()));
        web.Navigate(&HSTRING::from(format!("{ORIGIN}{}", kind.file())))
    }
}

/// The process that draws a page is gone. Says whether the page comes back.
pub fn revive(page: &Page) -> bool {
    page.may_reload() && page.web().is_some_and(|web| unsafe { web.Reload() }.is_ok())
}

pub fn may_start_again(page: &Page) -> bool {
    page.may_reload()
}

/// The version of WebView2 on this computer, if there is one.
pub fn runtime_version() -> Option<String> {
    text(|p| unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), p) }).ok().filter(|v| !v.is_empty())
}

pub fn create_environment(
    folder: &Path,
    done: impl FnOnce(Result<ICoreWebView2Environment>) + 'static,
) -> Result<()> {
    let handler = webview2_com::CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |rc, env| {
        done(rc.and_then(|()| env.ok_or_else(windows::core::Error::empty)));
        Ok(())
    }));
    let folder = HSTRING::from(folder);
    unsafe { CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &folder, &options(), &handler) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_of_the_pages_are_served() {
        let root = std::env::temp_dir().join(format!("bloodhush-pages-{}", std::process::id()));
        std::fs::create_dir_all(root.join("ui/js")).unwrap();
        std::fs::write(root.join("ui/index.html"), "x").unwrap();
        std::fs::write(root.join("ui/js/a b.js"), "x").unwrap();
        std::fs::write(root.join("secret.txt"), "x").unwrap();
        let ui = root.join("ui").canonicalize().unwrap();
        let name = |uri: &str| file_for(&ui, uri).map(|p| p.file_name().unwrap().to_string_lossy().into_owned());
        assert_eq!(name("bloodhush://app/").as_deref(), Some("index.html"));
        assert_eq!(name("bloodhush://app/index.html?sample#x").as_deref(), Some("index.html"));
        assert_eq!(name("bloodhush://app/js/a%20b.js").as_deref(), Some("a b.js"));
        for bad in [
            "bloodhush://app/../secret.txt",
            "bloodhush://app/%2e%2e/secret.txt",
            "bloodhush://app/..%5csecret.txt",
            "bloodhush://app/index.html::$DATA",
            "bloodhush://app/C:/Windows/win.ini",
            "bloodhush://app/js",
            "bloodhush://app/%zz",
            "https://app/index.html",
        ] {
            assert_eq!(name(bad), None, "{bad}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_page_that_keeps_dying_is_left_alone() {
        let page = Page::new(Kind::Studio);
        assert_eq!([(); 4].map(|()| page.may_reload()), [true, true, true, false]);
    }
}
