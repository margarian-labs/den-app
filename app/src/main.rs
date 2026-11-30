#![windows_subsystem = "windows"]

mod autostart;
mod identity;
mod shell;
mod taskbar;
mod term_ipc;
mod toast;
mod uninstall_mode;
mod update;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use den_core::ConptySource;
use den_core::api::Event;
use den_core::session::{SessionManager, SleepPolicy};

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Set while the window with the dead web view is being replaced.
static RECOVERING: AtomicBool = AtomicBool::new(false);
/// Names the window of the next recovery; "main" belongs to the window from the start.
static WINDOW_COUNT: AtomicUsize = AtomicUsize::new(0);

fn start_page() -> String {
    if let Ok(n @ ("1" | "6")) = std::env::var("DEN_BASELINE").as_deref() {
        return format!("dev/baseline.html?n={n}");
    }
    if cfg!(any(debug_assertions, feature = "measure"))
        && std::env::var("DEN_DEV").as_deref() == Ok("1")
    {
        return "dev/index.html".into();
    }
    match std::env::current_dir() {
        Ok(dir) => format!("index.html?cwd={}", encode_query(&dir.to_string_lossy())),
        Err(_) => "index.html".into(),
    }
}

fn encode_query(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn conpty_folder() -> Option<PathBuf> {
    let bundled = std::env::current_exe().ok()?.parent()?.join("conpty");
    if bundled.join("conpty.dll").is_file() {
        return Some(bundled);
    }
    if cfg!(debug_assertions) {
        let vendored = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vendor/conpty/x64");
        if vendored.is_dir() {
            return Some(vendored);
        }
    }
    None
}

/// Lets the window tests drive a debug or a `measure` build; a shipped build has no such door.
#[cfg(any(debug_assertions, feature = "measure"))]
fn debug_port_args() -> Option<String> {
    let port: u16 = std::env::var("DEN_DEBUG_PORT").ok()?.parse().ok()?;
    Some(format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
    ))
}

#[cfg(windows)]
fn harden(window: &WebviewWindow) -> tauri::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings8;
    use windows::core::Interface;

    window.with_webview(|webview| {
        let settings = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.Settings())
        };
        let Ok(settings) = settings else { return };
        unsafe {
            let _ = settings.SetIsStatusBarEnabled(false);
            if let Ok(settings8) = settings.cast::<ICoreWebView2Settings8>() {
                let _ = settings8.SetIsReputationCheckingRequired(false);
            }
            if !cfg!(any(debug_assertions, feature = "measure")) {
                let _ = settings.SetAreDevToolsEnabled(false);
                let _ = settings.SetAreDefaultContextMenusEnabled(false);
            }
        }
    })
}

/// When the web view's page process dies, the page is loaded again. The sessions live in the core
/// and go on; the new page attaches to them again. When the browser process dies the whole web
/// view is dead for good, so the window goes and a fresh one takes its place.
#[cfg(windows)]
fn survive_crashes(app: &AppHandle, window: &WebviewWindow) -> tauri::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
    };
    use webview2_com::ProcessFailedEventHandler;

    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) && RECOVERING.load(Ordering::SeqCst) {
            let app = handle.clone();
            let _ = handle.run_on_main_thread(move || {
                let label = format!("main-{}", WINDOW_COUNT.fetch_add(1, Ordering::SeqCst) + 1);
                let opened = open_window(&app, &label);
                RECOVERING.store(false, Ordering::SeqCst);
                if let Err(error) = opened {
                    eprintln!("Den: no new window after the web view died: {error}");
                    app.exit(1);
                }
            });
        }
    });

    let handle = app.clone();
    let label = window.label().to_string();
    window.with_webview(move |webview| {
        let Ok(core) = (unsafe { webview.controller().CoreWebView2() }) else {
            return;
        };
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(args) = args {
                unsafe { args.ProcessFailedKind(&mut kind)? };
            }
            if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE)
                && let Some(sender) = sender
            {
                unsafe { sender.Reload()? };
            } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                RECOVERING.store(true, Ordering::SeqCst);
                let app = handle.clone();
                let label = label.clone();
                let _ = handle.run_on_main_thread(move || {
                    if let Some(window) = app.get_webview_window(&label) {
                        let _ = window.destroy();
                    }
                });
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = unsafe { core.add_ProcessFailed(&handler, &mut token) };
    })
}

/// Tells the page whether the window is really on screen. WebView2 leaves `document.hidden`
/// alone when the window is minimized or hidden, so the page cannot see this by itself.
#[cfg(windows)]
fn watch_window_state(window: &WebviewWindow) {
    use std::sync::Arc;

    let shown = Arc::new(AtomicBool::new(true));
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Focused(focused) = event {
            toast::window_focused(*focused);
        }
        if !matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)
        ) {
            return;
        }
        let visible = handle.is_visible().unwrap_or(true);
        let minimized = handle.is_minimized().unwrap_or(false);
        let now = visible && !minimized;
        if shown.swap(now, Ordering::SeqCst) != now {
            let _ = handle.eval(format!("window.denWindow && window.denWindow({now})"));
        }
    });
}

/// One drag-drop event as the page's drop event, with the paths that exist; `None` for plain
/// movement, so one "over" on enter is enough.
fn drop_event(event: &tauri::DragDropEvent) -> Option<Event> {
    let (phase, paths) = match event {
        tauri::DragDropEvent::Enter { paths, .. } => ("over", existing_paths(paths)),
        tauri::DragDropEvent::Leave => ("leave", Vec::new()),
        tauri::DragDropEvent::Drop { paths, .. } => ("drop", existing_paths(paths)),
        _ => return None,
    };
    Some(Event::Drop {
        phase: phase.into(),
        paths,
    })
}

/// The dropped paths that exist on disk, as text for the page.
fn existing_paths(paths: &[PathBuf]) -> Vec<String> {
    paths
        .iter()
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

fn open_window(app: &AppHandle, label: &str) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(start_page().into()))
        .title("Den")
        .inner_size(1200.0, 800.0)
        .center()
        .on_navigation(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && url.port().is_none()
        })
        .on_new_window(|_, _| NewWindowResponse::Deny);
    #[cfg(any(debug_assertions, feature = "measure"))]
    let builder = match debug_port_args() {
        Some(args) => builder.additional_browser_args(&args),
        None => builder,
    };
    let window = builder.build()?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::DragDrop(drop) = event
            && let Some(message) = drop_event(drop)
        {
            term_ipc::send_event(&handle, message);
        }
    });
    #[cfg(windows)]
    {
        harden(&window)?;
        survive_crashes(app, &window)?;
        watch_window_state(&window);
    }
    shell::close_to_tray(&window);
    #[cfg(not(windows))]
    let _ = window;
    Ok(())
}

fn conpty_source() -> ConptySource {
    conpty_folder().map_or(ConptySource::System, ConptySource::Bundled)
}

fn main() {
    let context = tauri::generate_context!();
    if uninstall_mode::requested() {
        uninstall_mode::run(context);
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            match identity::session_from_args(&args) {
                Some(id) => shell::open_session(app, &id),
                None => shell::show_main_window(app),
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(term_ipc::Term::new(|events| {
            let manager = SessionManager::new(conpty_source(), events);
            if let Err(error) = manager.start_hooks() {
                eprintln!("Den: the hook server did not start: {error}");
            }
            match den_core::store::Store::open() {
                Ok(store) => {
                    let minutes = store.load_den().options.sleep_minutes;
                    manager.use_store(store);
                    manager.set_sleep(SleepPolicy {
                        after: (minutes > 0).then(|| std::time::Duration::from_secs(minutes * 60)),
                        every: std::time::Duration::from_secs(30),
                    });
                }
                Err(error) => eprintln!("Den: the store did not open: {error}"),
            }
            manager
        }))
        .invoke_handler(tauri::generate_handler![
            term_ipc::terminal_start,
            term_ipc::terminal_list,
            term_ipc::terminal_stored,
            term_ipc::terminal_resize,
            term_ipc::terminal_kill,
            term_ipc::terminal_forget,
            term_ipc::terminal_detach,
            term_ipc::terminal_ack,
            term_ipc::terminal_attach,
            term_ipc::terminal_input,
            term_ipc::core_events,
            term_ipc::den_connect,
            term_ipc::session_new,
            term_ipc::session_resume,
            term_ipc::session_answer,
            term_ipc::session_seen,
            term_ipc::ui_save,
            term_ipc::settings_set,
            term_ipc::cc_read,
            term_ipc::cc_write,
            term_ipc::account_list,
            term_ipc::account_add,
            term_ipc::account_remove,
            term_ipc::account_sign,
            term_ipc::edit_done,
            term_ipc::edit_external,
            term_ipc::session_images,
            term_ipc::session_image,
            term_ipc::link_open,
            term_ipc::claude_find,
            term_ipc::claude_choose,
            term_ipc::uninstall_info,
            term_ipc::uninstall_apply,
            term_ipc::uninstall_exit,
            term_ipc::folders_list,
            term_ipc::session_front,
            term_ipc::session_act,
            term_ipc::session_act_cancel,
            term_ipc::inspector_get,
            term_ipc::job_start,
            term_ipc::job_stop,
            term_ipc::job_output,
            term_ipc::session_export,
            term_ipc::btw_remove,
            term_ipc::files_list,
            term_ipc::path_open,
            update::update_check,
            update::update_install,
        ])
        .setup(|app| {
            term_ipc::set_app(app.handle());
            identity::register(app.handle());
            open_window(app.handle(), "main")?;
            shell::build_tray(app.handle())?;
            Ok(())
        })
        .build(context)
        .expect("error while building Den")
        .run(|_, event| {
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = event
                && RECOVERING.load(Ordering::SeqCst)
            {
                api.prevent_exit();
            }
        });
}
