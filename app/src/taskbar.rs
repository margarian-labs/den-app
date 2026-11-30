//! The taskbar button's overlay badge while sessions need the user, the tray icon swap, and
//! the window's small icons.

use std::sync::{Mutex, OnceLock, PoisonError};

use tauri::image::Image;
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, TRUE, WPARAM};
use windows::Win32::Graphics::Gdi::{CreateBitmap, DeleteObject};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::UI::Shell::{DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateIconIndirect, HICON, ICON_BIG, ICON_SMALL, ICONINFO, RegisterWindowMessageW,
    SendMessageW, WM_SETICON,
};
use windows::core::{HSTRING, PCWSTR, w};

/// The tray icon id, the same one `shell` uses.
const TRAY_ID: &str = "den";

/// The id of the window subclass below.
const SUBCLASS_ID: usize = 1;

/// The last count and window state, so `apply` can work out what to show.
struct State {
    count: usize,
    shown: bool,
    tray_needs: Option<bool>,
}

static STATE: Mutex<State> = Mutex::new(State {
    count: 0,
    shown: true,
    tray_needs: None,
});

/// An icon handle kept for the life of the app.
struct Icon(HICON);

unsafe impl Send for Icon {}
unsafe impl Sync for Icon {}

/// The Den handle the subclass below needs; set with the window icons.
static APP: OnceLock<AppHandle> = OnceLock::new();

/// The `TaskbarButtonCreated` message id; set with the window icons.
static TASKBAR_CREATED: OnceLock<u32> = OnceLock::new();

/// The window's small and big icons, kept for the life of the app.
static WINDOW_ICONS: OnceLock<(Option<Icon>, Option<Icon>)> = OnceLock::new();

/// The taskbar overlay icon, kept for the life of the app.
static OVERLAY: OnceLock<Option<Icon>> = OnceLock::new();

thread_local! {
    /// The taskbar list of this thread; created on first use, on the main thread only.
    static TASKBAR: Option<ITaskbarList3> = create_taskbar();
}

/// Called on the main thread whenever the count of sessions that need the user changes.
pub fn needs_count(app: &AppHandle, count: usize) {
    STATE.lock().unwrap_or_else(PoisonError::into_inner).count = count;
    apply(app);
}

/// Called on the main thread when the window hides to the tray, and again when it shows.
pub fn window_shown(app: &AppHandle, shown: bool) {
    STATE.lock().unwrap_or_else(PoisonError::into_inner).shown = shown;
    apply(app);
}

/// Gives the window its small and big icons, and watches for the taskbar button coming back.
pub fn set_window_icons(window: &WebviewWindow) {
    let _ = APP.set(window.app_handle().clone());
    let _ = TASKBAR_CREATED
        .get_or_init(|| unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) });
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let (small, big) = WINDOW_ICONS.get_or_init(|| {
        (
            hicon(include_bytes!("../icons/window-16.rgba"), 16).map(Icon),
            hicon(include_bytes!("../icons/window-32.rgba"), 32).map(Icon),
        )
    });
    unsafe {
        if let Some(small) = small.as_ref() {
            SendMessageW(
                hwnd,
                WM_SETICON,
                Some(WPARAM(ICON_SMALL as usize)),
                Some(LPARAM(small.0.0 as isize)),
            );
        }
        if let Some(big) = big.as_ref() {
            SendMessageW(
                hwnd,
                WM_SETICON,
                Some(WPARAM(ICON_BIG as usize)),
                Some(LPARAM(big.0.0 as isize)),
            );
        }
        let _ = SetWindowSubclass(hwnd, Some(subclass_proc), SUBCLASS_ID, 0);
    }
}

/// Applies the overlay and the tray icon for the stored state.
fn apply(app: &AppHandle) {
    let (count, shown) = {
        let state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
        (state.count, state.shown)
    };
    if let Some(window) = app.webview_windows().into_values().next()
        && let Ok(hwnd) = window.hwnd()
    {
        apply_overlay(hwnd, shown, count);
    }
    apply_tray(app, shown, count);
}

/// The 16 px overlay: on only while the window is shown and sessions need the user.
fn apply_overlay(hwnd: HWND, shown: bool, count: usize) {
    TASKBAR.with(|list| {
        let Some(list) = list.as_ref() else {
            return;
        };
        unsafe {
            if shown && count > 0 {
                if let Some(icon) = overlay_icon() {
                    let text = HSTRING::from(need_text(count));
                    let _ = list.SetOverlayIcon(hwnd, icon, &text);
                }
            } else {
                let _ = list.SetOverlayIcon(hwnd, HICON::default(), PCWSTR::null());
            }
        }
    });
}

/// The 32 px tray icon: the needs-you dot only while the window is hidden.
fn apply_tray(app: &AppHandle, shown: bool, count: usize) {
    let needs = !shown && count > 0;
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    {
        let state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
        if state.tray_needs == Some(needs) {
            return;
        }
    }
    let bytes: &[u8] = if needs {
        include_bytes!("../icons/tray-needs-32.rgba")
    } else {
        include_bytes!("../icons/tray-32.rgba")
    };
    let icon = Image::new_owned(bytes.to_vec(), 32, 32);
    if tray.set_icon(Some(icon)).is_ok() {
        STATE
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .tray_needs = Some(needs);
    }
}

/// The overlay icon, made once from the 16 px file.
fn overlay_icon() -> Option<HICON> {
    OVERLAY
        .get_or_init(|| hicon(include_bytes!("../icons/overlay-16.rgba"), 16).map(Icon))
        .as_ref()
        .map(|icon| icon.0)
}

/// "1 session needs you", or "N sessions need you".
fn need_text(count: usize) -> String {
    match count {
        1 => "1 session needs you".to_string(),
        n => format!("{n} sessions need you"),
    }
}

/// Windows icons want BGRA bytes; the files hold RGBA.
fn bgra(rgba: &[u8]) -> Vec<u8> {
    let mut pixels = rgba.to_vec();
    for pixel in pixels.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
    }
    pixels
}

/// An icon for the 32-bit colour and mask bitmaps of raw pixels, top row first.
fn hicon(rgba: &[u8], size: i32) -> Option<HICON> {
    let pixels = bgra(rgba);
    let mask_row = (size as usize).div_ceil(32) * 4;
    let mask = vec![0u8; mask_row * size as usize];
    unsafe {
        let color = CreateBitmap(size, size, 1, 32, Some(pixels.as_ptr().cast()));
        if color.is_invalid() {
            return None;
        }
        let mask_bitmap = CreateBitmap(size, size, 1, 1, Some(mask.as_ptr().cast()));
        if mask_bitmap.is_invalid() {
            let _ = DeleteObject(color.into());
            return None;
        }
        let info = ICONINFO {
            fIcon: TRUE,
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: mask_bitmap,
            hbmColor: color,
        };
        let icon = CreateIconIndirect(&info).ok();
        let _ = DeleteObject(color.into());
        let _ = DeleteObject(mask_bitmap.into());
        icon
    }
}

/// The taskbar list of this thread; a failure leaves the overlay off.
fn create_taskbar() -> Option<ITaskbarList3> {
    unsafe {
        let list: ITaskbarList3 =
            CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER).ok()?;
        list.HrInit().ok()?;
        Some(list)
    }
}

/// The window subclass: puts the overlay back when Explorer restarts the taskbar button.
unsafe extern "system" fn subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if TASKBAR_CREATED.get().copied() == Some(msg)
        && let Some(app) = APP.get()
    {
        apply(app);
    }
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::bgra;

    #[test]
    fn rgba_becomes_bgra() {
        assert_eq!(
            bgra(&[1, 2, 3, 4, 5, 6, 7, 8]).as_slice(),
            [3, 2, 1, 4, 7, 6, 5, 8]
        );
    }
}
