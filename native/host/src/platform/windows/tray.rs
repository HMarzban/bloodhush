//! The mark beside the clock. It says who it is, and its line turns red while the app listens.

use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateBitmap, CreateDIBSection, DIB_RGB_COLORS, DeleteObject,
};
use windows::Win32::UI::HiDpi::GetSystemMetricsForDpi;
use windows::Win32::UI::Shell::{
    NIF_ICON, NIF_INFO, NIF_MESSAGE, NIF_SHOWTIP, NIF_TIP, NIIF_NONE, NIM_ADD, NIM_DELETE, NIM_MODIFY, NIM_SETVERSION,
    NOTIFYICON_VERSION_4, NOTIFYICONDATAW, Shell_NotifyIconW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreateIconIndirect, CreatePopupMenu, DestroyIcon, DestroyMenu, GetCursorPos, HICON, ICONINFO, MF_SEPARATOR,
    MF_STRING, SM_CXSMICON, SetForegroundWindow, SetMenuDefaultItem, TPM_BOTTOMALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON,
    TrackPopupMenuEx,
};
use windows::core::{HSTRING, w};

use crate::{
    LEDE_TRAY_CMD_OPEN_STUDIO, LEDE_TRAY_CMD_QUIT, LEDE_TRAY_CMD_TOGGLE_DICTATION, LEDE_TRAY_CMD_TOGGLE_HUD,
};

/// The message that the icon sends to the root window.
pub const TRAY_MESSAGE: u32 = windows::Win32::UI::WindowsAndMessaging::WM_APP + 2;

const LISTENING: i32 = 1;
const PROCESSING: i32 = 2;
const MEETING: i32 = 3;
const ERROR: i32 = 4;

type Cell = (u8, u8, u8, u8);
/// The Bloodhush mark on its grid of 16: left, top, width, height.
const BODY: [Cell; 5] = [(2, 2, 2, 10), (5, 4, 2, 7), (7, 9, 5, 2), (8, 2, 2, 6), (10, 6, 4, 2)];
const LINE: [Cell; 1] = [(2, 12, 12, 2)];
/// Three dots while it writes
const DOTS: [Cell; 3] = [(2, 12, 2, 2), (7, 12, 2, 2), (12, 12, 2, 2)];

/// How much of a pixel the cells cover, 0 to 1. Sizes such as 20 and 24 fall between the grid lines.
fn cover(cells: &[Cell], x: usize, y: usize, size: usize) -> f32 {
    let step = 16.0 / size as f32;
    let overlap = |from: u8, len: u8, at: usize| {
        let (a, b) = (at as f32 * step, (at + 1) as f32 * step);
        ((b.min(f32::from(from + len)) - a.max(f32::from(from))) / step).max(0.0)
    };
    cells.iter().map(|&(l, t, w, h)| overlap(l, w, x) * overlap(t, h, y)).sum::<f32>().min(1.0)
}

/// ARGB pixels, top row first, colours multiplied by their alpha.
fn pixels(size: usize, state: i32, dark_taskbar: bool) -> Vec<u32> {
    let ink: [f32; 3] = if dark_taskbar { [255.0; 3] } else { [0.0; 3] };
    let (line, color): (&[Cell], [f32; 3]) = match state {
        LISTENING | MEETING => (&LINE, [255.0, 69.0, 58.0]),
        PROCESSING => (&DOTS, ink),
        ERROR => (&LINE, [255.0, 159.0, 10.0]),
        _ => (&LINE, ink),
    };
    let mut out = Vec::with_capacity(size * size);
    for y in 0..size {
        for x in 0..size {
            let (body, under) = (cover(&BODY, x, y, size), cover(line, x, y, size));
            let alpha = (body + under).min(1.0);
            let channel = |i: usize| (ink[i] * body + color[i] * (alpha - body)).round() as u32;
            out.push(((alpha * 255.0).round() as u32) << 24 | channel(0) << 16 | channel(1) << 8 | channel(2));
        }
    }
    out
}

fn icon(size: usize, state: i32, dark_taskbar: bool) -> Option<HICON> {
    unsafe {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size as i32,
                biHeight: -(size as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let color = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let pixels = pixels(size, state, dark_taskbar);
        std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits as *mut u32, pixels.len());
        let mask = CreateBitmap(size as i32, size as i32, 1, 1, None);
        let made = CreateIconIndirect(&ICONINFO { fIcon: true.into(), xHotspot: 0, yHotspot: 0, hbmMask: mask, hbmColor: color });
        let _ = DeleteObject(mask.into());
        let _ = DeleteObject(color.into());
        made.ok()
    }
}

pub struct Tray {
    root: HWND,
    state: i32,
    tip: String,
    icon: Option<HICON>,
}

impl Tray {
    pub fn new(root: HWND, tip: &str) -> Self {
        let mut tray = Self { root, state: 0, tip: tip.to_owned(), icon: None };
        tray.add();
        tray
    }

    fn data(&self) -> NOTIFYICONDATAW {
        NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: self.root, uID: 1, ..Default::default() }
    }

    fn full(&mut self) -> NOTIFYICONDATAW {
        let size = unsafe { GetSystemMetricsForDpi(SM_CXSMICON, super::ui::dpi_of(self.root)) }.clamp(16, 64) as usize;
        let light = super::shell::reg_number(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "SystemUsesLightTheme") == Some(1);
        let fresh = icon(size, self.state, !light);
        let mut data = self.data();
        data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
        data.uCallbackMessage = TRAY_MESSAGE;
        data.hIcon = fresh.unwrap_or_default();
        fill(&mut data.szTip, &self.tip);
        if let Some(old) = std::mem::replace(&mut self.icon, fresh) {
            let _ = unsafe { DestroyIcon(old) };
        }
        data
    }

    /// Also when Explorer has started anew: it forgets every icon.
    pub fn add(&mut self) {
        let mut data = self.full();
        unsafe {
            if !Shell_NotifyIconW(NIM_ADD, &data).as_bool() {
                let _ = Shell_NotifyIconW(NIM_MODIFY, &data);
            }
            data.Anonymous.uVersion = NOTIFYICON_VERSION_4;
            let _ = Shell_NotifyIconW(NIM_SETVERSION, &data);
        }
    }

    pub fn redraw(&mut self) {
        let data = self.full();
        if !unsafe { Shell_NotifyIconW(NIM_MODIFY, &data) }.as_bool() {
            self.add();
        }
    }

    pub fn set(&mut self, state: i32, tip: &str) {
        if state != self.state || tip != self.tip {
            self.state = state;
            self.tip = tip.to_owned();
            self.redraw();
        }
    }

    pub fn say(&self, title: &str, text: &str) {
        let mut data = self.data();
        data.uFlags = NIF_INFO;
        data.dwInfoFlags = NIIF_NONE;
        fill(&mut data.szInfoTitle, title);
        fill(&mut data.szInfo, text);
        let _ = unsafe { Shell_NotifyIconW(NIM_MODIFY, &data) };
    }
}

impl Drop for Tray {
    fn drop(&mut self) {
        let _ = unsafe { Shell_NotifyIconW(NIM_DELETE, &self.data()) };
        if let Some(icon) = self.icon.take() {
            let _ = unsafe { DestroyIcon(icon) };
        }
    }
}

fn fill(to: &mut [u16], text: &str) {
    let room = to.len() - 1;
    let wide: Vec<u16> = text.encode_utf16().take(room).collect();
    to[..wide.len()].copy_from_slice(&wide);
    to[wide.len()..].fill(0);
}

/// Shows the menu and returns the chosen command, 0 for none. Runs until the person has chosen.
pub fn menu(root: HWND) -> u32 {
    let items = [
        (LEDE_TRAY_CMD_TOGGLE_DICTATION, "Start / Stop Dictation"),
        (LEDE_TRAY_CMD_OPEN_STUDIO, "Show Studio"),
        (LEDE_TRAY_CMD_TOGGLE_HUD, "Show / Hide Floating HUD"),
        (0, ""),
        (LEDE_TRAY_CMD_QUIT, "Quit Bloodhush"),
    ];
    unsafe {
        let Ok(menu) = CreatePopupMenu() else { return 0 };
        for (id, text) in items {
            let _ = if id == 0 {
                AppendMenuW(menu, MF_SEPARATOR, 0, w!(""))
            } else {
                AppendMenuW(menu, MF_STRING, id as usize, &HSTRING::from(text))
            };
        }
        // What a click on the icon does
        let _ = SetMenuDefaultItem(menu, LEDE_TRAY_CMD_OPEN_STUDIO, 0);
        let mut at = POINT::default();
        let _ = GetCursorPos(&mut at);
        // Otherwise a click beside the menu does not close it
        let _ = SetForegroundWindow(root);
        let chosen = TrackPopupMenuEx(menu, (TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN).0, at.x, at.y, root, None);
        let _ = DestroyMenu(menu);
        chosen.0 as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(px: &[u32], size: usize, x: usize, y: usize) -> u32 {
        px[y * size + x]
    }

    #[test]
    fn the_line_is_red_only_while_it_listens() {
        for (state, line) in [(0, 0xFFFF_FFFF), (1, 0xFFFF_453A), (3, 0xFFFF_453A), (4, 0xFFFF_9F0A)] {
            let px = pixels(16, state, true);
            assert_eq!(at(&px, 16, 5, 12), line, "state {state}");
            assert_eq!(at(&px, 16, 2, 2), 0xFFFF_FFFF, "the mark keeps its colour");
            assert_eq!(at(&px, 16, 0, 0), 0);
        }
        let dots = pixels(16, 2, false);
        assert_eq!((at(&dots, 16, 2, 12), at(&dots, 16, 5, 12)), (0xFF00_0000, 0));
    }

    #[test]
    fn a_size_between_the_grid_lines_has_soft_edges_and_no_broken_colour() {
        for size in [16, 20, 24, 28, 32, 40, 48] {
            for p in pixels(size, 1, true) {
                let alpha = p >> 24;
                assert!((p >> 16 & 255) <= alpha && (p >> 8 & 255) <= alpha && (p & 255) <= alpha, "{size}: {p:#x}");
            }
        }
    }
}
