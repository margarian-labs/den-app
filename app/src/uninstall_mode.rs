//! `den.exe --uninstall`: the small app the Windows uninstaller shows while it undoes Den's
//! changes. No single instance, no updater, no tray, no core, no store; the handler list is the
//! three uninstall commands alone. The window's X closes it, and the process ends with the code
//! the page chose: 0 to let the uninstaller go on, 2 to stop it.

/// Whether this start is the uninstall window.
pub fn requested() -> bool {
    std::env::args().any(|arg| arg == "--uninstall")
}

/// Runs the uninstall window until it exits. 2 stops the Windows uninstaller, any other code
/// lets it go on.
pub fn run(context: tauri::Context) {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            crate::term_ipc::uninstall_info,
            crate::term_ipc::uninstall_apply,
            crate::term_ipc::uninstall_exit,
        ])
        .setup(|app| {
            open_window(app.handle())?;
            Ok(())
        })
        .build(context)
        .expect("error while building the uninstall window")
        .run(|_, _| {});
}

fn open_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    let builder = tauri::WebviewWindowBuilder::new(
        app,
        "uninstall",
        tauri::WebviewUrl::App(uninstall_page().into()),
    )
    .title("Remove Den")
    .data_directory(std::env::temp_dir().join("den-uninstall-webview"))
    .inner_size(560.0, 520.0)
    .resizable(false)
    .center();
    #[cfg(any(debug_assertions, feature = "measure"))]
    let builder = match crate::debug_port_args() {
        Some(args) => builder.additional_browser_args(&args),
        None => builder,
    };
    builder.build()?;
    Ok(())
}

/// The start page's path with the uninstall query instead of its own: `index.html?uninstall` in a
/// shipped build, `dev/index.html?uninstall` in a dev one.
fn uninstall_page() -> String {
    let page = crate::start_page();
    format!(
        "{}?uninstall",
        page.split('?').next().unwrap_or("index.html")
    )
}
