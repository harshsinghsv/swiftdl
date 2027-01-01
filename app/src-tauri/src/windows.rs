//! Small per-download windows, like IDM's: "New download" when the browser
//! hands over a file, then live progress, then "Download complete".

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// The outline around the main window on Windows. In the light theme a faint
/// grey, so the window can be told apart from a white background; in the dark
/// one the window's own color (`--panel` in styles.css), so it isn't seen.
#[cfg_attr(not(windows), allow(dead_code))]
const LIGHT_BORDER: (u8, u8, u8) = (207, 207, 212);
#[cfg_attr(not(windows), allow(dead_code))]
const DARK_BORDER: (u8, u8, u8) = (16, 17, 20);

/// Frameless windows on Windows 11 get a 1px light border from the system,
/// which looks like a white frame in dark mode. Ask for rounded corners and
/// our own border; the page corrects its color once it knows which theme it
/// shows (see `set_border`).
pub fn polish(window: &WebviewWindow) {
    #[cfg(windows)]
    {
        const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
        const DWMWCP_ROUND: u32 = 2;
        set_dwm(window, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND);
    }
    set_border(window, false);
}

/// Colors the window's outline for the theme: without one, a white window on
/// a white background has no visible edge (#110). Never "no border"
/// (DWMWA_COLOR_NONE): that cuts the outer pixel off the window, which leaves
/// its corners less round than other apps'.
/// Only Windows 11 can do this; Linux draws its outline in the page.
pub fn set_border(window: &WebviewWindow, light: bool) {
    #[cfg(windows)]
    {
        const DWMWA_BORDER_COLOR: u32 = 34;
        // Windows wants the color as 0x00BBGGRR.
        let (r, g, b) = if light { LIGHT_BORDER } else { DARK_BORDER };
        set_dwm(window, DWMWA_BORDER_COLOR, u32::from_le_bytes([r, g, b, 0]));
    }
    #[cfg(not(windows))]
    let _ = (window, light);
}

#[cfg(windows)]
fn set_dwm(window: &WebviewWindow, attr: u32, value: u32) {
    use std::ffi::c_void;
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(hwnd: *mut c_void, attr: u32, value: *const c_void, size: u32) -> i32;
    }
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            DwmSetWindowAttribute(hwnd.0, attr, (&value as *const u32).cast(), 4);
        }
    }
}

/// The update reminder card's window label: one, singleton, unlike the
/// per-download cards.
pub const UPDATE_LABEL: &str = "upd";

/// Card width plus the transparent margin the page uses for its shadow.
const WINDOW_WIDTH: f64 = 400.0 + 2.0 * 16.0;
/// The height a card's window opens at; the page then fits it to the card.
const WINDOW_HEIGHT: f64 = 560.0;
/// Each card opened while others are still up sits this much further down and to the right.
const CASCADE: f64 = 28.0;

/// Where a card's window goes: the middle of `area` (x, y, width, height),
/// moved along for the `others` already there, never past its top left.
fn center(area: (i32, i32, u32, u32), size: (u32, u32), others: usize, scale: f64) -> (i32, i32) {
    let step = ((others % 6) as f64 * CASCADE * scale) as i32;
    let x = area.0 + (area.2 as i32 - size.0 as i32) / 2 + step;
    let y = area.1 + (area.3 as i32 - size.1 as i32) / 2 + step;
    (x.max(area.0), y.max(area.1))
}

/// The top of a window that becomes `height` tall with its top edge staying
/// put, so nothing already on screen moves. Where the screen (`limits`: its
/// top and bottom) has no room below, it moves up by what is missing.
fn grow_down(top: i32, old_height: u32, height: u32, limits: (i32, i32)) -> i32 {
    let bottom = top + old_height as i32;
    // A window dragged partly off the screen isn't pulled back in.
    top.min(limits.1.max(bottom) - height as i32).max(limits.0.min(top))
}

/// The left edge of a window that becomes `width` wide around its middle. One
/// near an edge of the screen (`limits`: its left and right) grows the other way.
fn resize_around_middle(top: i32, old_height: u32, height: u32, limits: (i32, i32)) -> i32 {
    let bottom = top + old_height as i32;
    let new_top = top + (old_height as i32 - height as i32) / 2;
    // A window dragged partly off the screen isn't pulled back in.
    new_top.min(limits.1.max(bottom) - height as i32).max(limits.0.min(top))
}

/// The bottom-right corner of `area` (x, y, width, height) for a window of
/// `size`: the update card's home, so it grows upwards from there. A window
/// larger than the area sits at its origin instead of leaving it.
fn bottom_right(area: (i32, i32, u32, u32), size: (u32, u32)) -> (i32, i32) {
    let x = area.0 + area.2 as i32 - size.0 as i32;
    let y = area.1 + area.3 as i32 - size.1 as i32;
    (x.max(area.0), y.max(area.1))
}

/// The top of a window that becomes `height` tall with its bottom edge
/// staying put. One near the top of the screen keeps that edge and grows
/// down instead; it is never pulled into the screen.
fn grow_up(top: i32, old_height: u32, height: u32, top_limit: i32) -> (i32, u32) {
    let bottom = top + old_height as i32;
    let new_top = bottom - height as i32;
    (new_top.max(top_limit.min(top)), height)
}

/// The interface size the small windows show, in percent (#117).
static CARD_ZOOM: AtomicU32 = AtomicU32::new(100);

/// An interface size as a factor. One outside what Settings offers counts as 100%.
pub fn zoom_factor(percent: u32) -> f64 {
    if (80..=160).contains(&percent) { f64::from(percent) / 100.0 } else { 1.0 }
}

fn card_zoom() -> f64 {
    zoom_factor(CARD_ZOOM.load(Ordering::SeqCst))
}

/// Shows the small windows at this interface size, those already open too.
/// Their pages then ask for a window that fits (see `fit`).
pub fn set_card_zoom(app: &AppHandle, percent: u32) {
    if CARD_ZOOM.swap(percent, Ordering::SeqCst) == percent {
        return;
    }
    for (label, w) in app.webview_windows() {
        if is_download_card(&label) || is_update_card(&label) {
            let _ = w.set_zoom(card_zoom());
        }
    }
}

/// How many screen pixels one of the page's pixels takes: the screen's `scale`
/// times the interface size. On Windows the page knows best: "Text size" in the
/// accessibility settings enlarges everything in it on top of both, and a
/// window sized without it would cut the card off (#95).
fn page_scale(scale: f64, zoom: f64, ratio: f64) -> f64 {
    if cfg!(windows) && ratio.is_finite() && (0.5..=16.0).contains(&ratio) { ratio } else { scale * zoom }
}

/// The left edge of a window that becomes `width` wide around its middle,
/// within the screen (`limits`: its left and right). One that was already
/// partly off the screen isn't pulled back in.
fn widen_around_middle(left: i32, old_width: u32, width: u32, limits: (i32, i32)) -> i32 {
    if width == old_width {
        return left;
    }
    resize_around_middle(left, old_width, width, limits)
}

fn is_download_card(label: &str) -> bool {
    label.starts_with("dl-") || label.starts_with("new-")
}

fn is_update_card(label: &str) -> bool {
    label == UPDATE_LABEL
}

/// The screen the user is on: the one with the pointer.
fn current_monitor(app: &AppHandle) -> Option<Monitor> {
    app.cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
}

/// Makes a card's window `height` tall and as wide as a card, both in the
/// page's pixels, of which each is `ratio` screen pixels. Download cards grow
/// downwards, keeping their top edge; the update card sits in the bottom-right corner and
/// grows upwards from there, its bottom and right edges staying put.
/// Returns the height the screen has room for, in the page's pixels.
pub fn fit(w: &WebviewWindow, height: f64, ratio: f64) -> tauri::Result<f64> {
    if !is_download_card(w.label()) && !is_update_card(w.label()) {
        return Ok(f64::MAX);
    }
    let (scale, pos, size) = (w.scale_factor()?, w.outer_position()?, w.outer_size()?);
    let scale = page_scale(scale, card_zoom(), ratio);
    let height = (height.clamp(120.0, 1200.0) * scale).round() as u32;
    let width = (WINDOW_WIDTH * scale).round() as u32;
    let (limits, sides) = w.current_monitor()?.map_or(((i32::MIN, i32::MAX), (i32::MIN, i32::MAX)), |m| {
        let area = m.work_area();
        (
            (area.position.y, area.position.y + area.size.height as i32),
            (area.position.x, area.position.x + area.size.width as i32),
        )
    });
    let (left, top, height) = if is_update_card(w.label()) {
        let (top, height) = grow_up(pos.y, size.height, height, limits.0);
        (pos.x + size.width as i32 - width as i32, top, height)
    } else {
        (widen_around_middle(pos.x, size.width, width, sides), grow_down(pos.y, size.height, height, limits), height)
    };
    // In one step on Windows, so the card is never seen jumping.
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        #[link(name = "user32")]
        unsafe extern "system" {
            fn SetWindowPos(hwnd: *mut c_void, after: *mut c_void, x: i32, y: i32, w: i32, h: i32, flags: u32) -> i32;
        }
        const SWP_NOZORDER: u32 = 0x0004;
        const SWP_NOACTIVATE: u32 = 0x0010;
        let hwnd = w.hwnd()?;
        unsafe {
            SetWindowPos(hwnd.0, std::ptr::null_mut(), left, top, width as i32, height as i32, SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }
    #[cfg(not(windows))]
    {
        w.set_size(PhysicalSize::new(width, height))?;
        w.set_position(PhysicalPosition::new(left, top))?;
    }
    Ok(f64::from(limits.1.saturating_sub(limits.0)) / scale)
}

/// Puts a window in front of whatever the user is doing, like IDM's dialogs.
/// Windows only lets a background app flash its taskbar button, but a
/// window that is briefly "always on top" still appears above everything;
/// it then drops back to a normal window, staying in front.
fn bring_to_front(w: &WebviewWindow) {
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_always_on_top(true);
    let _ = w.set_focus();
    // Linux desktops refuse to let a background app take focus, so also ask the
    // shell to point at the window (#24), and leave the "New download" dialog
    // on top: it is small, and waits for an answer.
    #[cfg(target_os = "linux")]
    {
        let _ = w.request_user_attention(Some(tauri::UserAttentionType::Critical));
        if w.label().starts_with("new-") {
            return;
        }
    }
    let w = w.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(600));
        let _ = w.set_focus();
        let _ = w.set_always_on_top(false);
    });
}

/// Moves a new card's window to the middle of the user's screen. Where the system decides (Wayland), it stays put.
fn place(app: &AppHandle, w: &WebviewWindow) {
    let Some(m) = current_monitor(app) else {
        let _ = w.center();
        return;
    };
    let (area, scale) = (m.work_area(), m.scale_factor() * card_zoom());
    let others = app.webview_windows().keys().filter(|l| is_download_card(l) && *l != w.label()).count();
    let size = ((WINDOW_WIDTH * scale).round() as u32, (WINDOW_HEIGHT * scale).round() as u32);
    let (x, y) = center((area.position.x, area.position.y, area.size.width, area.size.height), size, others, scale);
    let _ = w.set_position(PhysicalPosition::new(x, y));
    // Again on the new screen, whose scale may differ from the first one's.
    let _ = w.set_size(PhysicalSize::new(size.0, size.1));
}

/// Puts the update card in the bottom-right corner of the user's screen, at
/// its opening size. Where the system decides (Wayland), it stays put.
fn place_update(app: &AppHandle, w: &WebviewWindow) {
    let Some(m) = current_monitor(app) else {
        let _ = w.center();
        return;
    };
    let (area, scale) = (m.work_area(), m.scale_factor() * card_zoom());
    let size = ((WINDOW_WIDTH * scale).round() as u32, (WINDOW_HEIGHT * scale).round() as u32);
    let (x, y) = bottom_right((area.position.x, area.position.y, area.size.width, area.size.height), size);
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.set_size(PhysicalSize::new(size.0, size.1));
}

/// Shows a window without taking keyboard focus: someone may be typing, and
/// the card must not steal their keys. It is briefly always on top so it is
/// seen above everything, then drops back to a normal window, staying in
/// front. On Linux also ask the shell to point at it (#24).
fn show_without_focus(w: &WebviewWindow) {
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_always_on_top(true);
    #[cfg(target_os = "linux")]
    let _ = w.request_user_attention(Some(tauri::UserAttentionType::Critical));
    let w = w.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(600));
        let _ = w.set_always_on_top(false);
    });
}

/// Whether the main window's bounds have been restored once. Save events
/// arriving before that (the window opening at its configured spot) must not
/// overwrite the saved state with default geometry.
static MAIN_RESTORED: AtomicBool = AtomicBool::new(false);

/// How far a restored window must overlap a monitor to count as visible:
/// enough of a strip to grab and drag it back by.
const MIN_VISIBLE_WIDTH: i64 = 80;
const MIN_VISIBLE_HEIGHT: i64 = 40;

/// The main window's size limits from `tauri.conf.json`, enforced on restore
/// so an older or hand-edited file can't bring it back unusably small.
pub const MIN_MAIN_WIDTH: u32 = 640;
pub const MIN_MAIN_HEIGHT: u32 = 440;

/// The main window's last normal (unmaximized) position and size, and
/// whether it was maximized, in physical pixels. The size is the inner
/// size (what `set_size` takes on restore) and the position the outer
/// position (what `set_position` takes); saving the outer size instead
/// would grow the window a little on every restart, because the shadow's
/// invisible border would be added again by `set_size`. Kept in
/// `window.json` beside `settings.json`, which the UI round-trips and must
/// not carry these.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct MainWindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// The last state written, and when, so a drag or resize (which fires many
/// events) becomes at most one write every few hundred milliseconds.
static MAIN_SAVED: Mutex<Option<(MainWindowState, Instant)>> = Mutex::new(None);

/// A restore that ended maximized, applied by `show_main_window` once the
/// window is actually shown. Maximizing a still-hidden window does not
/// take on Windows: tao skips `ShowWindow(SW_MAXIMIZE)` for hidden
/// windows, so only its maximized flag changes there, and when the window
/// is shown later Windows falls back to the rect of the centered default
/// window as its restore rect. Showing first and maximizing right after
/// records the saved normal rect properly instead.
static MAIN_MAXIMIZE_PENDING: AtomicBool = AtomicBool::new(false);

/// The main window's last normal (unmaximized) state, kept in memory so a
/// save that lands while the window is maximized — which reports its
/// maximized rect, not the normal one — can only flip the maximized flag
/// and never overwrites the normal bounds. Seeded from `window.json` at
/// restore, then updated by every normal state `remember_main` sees —
/// including ones whose file write is throttled away, so a quick move
/// followed by a maximize still finds the moved rect here.
static MAIN_NORMAL: Mutex<Option<MainWindowState>> = Mutex::new(None);

/// Whether the window is maximized right now, including during a maximize
/// Windows has already applied but tao has not caught up with yet. tao's
/// `is_maximized` reads a flag it updates in its `WM_SIZE` handler, but
/// the `Moved` that precedes it can already carry the maximized position
/// (-8, -8); `IsZoomed` asks Windows itself, which knows at once.
fn main_is_maximized(w: &WebviewWindow) -> bool {
    if w.is_maximized().unwrap_or(false) {
        return true;
    }
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        #[link(name = "user32")]
        unsafe extern "system" {
            fn IsZoomed(hwnd: *mut c_void) -> i32;
        }
        if let Ok(hwnd) = w.hwnd() {
            return unsafe { IsZoomed(hwnd.0) } != 0;
        }
    }
    false
}

/// The last normal bounds to fall back on while maximized: the most
/// recent normal state this run, or the file, or the default.
fn last_normal_state(app: &AppHandle) -> MainWindowState {
    if let Ok(normal) = MAIN_NORMAL.lock() {
        if let Some(state) = *normal {
            return state;
        }
    }
    load_main_state(app).unwrap_or_default()
}

/// The rect to restore `state` with: the outer position `set_position`
/// takes and the inner size `set_size` takes. Width and height are raised
/// to the configured minimums. The rect must overlap some monitor's work
/// area by at least a grab-able strip, or None (keep the default centered
/// window): a monitor may have been unplugged since the state was saved.
/// With no monitors to check against, the saved rect is trusted as-is.
fn restored_rect(
    state: &MainWindowState,
    monitors: &[(i32, i32, u32, u32)],
) -> Option<(i32, i32, u32, u32)> {
    if state.width == 0 || state.height == 0 {
        return None;
    }
    let width = state.width.max(MIN_MAIN_WIDTH);
    let height = state.height.max(MIN_MAIN_HEIGHT);
    if monitors.is_empty() {
        return Some((state.x, state.y, width, height));
    }
    let left = i64::from(state.x);
    let top = i64::from(state.y);
    let right = left + i64::from(width);
    let bottom = top + i64::from(height);
    let visible = monitors.iter().any(|&(mx, my, mw, mh)| {
        let overlap_w = (right.min(i64::from(mx) + i64::from(mw)) - left.max(i64::from(mx))).max(0);
        let overlap_h = (bottom.min(i64::from(my) + i64::from(mh)) - top.max(i64::from(my))).max(0);
        overlap_w >= MIN_VISIBLE_WIDTH && overlap_h >= MIN_VISIBLE_HEIGHT
    });
    visible.then_some((state.x, state.y, width, height))
}

/// The state to save for a window that reports its (outer position, inner
/// size) as `(x, y, width, height)` and whether it is maximized. While
/// maximized the reported rect is the maximized one, so only the flag is
/// taken from it and the last normal rect is kept. Pure, so the maximize
/// transitions (where the rect arrives before the flag) can be tested.
fn state_to_save(
    reported: (i32, i32, u32, u32),
    maximized: bool,
    last_normal: MainWindowState,
) -> MainWindowState {
    if maximized {
        MainWindowState {
            maximized: true,
            ..last_normal
        }
    } else {
        MainWindowState {
            x: reported.0,
            y: reported.1,
            width: reported.2,
            height: reported.3,
            maximized: false,
        }
    }
}

/// `window.json` in the app data dir. None where the dir can't be resolved,
/// which just means the window is not remembered.
fn main_window_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("window.json"))
}

fn load_main_state(app: &AppHandle) -> Option<MainWindowState> {
    let raw = std::fs::read_to_string(main_window_path(app)?).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Writes `window.json` the way `manager::save_json` writes the other
/// files: to a temp file, then renamed over the old one. Only called from
/// `remember_main`, which is also where `MAIN_NORMAL` is updated — before
/// the write throttle below can skip this call.
fn save_main_state(app: &AppHandle, state: &MainWindowState) {
    let Some(path) = main_window_path(app) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if let Ok(bytes) = serde_json::to_vec_pretty(state) {
        if std::fs::write(&tmp, bytes).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
    if let Ok(mut saved) = MAIN_SAVED.lock() {
        *saved = Some((*state, Instant::now()));
    }
}

/// The main window's current state, to be remembered: its outer position
/// and its inner size, the two halves of what restore passes to
/// `set_position` and `set_size`. None while minimized (Windows reports
/// -32000 as its position then, which would restore it off-screen). While
/// maximized only the flag is new: the normal position and size are
/// the last normal ones, kept in memory and in the file, so
/// unmaximizing later lands back where it was.
fn current_main_state(app: &AppHandle) -> Option<MainWindowState> {
    let w = app.get_webview_window("main")?;
    if w.is_minimized().unwrap_or(false) {
        return None;
    }
    if main_is_maximized(&w) {
        return Some(state_to_save((0, 0, 0, 0), true, last_normal_state(app)));
    }
    let pos = w.outer_position().ok()?;
    let size = w.inner_size().ok()?;
    if size.width == 0 || size.height == 0 {
        return None;
    }
    Some(state_to_save(
        (pos.x, pos.y, size.width, size.height),
        false,
        last_normal_state(app),
    ))
}

/// Restores the main window's last size, position and maximized state:
/// the saved inner size to `set_size` and the saved outer position to
/// `set_position`. Called in `setup`, before the window is shown, so
/// nothing flashes at the default spot first. A saved maximized state is
/// not applied here: tao ignores `maximize()` on a hidden window, and the
/// window would then un-maximize to the default centered rect instead of
/// the saved one. Instead the normal rect is put in place while hidden
/// and `MAIN_MAXIMIZE_PENDING` asks `show_main_window` to maximize right
/// after showing, which also lands correctly when the saved normal rect
/// is off-screen (no monitor left): a maximized window fills a connected
/// screen by itself. Windows additionally gets its position synchronously,
/// so no later call can overtake it (see `place_main_at`).
pub fn restore_main(app: &AppHandle) {
    // Set only at the end, whatever happens above: from here on the window
    // may be moved and resized by the user, and that must be remembered.
    struct Ready;
    impl Drop for Ready {
        fn drop(&mut self) {
            MAIN_RESTORED.store(true, Ordering::SeqCst);
        }
    }
    let _ready = Ready;

    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    let Some(state) = load_main_state(app) else {
        return;
    };
    let monitors: Vec<(i32, i32, u32, u32)> = w
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let area = m.work_area();
            (
                area.position.x,
                area.position.y,
                area.size.width,
                area.size.height,
            )
        })
        .collect();
    if let Some((x, y, width, height)) = restored_rect(&state, &monitors) {
        let _ = w.set_size(PhysicalSize::new(width, height));
        place_main_at(&w, x, y);
    }
    // Seed the in-memory normal bounds a maximized save falls back on.
    if let Ok(mut normal) = MAIN_NORMAL.lock() {
        *normal = Some(state);
    }
    if state.maximized {
        MAIN_MAXIMIZE_PENDING.store(true, Ordering::SeqCst);
    }
}

/// Puts the main window at the saved outer position. On Windows this is a
/// synchronous `SetWindowPos`: tao's `set_outer_position` posts
/// `SWP_ASYNCWINDOWPOS`, so a `maximize()` right after it can be applied
/// by Windows before the move is, and the window then falls back to the
/// rect it had before — the centered default — when un-maximized.
#[cfg(windows)]
fn place_main_at(w: &WebviewWindow, x: i32, y: i32) {
    use std::ffi::c_void;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetWindowPos(
            hwnd: *mut c_void,
            after: *mut c_void,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            flags: u32,
        ) -> i32;
    }
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    if let Ok(hwnd) = w.hwnd() {
        unsafe {
            SetWindowPos(
                hwnd.0,
                std::ptr::null_mut(),
                x,
                y,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    } else {
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
}

#[cfg(not(windows))]
fn place_main_at(w: &WebviewWindow, x: i32, y: i32) {
    let _ = w.set_position(PhysicalPosition::new(x, y));
}

/// Applies a restore that ended maximized, once the main window is shown:
/// deferring the maximize until after `show` is what makes Windows record
/// the saved normal rect as the one to return to on un-maximize. Called
/// from `show_main_window`; a no-op otherwise (and consuming, so the
/// window is not re-maximized every time it is shown again).
pub fn maximize_main_if_pending(app: &AppHandle) {
    if !MAIN_MAXIMIZE_PENDING.swap(false, Ordering::SeqCst) {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.maximize();
        } else {
            // Not actually on screen yet, so maximizing now would be the
            // hidden-window case again: leave it for the real show.
            MAIN_MAXIMIZE_PENDING.store(true, Ordering::SeqCst);
        }
    }
}

/// Remembers the main window's current bounds. A forced save (close, quit)
/// always writes at once; an unforced one (a move or resize event) is
/// skipped when nothing changed, and coalesced to about one write per
/// 400 ms while dragging, so the final position is caught by the forced
/// save on close rather than by writing on every event. A change of the
/// maximized flag is never coalesced away, though: it is a single event,
/// not a drag, and writing the normal rect under it (or dropping the
/// un-maximized rect) is exactly the loss this guards against. Every
/// normal rect seen updates `MAIN_NORMAL` first, throttled or not, so
/// maximizing right after a quick move keeps the moved rect.
pub fn remember_main(app: &AppHandle, force: bool) {
    if !MAIN_RESTORED.load(Ordering::SeqCst) {
        return;
    }
    // The deferred post-restore maximize has not happened yet: saving the
    // still-normal rect as un-maximized would undo the restore.
    if MAIN_MAXIMIZE_PENDING.load(Ordering::SeqCst) {
        return;
    }
    let Some(state) = current_main_state(app) else {
        return;
    };
    // Remember every normal rect, even when the write below is skipped.
    if !state.maximized {
        if let Ok(mut normal) = MAIN_NORMAL.lock() {
            *normal = Some(state);
        }
    }
    if !force {
        if let Ok(saved) = MAIN_SAVED.lock() {
            if let Some((last, at)) = *saved {
                if last == state
                    || (at.elapsed() < Duration::from_millis(400)
                        && last.maximized == state.maximized)
                {
                    return;
                }
            }
        }
    }
    save_main_state(app, &state);
}

/// Whether the update reminder card's window already exists. The updater
/// tick asks this each second, so it never re-shows a card that is up.
pub fn update_card_open(app: &AppHandle) -> bool {
    app.get_webview_window(UPDATE_LABEL).is_some()
}

/// Opens the update reminder card, or brings it forward without focus when
/// it is already open. Built on its own thread, like `open`, for the same
/// reason; `focused(false)` keeps the user's typing where it is.
pub fn open_update(app: &AppHandle, title: &str) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window(UPDATE_LABEL) {
        show_without_focus(&w);
        return Ok(());
    }
    let (app, title) = (app.clone(), title.to_string());
    std::thread::spawn(move || {
        let built = WebviewWindowBuilder::new(&app, UPDATE_LABEL, WebviewUrl::App("update.html".into()))
            .title(&title)
            .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
            .resizable(false)
            .maximizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .visible(false)
            .focused(false)
            .always_on_top(true)
            .build();
        match built {
            Ok(w) => {
                let _ = w.set_zoom(card_zoom());
                place_update(&app, &w);
                show_without_focus(&w);
            }
            Err(e) => crate::log::line(&format!("could not open window {UPDATE_LABEL}: {e:#}")),
        }
    });
    Ok(())
}

/// Opens `download.html?{query}` in a window called `label`, or brings an
/// existing one forward.
///
/// The window is built on its own thread. Building one on the main thread,
/// which is where synchronous commands run, deadlocks WebView2 on Windows:
/// pasting a YouTube link froze the whole app (#4).
pub fn open(app: &AppHandle, label: &str, query: &str, title: &str) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window(label) {
        bring_to_front(&w);
        return Ok(());
    }
    let (app, label, query, title) = (app.clone(), label.to_string(), query.to_string(), title.to_string());
    std::thread::spawn(move || {
        // Transparent and frameless: the page draws the whole window (rounded
        // card and shadow), so no native frame, border or unpainted edge shows.
        let built = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(format!("download.html?{query}").into()))
            .title(&title)
            .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
            .resizable(false)
            .maximizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .visible(false)
            .focused(true)
            .always_on_top(true)
            .build();
        match built {
            Ok(w) => {
                let _ = w.set_zoom(card_zoom());
                place(&app, &w);
                bring_to_front(&w);
            }
            Err(e) => crate::log::line(&format!("could not open window {label}: {e:#}")),
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cards_sit_in_the_middle_and_cascade() {
        let area = (0, 0, 1920, 1040);
        assert_eq!(center(area, (432, 560), 0, 1.0), (744, 240));
        assert_eq!(center(area, (432, 560), 1, 1.0), (772, 268));
        assert_eq!(center(area, (432, 560), 6, 1.0), (744, 240));
        // A second screen to the left, and a card taller than the screen.
        assert_eq!(center((-1280, 0, 1280, 500), (432, 560), 0, 1.0), (-856, 0));
    }

    #[test]
    fn the_update_card_sits_in_the_bottom_right() {
        let area = (0, 0, 1920, 1040);
        assert_eq!(bottom_right(area, (432, 560)), (1488, 480));
        // A second screen to the left.
        assert_eq!(bottom_right((-1280, 0, 1280, 500), (432, 300)), (-432, 200));
        // Taller than the screen: it sits at the top instead of leaving it.
        assert_eq!(bottom_right((0, 0, 800, 500), (432, 560)), (368, 0));
    }

    #[test]
    fn the_update_card_grows_upwards_from_its_bottom_edge() {
        assert_eq!(grow_up(480, 560, 300, 0), (740, 300));
        assert_eq!(grow_up(740, 300, 560, 0), (480, 560));
        // Near the top it keeps that edge and grows down at full height.
        assert_eq!(grow_up(20, 300, 560, 0), (0, 560));
    }

    #[test]
    fn a_card_follows_the_page_when_windows_enlarges_text() {
        // Text at 120% on a screen at 125%: the page's pixels are 1.5 wide.
        let expected = if cfg!(windows) { 1.5 } else { 1.25 };
        assert_eq!(page_scale(1.25, 1.0, 1.5), expected);
        // A ratio that makes no sense leaves the screen's own.
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY, 400.0] {
            assert_eq!(page_scale(1.25, 1.0, bad), 1.25);
            // The interface size still counts (#117).
            assert_eq!(page_scale(1.25, 1.5, bad), 1.875);
        }
        // Only the sizes Settings offers are used.
        assert_eq!([90, 150, 0, 500].map(zoom_factor), [0.9, 1.5, 1.0, 1.0]);
        // It widens around its middle, stays put at the same width, and
        // stays on the screen.
        assert_eq!(widen_around_middle(690, 540, 648, (0, 1920)), 636);
        assert_eq!(widen_around_middle(-30, 540, 540, (0, 1920)), -30);
        assert_eq!(widen_around_middle(10, 540, 648, (0, 1920)), 0);
        assert_eq!(widen_around_middle(1370, 540, 648, (0, 1920)), 1272);
    }

    #[test]
    fn cards_keep_their_top_edge_as_they_grow_and_shrink() {
        let screen = (0, 1040);
        assert_eq!(grow_down(240, 560, 300, screen), 240);
        assert_eq!(grow_down(240, 300, 788, screen), 240);
        // No room below: up by what is missing, but never past the top.
        assert_eq!(grow_down(500, 300, 640, screen), 400);
        assert_eq!(grow_down(500, 300, 1200, screen), 0);
        // Dragged partly off the screen: it isn't pulled back in.
        assert_eq!(grow_down(-50, 300, 560, screen), -50);
        assert_eq!(grow_down(900, 300, 280, screen), 900);
        assert_eq!(grow_down(900, 300, 560, screen), 640);
        // An unknown screen.
        assert_eq!(grow_down(370, 300, 560, (i32::MIN, i32::MAX)), 370);
    }

    #[test]
    fn a_window_widens_around_its_middle_within_the_screen() {
        let screen = (0, 1040);
        assert_eq!(resize_around_middle(240, 560, 300, screen), 370);
        assert_eq!(resize_around_middle(370, 300, 560, screen), 240);
        // Near the top or the bottom it grows into the screen.
        assert_eq!(resize_around_middle(20, 300, 560, screen), 0);
        assert_eq!(resize_around_middle(700, 300, 560, screen), 480);
        // Dragged partly off the screen: that edge stays where it is.
        assert_eq!(resize_around_middle(-50, 300, 560, screen), -50);
        assert_eq!(resize_around_middle(900, 300, 560, screen), 640);
        // An unknown screen.
        assert_eq!(resize_around_middle(370, 300, 560, (i32::MIN, i32::MAX)), 240);
    }

    #[test]
    fn a_visible_saved_rect_is_restored_as_saved() {
        let state = MainWindowState { x: 100, y: 80, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&state, &[(0, 0, 1920, 1040)]), Some((100, 80, 860, 560)));
    }

    #[test]
    fn a_saved_rect_off_every_screen_is_not_restored() {
        // The monitor it was saved on is gone, so the window would open
        // where nobody can see or grab it: keep the default centered one.
        let state = MainWindowState { x: 3000, y: 80, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&state, &[(0, 0, 1920, 1040)]), None);
        // Just a sliver showing is not enough to grab hold of either.
        let sliver = MainWindowState { x: 1880, y: 80, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&sliver, &[(0, 0, 1920, 1040)]), None);
    }

    #[test]
    fn a_saved_rect_on_a_secondary_screen_to_the_left_is_restored() {
        let monitors = [(0, 0, 1920, 1040), (-1280, 0, 1280, 1024)];
        let state = MainWindowState { x: -1000, y: 100, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&state, &monitors), Some((-1000, 100, 860, 560)));
        // Straddling the boundary between the two screens.
        let straddling = MainWindowState { x: -40, y: 100, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&straddling, &monitors), Some((-40, 100, 860, 560)));
    }

    #[test]
    fn a_saved_rect_is_raised_to_the_minimum_size() {
        let state = MainWindowState { x: 100, y: 80, width: 400, height: 300, maximized: false };
        assert_eq!(restored_rect(&state, &[(0, 0, 1920, 1040)]), Some((100, 80, MIN_MAIN_WIDTH, MIN_MAIN_HEIGHT)));
    }

    #[test]
    fn a_partly_visible_saved_rect_is_restored() {
        // Half the window hangs off the right and bottom edges, but its
        // title bar is well within reach.
        let state = MainWindowState { x: 1600, y: 800, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&state, &[(0, 0, 1920, 1040)]), Some((1600, 800, 860, 560)));
        // Exactly the grab-able strip: 80 wide, 40 tall.
        let edge = MainWindowState { x: 1840, y: 1000, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&edge, &[(0, 0, 1920, 1040)]), Some((1840, 1000, 860, 560)));
    }

    #[test]
    fn a_saved_rect_with_no_size_is_not_restored() {
        // A missing or partial file parses to zeroes: no saved state.
        for state in [
            MainWindowState::default(),
            MainWindowState { x: 100, y: 80, width: 0, height: 560, maximized: false },
            MainWindowState { x: 100, y: 80, width: 860, height: 0, maximized: false },
        ] {
            assert_eq!(restored_rect(&state, &[(0, 0, 1920, 1040)]), None);
            assert_eq!(restored_rect(&state, &[]), None);
        }
    }

    #[test]
    fn a_saved_rect_with_no_monitors_to_check_is_trusted() {
        let state = MainWindowState { x: 3000, y: 80, width: 860, height: 560, maximized: false };
        assert_eq!(restored_rect(&state, &[]), Some((3000, 80, 860, 560)));
    }

    #[test]
    fn the_main_window_state_round_trips_and_tolerates_partial_files() {
        let state = MainWindowState { x: -100, y: 80, width: 860, height: 560, maximized: true };
        let json = serde_json::to_string(&state).unwrap();
        assert_eq!(serde_json::from_str::<MainWindowState>(&json).unwrap(), state);
        // A partial or older file still parses, the rest defaulting.
        assert_eq!(
            serde_json::from_str::<MainWindowState>(r#"{"width":860,"height":560}"#).unwrap(),
            MainWindowState { x: 0, y: 0, width: 860, height: 560, maximized: false }
        );
        assert_eq!(serde_json::from_str::<MainWindowState>("{}").unwrap(), MainWindowState::default());
    }

    #[test]
    fn maximizing_keeps_the_last_normal_rect() {
        // The window at 137,91 sized 1003x701 is maximized: Windows reports
        // the maximized rect (-8,-8, 1920x1021), but only the flag may be
        // saved under it, so un-maximizing still finds 137,91.
        let normal = MainWindowState { x: 137, y: 91, width: 1003, height: 701, maximized: false };
        assert_eq!(
            state_to_save((-8, -8, 1920, 1021), true, normal),
            MainWindowState { x: 137, y: 91, width: 1003, height: 701, maximized: true }
        );
    }

    #[test]
    fn a_normal_rect_is_saved_as_reported() {
        let normal = MainWindowState { x: 137, y: 91, width: 1003, height: 701, maximized: false };
        assert_eq!(state_to_save((200, 150, 900, 600), false, normal), MainWindowState { x: 200, y: 150, width: 900, height: 600, maximized: false });
        // Un-maximizing: the reported rect is the restored normal one.
        assert_eq!(state_to_save((137, 91, 1003, 701), false, normal), normal);
    }
}
