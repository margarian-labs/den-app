//! The tray icon, one Den at a time, and close to tray.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

/// The tray icon id, used to find the tray again when the count changes.
const TRAY_ID: &str = "den";

/// Set by the tray's Quit item; until then the close button only hides the window.
static QUITTING: AtomicBool = AtomicBool::new(false);

/// Only the tray's Quit item turns this on; it lets the window really close.
fn quitting() -> bool {
    QUITTING.load(Ordering::SeqCst)
}

/// The window: `main` on a plain run, `main-N` after a crash recovery.
fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.webview_windows().into_values().next()
}

/// Shows the window and puts it in front: a second Den start and the tray's opening paths.
pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        crate::taskbar::window_shown(app, true);
    }
}

/// Shows the window and opens that session's tab: a notification click.
pub fn open_session(app: &AppHandle, claude_session_id: &str) {
    show_main_window(app);
    if let (Some(window), Ok(id)) = (main_window(app), serde_json::to_string(claude_session_id)) {
        let _ = window.eval(format!(
            "window.denOpenSession && window.denOpenSession({id})"
        ));
    }
}

/// Builds the tray icon: `Open Den` and `Quit Den` in its menu, and a left click opens the window.
pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Den", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Den", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit_item])?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Den")
        .show_menu_on_left_click(false)
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main_window(app),
            "quit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    app.manage(builder.build(app)?);
    Ok(())
}

/// Quits for real: the flag first, so the close handler lets the window go.
fn quit(app: &AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// Close to tray: the window's close button hides it, until the tray's Quit asked for a real close
/// or the close button is set to quit.
pub fn close_to_tray(window: &WebviewWindow) {
    crate::taskbar::set_window_icons(window);
    let handle = window.clone();
    let app = window.app_handle().clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event
            && !quitting()
        {
            if !app
                .state::<crate::term_ipc::Term>()
                .manager
                .settings()
                .close_to_tray
            {
                quit(&app);
                return;
            }
            api.prevent_close();
            let _ = handle.hide();
            crate::taskbar::window_shown(&app, false);
        }
    });
}

/// Writes a count of sessions that need the user into the window title and the tray tooltip.
/// Must run on the main thread.
pub fn needs_count(app: &AppHandle, count: usize) {
    crate::taskbar::needs_count(app, count);
    let title = count_title(count);
    if let Some(window) = main_window(app) {
        let _ = window.set_title(&title);
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(title.as_str()));
    }
}

fn count_title(count: usize) -> String {
    match count {
        0 => "Den".to_string(),
        1 => "Den - 1 session needs you".to_string(),
        n => format!("Den - {n} sessions need you"),
    }
}
