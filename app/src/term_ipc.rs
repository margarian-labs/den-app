use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread;
use std::time::Duration;

use den_core::api::{
    AccountInfo, ActResult, Answer, CcWrite, ClaudeConfig, Event, FolderInfo, Inspector, JobInfo,
    NewSession, SessionState, Settings, Snapshot, StartRequest, Started, TerminalId, TerminalInfo,
    TypedAction,
};
use den_core::output::View;
use den_core::session::SessionManager;
use den_core::store::SessionRecord;
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
use tauri::{AppHandle, Manager, State, Url};

use crate::shell;

type EventChannel = Arc<Mutex<Option<Channel<Event>>>>;

/// The handle for the core's event sink, which runs without one; set in `.setup`.
static APP: OnceLock<AppHandle> = OnceLock::new();

/// The `start_with_windows` value last applied (0 unknown, 1 off, 2 on), so only a change
/// touches the registry.
static AUTOSTART: AtomicU8 = AtomicU8::new(0);

/// Applies "start with Windows" when it differs from the last applied value.
fn autostart_changed(start_with_windows: bool) {
    let wanted = if start_with_windows { 2 } else { 1 };
    if AUTOSTART.load(Ordering::SeqCst) != wanted {
        AUTOSTART.store(wanted, Ordering::SeqCst);
        crate::autostart::apply(start_with_windows);
    }
}

/// Keeps the handle the needs count goes through.
pub fn set_app(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

/// Sends one event to the page through the channel it last gave, when there is one. The core's
/// own sink sends through the same channel.
pub(crate) fn send_event(app: &AppHandle, event: Event) {
    let term = app.state::<Term>();
    if let Ok(channel) = term.events.lock()
        && let Some(channel) = channel.as_ref()
    {
        let _ = channel.send(event);
    }
}

/// Which sessions need the user, keyed by Claude Code session id, and the count last sent to the
/// shell, so only a change goes out.
#[derive(Default)]
struct Needs {
    sessions: HashMap<String, bool>,
    last: usize,
}

pub struct Term {
    pub(crate) manager: SessionManager,
    events: EventChannel,
}

impl Term {
    pub fn new(build: impl FnOnce(Box<dyn Fn(Event) + Send + Sync>) -> SessionManager) -> Term {
        let events: EventChannel = Arc::default();
        let sink = events.clone();
        let needs = Arc::<Mutex<Needs>>::default();
        let manager = build(Box::new(move |event| {
            if let Event::Session { session } = &event {
                crate::toast::session_changed(session);
            }
            if let Event::Settings { settings } = &event {
                autostart_changed(settings.start_with_windows);
            }
            if let Some(app) = APP.get()
                && let Some(count) = count_change(&needs, &event)
            {
                let app = app.clone();
                let main = app.clone();
                let _ = app.run_on_main_thread(move || shell::needs_count(&main, count));
            }
            if let Ok(channel) = sink.lock()
                && let Some(channel) = channel.as_ref()
            {
                let _ = channel.send(event);
            }
        }));
        Term { manager, events }
    }
}

/// Folds a `Session` event into the map; the new count when it changed.
fn count_change(needs: &Mutex<Needs>, event: &Event) -> Option<usize> {
    let Event::Session { session } = event else {
        return None;
    };
    let mut needs = needs.lock().unwrap_or_else(PoisonError::into_inner);
    needs.sessions.insert(
        session.claude_session_id.clone(),
        session.state == SessionState::NeedsYou,
    );
    let count = needs
        .sessions
        .values()
        .filter(|needs_you| **needs_you)
        .count();
    if count == needs.last {
        return None;
    }
    needs.last = count;
    Some(count)
}

/// Every message to the window costs about the same, whatever its size, so the output of this long
/// goes out in one. The first bytes after a silence go out at once.
const BATCH: Duration = Duration::from_millis(4);

#[derive(Default)]
struct Batch {
    state: Mutex<BatchState>,
    ready: Condvar,
}

#[derive(Default)]
struct BatchState {
    bytes: Vec<u8>,
    closed: bool,
}

impl Batch {
    fn lock(&self) -> MutexGuard<'_, BatchState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn close(&self) {
        self.lock().closed = true;
        self.ready.notify_one();
    }

    /// The bytes that came since the last call; `None` when the view is gone.
    fn next(&self) -> Option<Vec<u8>> {
        let mut state = self.lock();
        while state.bytes.is_empty() && !state.closed {
            state = self
                .ready
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
        (!state.closed).then(|| std::mem::take(&mut state.bytes))
    }
}

struct ChannelView(Arc<Batch>);

impl ChannelView {
    fn new(channel: Channel<InvokeResponseBody>) -> std::io::Result<ChannelView> {
        let batch = Arc::<Batch>::default();
        let view = ChannelView(batch.clone());
        thread::Builder::new()
            .name("den-view".into())
            .spawn(move || {
                while let Some(bytes) = batch.next() {
                    if channel.send(InvokeResponseBody::Raw(bytes)).is_err() {
                        batch.close();
                        return;
                    }
                    thread::sleep(BATCH);
                }
            })?;
        Ok(view)
    }
}

impl View for ChannelView {
    fn bytes(&mut self, chunk: &[u8]) -> bool {
        let mut state = self.0.lock();
        state.bytes.extend_from_slice(chunk);
        self.0.ready.notify_one();
        !state.closed
    }
}

impl Drop for ChannelView {
    fn drop(&mut self) {
        self.0.close();
    }
}

fn text<E: ToString>(error: E) -> String {
    error.to_string()
}

#[tauri::command(async)]
pub fn terminal_start(term: State<'_, Term>, request: StartRequest) -> Result<Started, String> {
    term.manager.start(request).map_err(text)
}

#[tauri::command(async)]
pub fn terminal_list(term: State<'_, Term>) -> Result<Vec<TerminalInfo>, String> {
    Ok(term.manager.list())
}

#[tauri::command(async)]
pub fn terminal_stored(term: State<'_, Term>) -> Result<Vec<SessionRecord>, String> {
    Ok(term.manager.stored())
}

#[tauri::command(async)]
pub fn terminal_resize(
    term: State<'_, Term>,
    id: TerminalId,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    term.manager.resize(id, cols, rows).map_err(text)
}

#[tauri::command(async)]
pub fn terminal_kill(term: State<'_, Term>, id: TerminalId) -> Result<(), String> {
    term.manager.kill(id).map_err(text)
}

#[tauri::command(async)]
pub fn terminal_forget(term: State<'_, Term>, id: TerminalId) -> Result<(), String> {
    term.manager.forget(id).map_err(text)
}

#[tauri::command(async)]
pub fn terminal_detach(term: State<'_, Term>, id: TerminalId) -> Result<(), String> {
    term.manager.detach(id).map_err(text)
}

#[tauri::command(async)]
pub fn terminal_ack(term: State<'_, Term>, id: TerminalId, bytes: u64) -> Result<(), String> {
    term.manager.ack(id, bytes).map_err(text)
}

#[tauri::command(async)]
pub fn terminal_attach(
    term: State<'_, Term>,
    id: TerminalId,
    channel: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let view = ChannelView::new(channel).map_err(text)?;
    term.manager.attach(id, view).map_err(text)
}

#[tauri::command(async)]
pub fn terminal_input(term: State<'_, Term>, request: Request<'_>) -> Result<(), String> {
    let id: TerminalId = request
        .headers()
        .get("den-terminal")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok())
        .ok_or("missing or invalid den-terminal header")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("terminal_input needs a raw body".into());
    };
    // The queue is full: the page sends the same bytes again a moment later.
    term.manager.write(id, bytes).map_err(|error| {
        if error.kind() == std::io::ErrorKind::WouldBlock {
            "busy".into()
        } else {
            text(error)
        }
    })
}

#[tauri::command(async)]
pub fn core_events(term: State<'_, Term>, channel: Channel<Event>) -> Result<(), String> {
    *term.events.lock().map_err(text)? = Some(channel);
    Ok(())
}

/// The page's start: events go to `channel` from now on, then the snapshot is taken, so no change
/// falls between the two. Events with a `rev` at or below the snapshot's are already in it.
#[tauri::command(async)]
pub fn den_connect(term: State<'_, Term>, channel: Channel<Event>) -> Result<Snapshot, String> {
    *term.events.lock().map_err(text)? = Some(channel);
    Ok(term.manager.snapshot())
}

#[tauri::command(async)]
pub fn session_new(term: State<'_, Term>, request: NewSession) -> Result<Started, String> {
    term.manager.new_session(request).map_err(text)
}

#[tauri::command(async)]
pub fn session_resume(
    term: State<'_, Term>,
    claude_session_id: String,
    cols: u16,
    rows: u16,
) -> Result<Started, String> {
    term.manager
        .resume_session(&claude_session_id, cols, rows)
        .map_err(text)
}

#[tauri::command(async)]
pub fn session_answer(term: State<'_, Term>, id: TerminalId, answer: Answer) -> Result<(), String> {
    term.manager.answer(id, answer).map_err(text)
}

#[tauri::command(async)]
pub fn session_seen(term: State<'_, Term>, claude_session_id: String) -> Result<(), String> {
    term.manager.mark_seen(&claude_session_id).map_err(text)
}

#[tauri::command(async)]
pub fn ui_save(term: State<'_, Term>, ui: serde_json::Value) -> Result<(), String> {
    term.manager.save_ui(ui).map_err(text)
}

#[tauri::command(async)]
pub fn settings_set(term: State<'_, Term>, patch: serde_json::Value) -> Result<Settings, String> {
    term.manager.settings_set(&patch).map_err(text)
}

#[tauri::command(async)]
pub fn cc_read(
    term: State<'_, Term>,
    account: Option<String>,
    cwd: Option<String>,
) -> Result<ClaudeConfig, String> {
    term.manager
        .claude_config(account.as_deref(), cwd.as_deref())
        .map_err(text)
}

#[tauri::command(async)]
pub fn cc_write(
    term: State<'_, Term>,
    account: Option<String>,
    cwd: Option<String>,
    write: CcWrite,
) -> Result<Option<String>, String> {
    term.manager
        .claude_config_write(account.as_deref(), cwd.as_deref(), &write)
        .map(|backup| backup.map(|path| path.display().to_string()))
        .map_err(text)
}

#[tauri::command(async)]
pub fn account_list(term: State<'_, Term>) -> Vec<AccountInfo> {
    term.manager.accounts_with_status()
}

#[tauri::command(async)]
pub fn account_add(
    term: State<'_, Term>,
    name: String,
    config_dir: String,
) -> Result<Vec<AccountInfo>, String> {
    term.manager.account_add(&name, &config_dir).map_err(text)
}

#[tauri::command(async)]
pub fn account_remove(term: State<'_, Term>, id: String) -> Result<Vec<AccountInfo>, String> {
    term.manager.account_remove(&id).map_err(text)
}

#[tauri::command(async)]
pub fn edit_done(
    term: State<'_, Term>,
    token: String,
    content: Option<String>,
) -> Result<(), String> {
    term.manager.edit_done(&token, content).map_err(text)
}

#[tauri::command(async)]
pub fn edit_external(term: State<'_, Term>, token: String) -> Result<(), String> {
    term.manager.edit_external(&token).map_err(text)
}

#[tauri::command(async)]
pub fn session_images(
    term: State<'_, Term>,
    claude_session_id: String,
) -> Result<Vec<den_core::api::ImageInfo>, String> {
    term.manager
        .session_images(&claude_session_id)
        .map_err(text)
}

#[tauri::command(async)]
pub fn session_image(
    term: State<'_, Term>,
    claude_session_id: String,
    index: u32,
) -> Result<String, String> {
    term.manager
        .session_image(&claude_session_id, index)
        .map_err(text)
}

/// Opens a link from a session: a web address in the default browser, a file or folder in
/// Explorer (a relative path is aimed from `cwd`). Nothing is ever run.
#[tauri::command(async)]
pub fn link_open(cwd: Option<String>, target: String) -> Result<(), String> {
    match link_kind(cwd.as_deref().map(Path::new), &target)? {
        LinkKind::Web(_) => Command::new("explorer.exe")
            .arg(&target)
            .spawn()
            .map(|_child| ())
            .map_err(text),
        LinkKind::Path(path) => open_explorer(&path),
    }
}

#[tauri::command(async)]
pub fn claude_find(term: State<'_, Term>) -> Option<String> {
    term.manager.claude_find()
}

#[tauri::command(async)]
pub fn claude_choose(term: State<'_, Term>, path: String) -> Result<String, String> {
    term.manager.claude_choose(&path).map_err(text)
}

#[tauri::command(async)]
pub fn uninstall_info() -> Result<den_core::api::UninstallInfo, String> {
    let store = den_core::store::Store::open().map_err(text)?;
    den_core::uninstall::info(store.dir()).map_err(text)
}

#[tauri::command(async)]
pub fn uninstall_apply(
    undo: Vec<String>,
    remove_den_files: bool,
) -> Result<den_core::api::UninstallResult, String> {
    let store = den_core::store::Store::open().map_err(text)?;
    den_core::uninstall::apply(store.dir(), &undo, remove_den_files).map_err(text)
}

/// Ends the uninstall window: exit code 2 tells the Windows uninstaller to stop, 0 to go on.
#[tauri::command]
pub fn uninstall_exit(app: tauri::AppHandle, cancelled: bool) {
    app.exit(if cancelled { 2 } else { 0 });
}

/// What a link target turned out to be.
#[derive(Debug, PartialEq, Eq)]
enum LinkKind {
    /// A web address, opened in the default browser.
    Web(Url),
    /// A file or folder, revealed in Explorer.
    Path(PathBuf),
}

/// Classifies a link target: a web address, or a path on disk (a relative one from `cwd`).
fn link_kind(cwd: Option<&Path>, target: &str) -> Result<LinkKind, String> {
    const REFUSED: &str = "Den opens only web addresses and files";
    if starts_with_ci(target, "http://") || starts_with_ci(target, "https://") {
        let url = Url::parse(target).map_err(|_| REFUSED.to_string())?;
        if url.host_str().is_none() || target.contains(' ') {
            return Err(REFUSED.into());
        }
        return Ok(LinkKind::Web(url));
    }
    let path = if starts_with_ci(target, "file:///") {
        Url::parse(target)
            .map_err(|_| REFUSED.to_string())?
            .to_file_path()
            .map_err(|()| REFUSED.to_string())?
    } else if scheme(target).is_some() {
        return Err(REFUSED.into());
    } else {
        let path = Path::new(target);
        if path.is_absolute() {
            path.to_path_buf()
        } else {
            cwd.ok_or("no working folder for this path")?.join(path)
        }
    };
    if !path.exists() {
        return Err("not found".into());
    }
    Ok(LinkKind::Path(path))
}

/// `true` when `target` begins with `prefix`, whatever the case.
fn starts_with_ci(target: &str, prefix: &str) -> bool {
    target
        .get(..prefix.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(prefix))
}

/// The scheme `target` starts with, when it has one. A single letter is a drive (`C:\...`), not
/// a scheme; neither is it one when the head holds a slash or a backslash.
fn scheme(target: &str) -> Option<&str> {
    let (head, _) = target.split_once(':')?;
    let first = head.as_bytes().first()?;
    (head.len() >= 2
        && first.is_ascii_alphabetic()
        && head
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.')))
    .then_some(head)
}

/// Opens a path in Explorer: a folder opens, a file is selected; nothing is ever run.
fn open_explorer(path: &Path) -> Result<(), String> {
    let mut explorer = Command::new("explorer.exe");
    if path.is_dir() {
        explorer.arg(path);
    } else if path.is_file() {
        let mut select = OsString::from("/select,");
        select.push(path);
        explorer.arg(select);
    } else {
        return Err("not found".into());
    }
    explorer.spawn().map(|_child| ()).map_err(text)
}

#[tauri::command(async)]
pub fn account_sign(term: State<'_, Term>, id: String, sign_in: bool) -> Result<(), String> {
    term.manager.account_sign(&id, sign_in).map_err(text)
}

#[tauri::command(async)]
pub fn folders_list(term: State<'_, Term>, workspace: String) -> Result<Vec<FolderInfo>, String> {
    Ok(term.manager.folders(&workspace))
}

/// The page tells which session's tab is selected, so its own changes do not notify.
#[tauri::command]
pub fn session_front(claude_session_id: Option<String>) {
    crate::toast::set_front(claude_session_id);
}

#[tauri::command(async)]
pub fn session_act(
    term: State<'_, Term>,
    id: TerminalId,
    action: TypedAction,
) -> Result<ActResult, String> {
    term.manager.act(id, action).map_err(text)
}

#[tauri::command(async)]
pub fn session_act_cancel(term: State<'_, Term>, id: TerminalId) -> Result<(), String> {
    term.manager.act_cancel(id).map_err(text)
}

#[tauri::command(async)]
pub fn inspector_get(term: State<'_, Term>, claude_session_id: String) -> Option<Inspector> {
    term.manager.inspector(&claude_session_id)
}

#[tauri::command(async)]
pub fn job_start(
    term: State<'_, Term>,
    claude_session_id: String,
    command: String,
) -> Result<JobInfo, String> {
    term.manager
        .job_start(&claude_session_id, &command)
        .map_err(text)
}

#[tauri::command(async)]
pub fn job_stop(term: State<'_, Term>, job: u32) -> Result<(), String> {
    term.manager.job_stop(job).map_err(text)
}

#[tauri::command(async)]
pub fn job_output(term: State<'_, Term>, job: u32) -> Result<String, String> {
    term.manager.job_output(job).map_err(text)
}

#[tauri::command(async)]
pub fn session_export(
    term: State<'_, Term>,
    claude_session_id: String,
    file: String,
) -> Result<String, String> {
    term.manager.export(&claude_session_id, &file).map_err(text)
}

#[tauri::command(async)]
pub fn btw_remove(term: State<'_, Term>, claude_session_id: String, ids: Vec<u32>) {
    term.manager.btw_remove(&claude_session_id, &ids);
}

#[tauri::command]
pub async fn files_list(cwd: String, query: String) -> Vec<String> {
    den_core::folders::files_list(Path::new(&cwd), &query)
}

#[tauri::command(async)]
pub fn path_open(path: String) -> Result<(), String> {
    open_explorer(Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("den-link-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_web_link_with_https_is_web() {
        let kind = link_kind(None, "https://example.com/den").unwrap();
        assert!(matches!(kind, LinkKind::Web(url) if url.as_str() == "https://example.com/den"));
    }

    #[test]
    fn a_web_link_is_web_whatever_the_scheme_case() {
        let kind = link_kind(None, "HTTP://x.y").unwrap();
        assert!(matches!(kind, LinkKind::Web(_)));
    }

    #[test]
    fn a_relative_link_is_a_path_from_cwd() {
        let dir = temp_folder("relative");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "hello").unwrap();
        let kind = link_kind(Some(&dir), "notes.txt").unwrap();
        assert_eq!(kind, LinkKind::Path(file));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_relative_link_without_cwd_is_refused() {
        assert!(link_kind(None, "notes.txt").is_err());
    }

    #[test]
    fn an_unknown_scheme_link_is_refused() {
        assert_eq!(
            link_kind(None, "mailto:a@b.c").unwrap_err(),
            "Den opens only web addresses and files"
        );
    }

    #[test]
    fn a_web_link_with_a_space_is_refused() {
        assert!(link_kind(None, "https://exa mple.com").is_err());
    }

    #[test]
    fn a_file_link_becomes_a_path() {
        let kind = link_kind(None, "file:///C:/Windows").unwrap();
        assert_eq!(kind, LinkKind::Path(PathBuf::from(r"C:\Windows")));
    }
}
