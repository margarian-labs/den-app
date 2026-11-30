//! Finds the installed Claude Code, starts programs in pseudo consoles and keeps the list of them.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::{self, Read};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::thread;
use std::time::{Duration, Instant};

use crate::api::{
    AccountInfo, Answer, CcWrite, ClaudeConfig, Event, FolderInfo, JobInfo, NeedsRequest,
    NewSession, SessionInfo, SessionState, Settings, Snapshot, StartRequest, Started, StatusLine,
    TerminalId, TerminalInfo, TypedAction, WorkspaceInfo,
};
use crate::hooks::{HookMessage, HookServer};
use crate::jobs::Jobs;
use crate::output::{EventSink, OutputHub, View, lock};
use crate::sleep::{self, Awake};
use crate::state::{self, Change};
use crate::status::{Found, REPLY, Scan};
use crate::store::{DenFile, SessionRecord, Store, Workspace};
use den_pty::{ConptySource, Exit, OutputSink, Pty, Size, SpawnOptions};

const REMOVED_VARIABLES: [&str; 3] = ["WT_SESSION", "TERM_PROGRAM", "TERM_PROGRAM_VERSION"];
const MAX_SIZE: u16 = 1000;
const GENERAL: &str = "general";

fn env_value<'a>(env: &'a [(OsString, OsString)], name: &str) -> Option<&'a OsString> {
    env.iter()
        .find(|(key, _)| key.to_string_lossy().eq_ignore_ascii_case(name))
        .map(|(_, value)| value)
}

/// The installed Claude Code: the `claude.exe` found first by this order.
/// 1. The variable `DEN_CLAUDE` (a full path), when the file exists.
/// 2. `%USERPROFILE%\.local\bin\claude.exe` (the native installer).
/// 3. The first directory on PATH with a `claude.exe`, or with a `claude.cmd` whose npm package has
///    `node_modules\@anthropic-ai\claude-code\bin\claude.exe` beside it.
pub fn find_claude(env: &[(OsString, OsString)]) -> Option<PathBuf> {
    if let Some(path) = env_value(env, "DEN_CLAUDE")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .filter(|path| path.is_file())
    {
        return Some(path);
    }
    if let Some(home) = env_value(env, "USERPROFILE").filter(|value| !value.is_empty()) {
        let path = Path::new(home)
            .join(".local")
            .join("bin")
            .join("claude.exe");
        if path.is_file() {
            return Some(path);
        }
    }
    let path_list = env_value(env, "PATH")?;
    for dir in std::env::split_paths(path_list) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let exe = dir.join("claude.exe");
        if exe.is_file() {
            return Some(exe);
        }
        if dir.join("claude.cmd").is_file() {
            let npm_exe = dir
                .join("node_modules")
                .join("@anthropic-ai")
                .join("claude-code")
                .join("bin")
                .join("claude.exe");
            if npm_exe.is_file() {
                return Some(npm_exe);
            }
        }
    }
    None
}

/// The environment Den gives a program: `base` without `WT_SESSION`, `TERM_PROGRAM` and
/// `TERM_PROGRAM_VERSION`, then `changes` applied (an empty value removes the variable; names are
/// matched without regard to case). Sorted by name, as Windows wants it.
pub fn program_env(
    base: impl Iterator<Item = (OsString, OsString)>,
    changes: &[(String, String)],
) -> Vec<(OsString, OsString)> {
    let key = |name: &std::ffi::OsStr| name.to_string_lossy().to_uppercase();
    let mut vars: BTreeMap<String, (OsString, OsString)> = BTreeMap::new();
    for (name, value) in base {
        let upper = key(&name);
        if !REMOVED_VARIABLES.contains(&upper.as_str()) {
            vars.insert(upper, (name, value));
        }
    }
    for (name, value) in changes {
        let upper = name.to_uppercase();
        if value.is_empty() {
            vars.remove(&upper);
        } else {
            vars.insert(upper, (OsString::from(name), OsString::from(value)));
        }
    }
    vars.into_values().collect()
}

fn not_found(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, message.into())
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

type Events = Arc<dyn Fn(Event) + Send + Sync>;
type BaseEnv = Arc<dyn Fn() -> Vec<(OsString, OsString)> + Send + Sync>;

trait Running: Send {
    fn pid(&self) -> u32;
    fn write(&self, bytes: &[u8]) -> io::Result<()>;
    fn resize(&self, size: Size) -> io::Result<()>;
    fn kill(&self) -> io::Result<()>;
}

trait Spawner: Send + Sync {
    fn spawn(
        &self,
        options: SpawnOptions,
        sink: Box<dyn OutputSink>,
    ) -> io::Result<Box<dyn Running>>;
}

struct BoxedSink(Box<dyn OutputSink>);

impl OutputSink for BoxedSink {
    fn output(&mut self, bytes: &[u8]) {
        self.0.output(bytes);
    }

    fn exited(&mut self, exit: Exit) {
        self.0.exited(exit);
    }
}

impl Running for Pty {
    fn pid(&self) -> u32 {
        Pty::pid(self)
    }

    fn write(&self, bytes: &[u8]) -> io::Result<()> {
        Pty::write(self, bytes)
    }

    fn resize(&self, size: Size) -> io::Result<()> {
        Pty::resize(self, size)
    }

    fn kill(&self) -> io::Result<()> {
        Pty::kill(self)
    }
}

struct PtySpawner;

impl Spawner for PtySpawner {
    fn spawn(
        &self,
        options: SpawnOptions,
        sink: Box<dyn OutputSink>,
    ) -> io::Result<Box<dyn Running>> {
        Ok(Box::new(Pty::spawn(options, BoxedSink(sink))?))
    }
}

/// Where the core's answers to the program's queries go. The program can ask before its terminal
/// is registered; those answers wait here until it is.
#[derive(Default)]
struct Answers {
    terminal: Weak<Terminal>,
    owed: usize,
}

impl Answers {
    fn send(&mut self, count: usize) {
        match self.terminal.upgrade() {
            Some(terminal) => {
                let running = lock(&terminal.running);
                for _ in 0..count {
                    let _ = running.write(REPLY);
                }
            }
            None => self.owed += count,
        }
    }

    fn connect(&mut self, terminal: &Arc<Terminal>) {
        self.terminal = Arc::downgrade(terminal);
        let owed = std::mem::take(&mut self.owed);
        self.send(owed);
    }
}

struct HubSink {
    id: TerminalId,
    hub: OutputHub,
    status: Arc<Mutex<Status>>,
    events: Events,
    scan: Scan,
    found: Vec<Found>,
    answers: Arc<Mutex<Answers>>,
    inner: Weak<Inner>,
}
impl OutputSink for HubSink {
    fn output(&mut self, bytes: &[u8]) {
        self.scan.feed(bytes, &mut self.found);
        for found in std::mem::take(&mut self.found) {
            match found {
                Found::Query => lock(&self.answers).send(1),
                Found::Report(report) => {
                    if let Some(change) = state::from_report(&report) {
                        let was = lock(&self.status).state.0;
                        let changed =
                            set_state(&self.status, &self.events, self.id, change.clone());
                        setup::report_state(&self.status, &self.events, self.id, was, change.0);
                        if changed && let Some(inner) = self.inner.upgrade() {
                            let terminal = lock(&inner.registry).terminals.get(&self.id).cloned();
                            if let Some(terminal) = terminal {
                                if was == SessionState::NeedsYou
                                    && change.0 != SessionState::NeedsYou
                                {
                                    *lock(&terminal.request) = None;
                                }
                                inner.after_change(&terminal, change.0);
                                inner.flush_pending(&terminal);
                            }
                        }
                    }
                }
            }
        }
        self.hub.push(bytes);
    }

    fn exited(&mut self, exit: Exit) {
        lock(&self.status).exit_code = Some(exit.code);
        self.hub.close();
        (self.events)(Event::Exited {
            id: self.id,
            code: exit.code,
        });
        if let Some(inner) = self.inner.upgrade() {
            inner.close_edits(self.id);
            let terminal = lock(&inner.registry).terminals.get(&self.id).cloned();
            if let Some(terminal) = terminal {
                inner.send_terminal_row(&terminal);
                if let Some(id) = lock(&terminal.claude_session_id).clone() {
                    inner.jobs.stop_all(&id);
                }
            }
        }
    }
}

struct Status {
    cols: u16,
    rows: u16,
    exit_code: Option<u32>,
    state: Change,
    /// Den's hooks went into this terminal's `--settings` and no HTTP hook arrived yet.
    hooks: bool,
    /// The page was told this terminal's hooks never arrived, and not told the opposite yet.
    hooks_blocked: bool,
    /// Whole turns seen while `hooks` was still waiting; startup can show one without a prompt.
    turns_without_hooks: u8,
}

/// The camelCase name of a state, as the store keeps it.
fn state_name(state: SessionState) -> &'static str {
    match state {
        SessionState::Starting => "starting",
        SessionState::Idle => "idle",
        SessionState::Working => "working",
        SessionState::NeedsYou => "needsYou",
        SessionState::Done => "done",
        SessionState::Error => "error",
        SessionState::Ended => "ended",
        SessionState::Asleep => "asleep",
    }
}

fn state_from_name(name: &str) -> SessionState {
    match name {
        "starting" => SessionState::Starting,
        "idle" => SessionState::Idle,
        "working" => SessionState::Working,
        "needsYou" => SessionState::NeedsYou,
        "done" => SessionState::Done,
        "error" => SessionState::Error,
        "asleep" => SessionState::Asleep,
        _ => SessionState::Ended,
    }
}

fn path_parts(path: &Path) -> Vec<String> {
    path.components()
        .map(|part| part.as_os_str().to_string_lossy().to_lowercase())
        .collect()
}

/// The id of the workspace whose folder holds `cwd` (the longest folder wins), else "general".
fn workspace_for(workspaces: &[Workspace], cwd: &Path) -> String {
    let cwd = path_parts(cwd);
    let mut best: Option<(usize, &str)> = None;
    for workspace in workspaces {
        for folder in &workspace.folders {
            let folder = path_parts(folder);
            if !folder.is_empty()
                && cwd.starts_with(&folder)
                && best.is_none_or(|(length, _)| folder.len() > length)
            {
                best = Some((folder.len(), workspace.id.as_str()));
            }
        }
    }
    best.map_or_else(|| GENERAL.to_string(), |(_, id)| id.to_string())
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

/// Tells the window only when the state or its text changed; true then. Nothing leaves `Asleep`:
/// a late status report or hook of the stopped process must not wake it in the list.
fn set_state(status: &Mutex<Status>, events: &Events, id: TerminalId, change: Change) -> bool {
    let mut status = lock(status);
    if status.state == change || status.state.0 == SessionState::Asleep {
        return false;
    }
    status.state = change.clone();
    drop(status);
    let (state, detail) = change;
    events(Event::State { id, state, detail });
    true
}

struct Terminal {
    pid: u32,
    cwd: PathBuf,
    started: u64,
    account: Option<String>,
    claude_session_id: Mutex<Option<String>>,
    request: Mutex<Option<NeedsRequest>>,
    name: Mutex<Option<String>>,
    status_line: Mutex<Option<StatusLine>>,
    hub: OutputHub,
    running: Mutex<Box<dyn Running>>,
    status: Arc<Mutex<Status>>,
    quiet_since: Mutex<Instant>,
    awake: Mutex<Awake>,
    pending: Mutex<Option<TypedAction>>,
    transcript: Mutex<Option<PathBuf>>,
}

struct Registry {
    next_id: TerminalId,
    terminals: BTreeMap<TerminalId, Arc<Terminal>>,
}

struct Inner {
    conpty: ConptySource,
    events: Events,
    spawner: Box<dyn Spawner>,
    base_env: BaseEnv,
    registry: Mutex<Registry>,
    hooks: OnceLock<HookServer>,
    sleep: Mutex<Option<SleepPolicy>>,
    sleeper: AtomicBool,
    store: Mutex<Option<Store>>,
    next_rev: AtomicU64,
    emit: Mutex<()>,
    inspections: inspect::Inspections,
    jobs: Jobs,
    /// Files Den itself wrote (their comparable path and when); a `ConfigChange` for one is Den's
    /// own write coming back.
    den_writes: Mutex<Vec<(String, Instant)>>,
    /// Paths a `ConfigChange` already reported, and when; every open session reports the same file.
    config_changes: Mutex<Vec<(String, Instant)>>,
    /// Open prompt edits (Ctrl+G) by token: the terminal and the file Claude Code opened.
    edits: Mutex<BTreeMap<String, (TerminalId, PathBuf)>>,
}

/// A path for Den's own comparisons: `\` and `/` count the same, and case does not.
fn comparable_path(path: &str) -> String {
    path.replace('/', "\\").to_lowercase()
}

/// Drops the entries of `records` older than 10 s.
fn drop_stale(records: &mut Vec<(String, Instant)>, now: Instant) {
    records.retain(|(_, at)| now.duration_since(*at) < Duration::from_secs(10));
}

/// Whether `path` (comparable) is in `records` since at most `window` ago.
fn recorded(records: &[(String, Instant)], path: &str, now: Instant, window: Duration) -> bool {
    records
        .iter()
        .any(|(recorded, at)| recorded == path && now.duration_since(*at) < window)
}

/// How the sleeper decides. `after` of `None` or zero turns the rule off.
#[derive(Clone, Copy, Debug)]
pub struct SleepPolicy {
    pub after: Option<Duration>,
    pub every: Duration,
}

impl Inner {
    fn on_hook(&self, message: HookMessage) {
        #[cfg(debug_assertions)]
        if let Some(path) = std::env::var_os("DEN_HOOK_LOG") {
            use std::io::Write;
            let line = serde_json::json!({ "event": message.event, "body": message.body });
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
            {
                let _ = writeln!(file, "{line}");
            }
        }
        let terminal = lock(&self.registry)
            .terminals
            .get(&message.terminal)
            .cloned();
        if message.event != "SessionStart"
            && let Some(terminal) = &terminal
        {
            setup::hook_arrived(&terminal.status, &self.events, message.terminal);
        }
        if message.event == "ConfigChange" {
            self.on_config_change(&message.body);
            return;
        }
        if message.event == "Edit" {
            self.on_edit(&message);
            return;
        }
        let Some(terminal) = terminal else {
            return;
        };
        if let Some(path) = message
            .body
            .get("transcript_path")
            .and_then(|value| value.as_str())
            .filter(|path| !path.is_empty())
        {
            *lock(&terminal.transcript) = Some(PathBuf::from(path));
        }
        let mut moved_from = None;
        let mut dirty = false;
        match message.event.as_str() {
            "SessionStart" => {
                let id = message
                    .body
                    .get("session_id")
                    .and_then(|value| value.as_str())
                    .filter(|id| !id.is_empty());
                if let Some(id) = id {
                    let mut current = lock(&terminal.claude_session_id);
                    if current.as_deref() != Some(id) {
                        moved_from = current.replace(id.to_string());
                        drop(current);
                        *lock(&terminal.name) = None;
                        *lock(&terminal.request) = None;
                        self.record_start(&terminal);
                        dirty = true;
                    }
                }
            }
            "UserPromptSubmit" => {
                let mut awake = lock(&terminal.awake);
                awake.unsent = false;
                awake.away = message
                    .body
                    .get("prompt")
                    .and_then(|prompt| prompt.as_str())
                    .map(sleep::away_from_prompt)
                    .unwrap_or(false);
            }
            "Stop" => {
                let listed = |key: &str| {
                    message
                        .body
                        .get(key)
                        .and_then(|value| value.as_array())
                        .is_some_and(|values| !values.is_empty())
                };
                lock(&terminal.awake).background =
                    listed("background_tasks") || listed("session_crons");
            }
            _ => {}
        }
        if message.event == "StatusLine" {
            let mut slot = lock(&terminal.status_line);
            let mut parsed = crate::statusline::parse(&message.body);
            parsed.permission_mode = slot.as_ref().and_then(|line| line.permission_mode.clone());
            if slot.as_ref() != Some(&parsed) {
                *slot = Some(parsed);
                dirty = true;
            }
        }
        if let Some(mode) = message
            .body
            .get("permission_mode")
            .and_then(|value| value.as_str())
        {
            let mut slot = lock(&terminal.status_line);
            let line = slot.get_or_insert_with(StatusLine::default);
            if line.permission_mode.as_deref() != Some(mode) {
                line.permission_mode = Some(mode.to_string());
                dirty = true;
            }
        }
        let title_key = if message.event == "StatusLine" {
            "session_name"
        } else {
            "session_title"
        };
        if let Some(title) = message
            .body
            .get(title_key)
            .and_then(|value| value.as_str())
            .filter(|title| !title.is_empty())
            && lock(&terminal.name).as_deref() != Some(title)
        {
            *lock(&terminal.name) = Some(title.to_string());
            self.save_name(&terminal, title);
            dirty = true;
        }
        if let Some(request) = state::request_from_hook(&message.event, &message.body) {
            *lock(&terminal.request) = Some(request);
            dirty = true;
        }
        let mut changed = false;
        if let Some(change) = state::from_hook(&message.event, &message.body) {
            let was = lock(&terminal.status).state.0;
            changed = set_state(
                &terminal.status,
                &self.events,
                message.terminal,
                change.clone(),
            );
            if changed {
                if was == SessionState::NeedsYou && change.0 != SessionState::NeedsYou {
                    *lock(&terminal.request) = None;
                }
                self.record_change(&terminal, change.0);
                self.flush_pending(&terminal);
            }
        }
        if let Some(old) = moved_from {
            self.send_row(&old);
        }
        if changed || dirty {
            self.send_terminal_row(&terminal);
        }
        self.feed_inspector(&terminal, &message);
    }

    /// A `ConfigChange` hook: one Claude Code config file changed outside Den. Every open session
    /// reports the same file, and Den's own writes come back the same way; both are dropped.
    fn on_config_change(&self, body: &serde_json::Value) {
        let Some(path) = body.get("file_path").and_then(|path| path.as_str()) else {
            return;
        };
        let key = comparable_path(path);
        let now = Instant::now();
        if recorded(&lock(&self.den_writes), &key, now, Duration::from_secs(5)) {
            return;
        }
        {
            let mut seen = lock(&self.config_changes);
            if recorded(&seen, &key, now, Duration::from_secs(2)) {
                return;
            }
            drop_stale(&mut seen, now);
            seen.push((key, now));
        }
        (self.events)(Event::ClaudeConfig {
            path: path.to_string(),
        });
    }

    /// Remembers `path` as written by Den itself, so its `ConfigChange` is not news.
    fn record_den_write(&self, path: &str) {
        let now = Instant::now();
        let mut writes = lock(&self.den_writes);
        drop_stale(&mut writes, now);
        writes.push((comparable_path(path), now));
    }

    /// The quiet clock starts now; every state change calls this.
    fn reset_quiet(&self, terminal: &Terminal) {
        *lock(&terminal.quiet_since) = Instant::now();
    }

    /// The quiet clock and the store, after a state change of `terminal`.
    fn record_change(&self, terminal: &Terminal, state: SessionState) {
        self.reset_quiet(terminal);
        self.note_state(terminal, state);
    }

    /// Runs after a state change of `terminal`: the quiet clock, the store and the page.
    fn after_change(&self, terminal: &Terminal, state: SessionState) {
        self.record_change(terminal, state);
        self.send_terminal_row(terminal);
    }

    /// Changes the stored record of a session; false when there is none.
    fn update_record(&self, id: &str, change: impl FnOnce(&mut SessionRecord)) -> bool {
        let mut store = lock(&self.store);
        let Some(store) = store.as_mut() else {
            return false;
        };
        let mut file = store.load_sessions();
        let Some(record) = file.sessions.iter_mut().find(|record| record.id == id) else {
            return false;
        };
        let before = record.clone();
        change(record);
        if *record != before
            && let Err(error) = store.save_sessions(&file)
        {
            eprintln!("Den: the session store was not saved: {error}");
        }
        true
    }

    fn save_name(&self, terminal: &Terminal, name: &str) {
        let Some(id) = lock(&terminal.claude_session_id).clone() else {
            return;
        };
        self.update_record(&id, |record| record.name = Some(name.to_string()));
    }

    /// The terminal that holds a Claude Code session id; a running one wins over an ended one.
    fn find_terminal(&self, id: &str) -> Option<(TerminalId, Arc<Terminal>)> {
        lock(&self.registry)
            .terminals
            .iter()
            .filter(|(_, terminal)| lock(&terminal.claude_session_id).as_deref() == Some(id))
            .max_by_key(|(tid, terminal)| (lock(&terminal.status).exit_code.is_none(), **tid))
            .map(|(tid, terminal)| (*tid, terminal.clone()))
    }

    /// The row of one Claude Code session id: its record, and its terminal's live state when a
    /// terminal holds it. `None` when neither exists.
    fn build_row(
        &self,
        id: &str,
        record: Option<SessionRecord>,
        workspaces: &[Workspace],
    ) -> Option<SessionInfo> {
        let live = self.find_terminal(id);
        if record.is_none() && live.is_none() {
            return None;
        }
        let mut row = SessionInfo {
            claude_session_id: id.to_string(),
            terminal: None,
            name: None,
            cwd: String::new(),
            workspace: String::new(),
            state: SessionState::Ended,
            detail: None,
            request: None,
            created: 0,
            last_active: 0,
            seen: false,
            status: None,
            rev: 0,
            chain: None,
            chrome: self.chrome(id),
            transcript_bytes: None,
            last_context_tokens: None,
            handoff: None,
            pending: None,
            remote_control: None,
        };
        let mut cwd = PathBuf::new();
        if let Some(record) = record {
            cwd = record.cwd;
            row.name = record.name;
            row.created = record.created;
            row.last_active = record.last_active;
            row.seen = record.seen;
            row.state = record
                .last_state
                .as_deref()
                .map_or(SessionState::Ended, state_from_name);
        }
        if let Some((tid, terminal)) = &live {
            let (state, detail) = lock(&terminal.status).state.clone();
            if cwd.as_os_str().is_empty() {
                cwd = terminal.cwd.clone();
                row.created = terminal.started;
                row.last_active = terminal.started;
            }
            row.state = state;
            if let Some(name) = lock(&terminal.name).clone() {
                row.name = Some(name);
            }
            if state != SessionState::Asleep {
                row.terminal = Some(*tid);
                row.detail = detail;
                if state == SessionState::NeedsYou {
                    row.request = lock(&terminal.request).clone();
                }
                let mut line = lock(&terminal.status_line).clone().unwrap_or_default();
                line.branch = crate::folders::branch(&cwd);
                row.status = (line != StatusLine::default()).then_some(line);
                row.pending = lock(&terminal.pending).as_ref().map(act::pending_label);
            }
        }
        row.workspace = workspace_for(workspaces, &cwd);
        row.cwd = cwd.display().to_string();
        row.rev = self.next_rev.fetch_add(1, Ordering::SeqCst);
        Some(row)
    }

    /// Sends the current row of a session id to the page, when there is one.
    fn send_row(&self, id: &str) {
        let _emit = lock(&self.emit);
        let (record, workspaces) = {
            let store = lock(&self.store);
            match store.as_ref() {
                Some(store) => (
                    store
                        .load_sessions()
                        .sessions
                        .into_iter()
                        .find(|record| record.id == id),
                    store.load_den().workspaces,
                ),
                None => (None, Vec::new()),
            }
        };
        if let Some(row) = self.build_row(id, record, &workspaces) {
            (self.events)(Event::Session {
                session: Box::new(row),
            });
        }
    }

    fn send_terminal_row(&self, terminal: &Terminal) {
        let id = lock(&terminal.claude_session_id).clone();
        if let Some(id) = id {
            self.send_row(&id);
        }
    }

    /// Adds or replaces the terminal's record, with `lastState` "starting".
    fn record_start(&self, terminal: &Terminal) {
        let Some(id) = lock(&terminal.claude_session_id).clone() else {
            return;
        };
        let now = unix_ms();
        let mut store = lock(&self.store);
        let Some(store) = store.as_mut() else {
            return;
        };
        let mut file = store.load_sessions();
        let earlier = file
            .sessions
            .iter()
            .position(|record| record.id == id)
            .map(|at| file.sessions.remove(at))
            .unwrap_or_default();
        let account = terminal.account.clone().or(earlier.account.clone());
        file.sessions.push(SessionRecord {
            id,
            cwd: terminal.cwd.clone(),
            created: if earlier.created == 0 {
                now
            } else {
                earlier.created
            },
            last_active: now,
            last_state: Some(state_name(SessionState::Starting).to_string()),
            account,
            ..earlier
        });
        if let Err(error) = store.save_sessions(&file) {
            eprintln!("Den: the session store was not saved: {error}");
        }
    }

    /// `lastState` and `lastActive` of the terminal's record, when it has one.
    fn note_state(&self, terminal: &Terminal, state: SessionState) {
        let Some(id) = lock(&terminal.claude_session_id).clone() else {
            return;
        };
        let mut store = lock(&self.store);
        let Some(store) = store.as_mut() else {
            return;
        };
        let mut file = store.load_sessions();
        let Some(record) = file.sessions.iter_mut().find(|record| record.id == id) else {
            return;
        };
        record.last_state = Some(state_name(state).to_string());
        record.last_active = unix_ms();
        if state == SessionState::Done {
            record.seen = false;
        }
        if let Err(error) = store.save_sessions(&file) {
            eprintln!("Den: the session store was not saved: {error}");
        }
    }

    /// Stops one terminal that is due, the way `kill` does, and marks it `Asleep` first.
    fn put_to_sleep(&self, id: TerminalId, terminal: &Terminal) {
        if lock(&terminal.status).exit_code.is_some() {
            return;
        }
        let change = (SessionState::Asleep, None);
        if set_state(&terminal.status, &self.events, id, change.clone()) {
            self.after_change(terminal, change.0);
        }
        let _ = lock(&terminal.running).kill();
    }

    /// Stops every quiet Claude Code terminal that is due.
    fn sleep_round(&self, policy: SleepPolicy) {
        let terminals: Vec<(TerminalId, Arc<Terminal>)> = lock(&self.registry)
            .terminals
            .iter()
            .filter(|(_, terminal)| lock(&terminal.claude_session_id).is_some())
            .map(|(id, terminal)| (*id, terminal.clone()))
            .collect();
        for (id, terminal) in terminals {
            let state = lock(&terminal.status).state.0;
            let quiet_for = lock(&terminal.quiet_since).elapsed();
            let awake = *lock(&terminal.awake);
            if sleep::due(state, quiet_for, policy.after, awake) {
                self.put_to_sleep(id, &terminal);
            }
        }
    }
}

/// A resumed session: `Some(Some(id))` for `--resume <id>`, `Some(None)` for `--continue` or a bare
/// `--resume` (Claude Code picks the session). Claude Code then gets no new `--session-id`.
fn resumed(args: &[String]) -> Option<Option<String>> {
    let at = args
        .iter()
        .position(|arg| matches!(arg.as_str(), "--resume" | "-r" | "--continue" | "-c"))?;
    let named = matches!(args[at].as_str(), "--resume" | "-r");
    Some(
        args.get(at + 1)
            .filter(|next| named && !next.starts_with('-'))
            .cloned(),
    )
}

/// The hook events Den listens to. `SessionStart` takes only command hooks, so it waits for the
/// helper.
const HOOK_EVENTS: [&str; 11] = [
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PermissionRequest",
    "Notification",
    "Stop",
    "StopFailure",
    "SessionEnd",
    "SubagentStart",
    "SubagentStop",
    "ConfigChange",
];
const MATCHED_EVENTS: [&str; 4] = [
    "PreToolUse",
    "PostToolUse",
    "PermissionRequest",
    "Notification",
];

/// The `den-helper.exe` built beside the running `den.exe`, when it exists.
fn helper_path() -> Option<PathBuf> {
    let path = std::env::current_exe()
        .ok()?
        .parent()?
        .join("den-helper.exe");
    path.is_file().then_some(path)
}

/// The environment changes of a Claude Code session: `FORCE_HYPERLINK` always, and, when the
/// Ctrl+G box is on and the helper is there, the `VISUAL` den-helper answers and the edit URL and
/// token it posts to. `VISUAL` is quoted when its path has a space, as a command line needs.
fn edit_env(
    ctrl_g_box: bool,
    helper: Option<&Path>,
    url: Option<&str>,
    token: Option<&str>,
    base: &[(OsString, OsString)],
) -> Vec<(String, String)> {
    let mut changes = vec![("FORCE_HYPERLINK".to_string(), "1".to_string())];
    let (Some(helper), Some(url), Some(token)) = (helper, url, token) else {
        return changes;
    };
    if !ctrl_g_box {
        return changes;
    }
    let helper = helper.display().to_string();
    let visual = if helper.contains(' ') {
        format!("\"{helper}\"")
    } else {
        helper
    };
    changes.push(("VISUAL".to_string(), visual));
    changes.push(("DEN_EDIT_URL".to_string(), url.to_string()));
    changes.push(("DEN_EDIT_TOKEN".to_string(), token.to_string()));
    if let Some(user) = env_value(base, "VISUAL")
        .or_else(|| env_value(base, "EDITOR"))
        .filter(|value| !value.is_empty())
    {
        changes.push((
            "DEN_USER_VISUAL".to_string(),
            user.to_string_lossy().into_owned(),
        ));
    }
    changes
}

/// The settings Claude Code gets with `--settings`: the caller's own (a JSON text or a file, taken
/// out of `args`) with what Den's options ask of a new session and Den's hooks added to each
/// event's list.
fn settings_with_hooks(
    server: &HookServer,
    id: TerminalId,
    helper: Option<&Path>,
    args: &mut Vec<String>,
    options: &crate::store::DenOptions,
) -> io::Result<String> {
    let mut settings = match args.iter().position(|arg| arg == "--settings") {
        Some(at) if at + 1 < args.len() => {
            let given = args.remove(at + 1);
            args.remove(at);
            let text = if given.trim_start().starts_with('{') {
                given
            } else {
                std::fs::read_to_string(&given)?
            };
            serde_json::from_str(&text).map_err(io::Error::other)?
        }
        _ => serde_json::Value::Object(Default::default()),
    };
    let Some(object) = settings.as_object_mut() else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "--settings is not a JSON object",
        ));
    };
    crate::settings::add_to_session_settings(options, object);
    let hooks = object
        .entry("hooks")
        .or_insert_with(|| serde_json::Value::Object(Default::default()));
    let Some(hooks) = hooks.as_object_mut() else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "hooks in --settings is not an object",
        ));
    };
    for event in HOOK_EVENTS {
        let hook = serde_json::json!({
            "type": "http",
            "url": server.url(id, event),
            "headers": { "X-Den-Token": server.token() },
            "timeout": 5,
        });
        let group = if MATCHED_EVENTS.contains(&event) {
            serde_json::json!({ "matcher": "", "hooks": [hook] })
        } else {
            serde_json::json!({ "hooks": [hook] })
        };
        match hooks
            .entry(event)
            .or_insert_with(|| serde_json::Value::Array(Vec::new()))
        {
            serde_json::Value::Array(groups) => groups.push(group),
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    format!("hooks.{event} in --settings is not a list"),
                ));
            }
        }
    }
    if let Some(helper) = helper {
        let command = serde_json::json!({
            "type": "command",
            "command": format!("\"{}\" hook \"{}\" {}", helper.display(), server.url(id, "SessionStart"), server.token()),
            "timeout": 5,
        });
        match hooks
            .entry("SessionStart")
            .or_insert_with(|| serde_json::Value::Array(Vec::new()))
        {
            serde_json::Value::Array(groups) => {
                groups.push(serde_json::json!({ "hooks": [command] }))
            }
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "hooks.SessionStart in --settings is not a list",
                ));
            }
        }
        let own = object.get("statusLine").cloned().or_else(user_status_line);
        let line =
            status_line_through_helper(own, helper, &server.url(id, "StatusLine"), server.token());
        object.insert("statusLine".to_string(), line);
    }
    Ok(settings.to_string())
}

/// The `statusLine` of the user's own Claude Code settings, when there is one.
fn user_status_line() -> Option<serde_json::Value> {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join(".claude"))
        })?;
    let text = std::fs::read_to_string(dir.join("settings.json")).ok()?;
    let settings: serde_json::Value = serde_json::from_str(&text).ok()?;
    settings.get("statusLine").cloned()
}

/// A status line that runs through `den-helper statusline`: Den gets the JSON, and the user's own
/// command (run by bash, as Claude Code runs it) still draws the line.
fn status_line_through_helper(
    own: Option<serde_json::Value>,
    helper: &Path,
    url: &str,
    token: &str,
) -> serde_json::Value {
    let base = format!("\"{}\" statusline \"{url}\" {token}", helper.display());
    let command = own.as_ref().and_then(|line| {
        (line.get("type")?.as_str()? == "command").then_some(line.get("command")?.as_str()?)
    });
    match (own.clone(), command) {
        (Some(mut line), Some(command)) => {
            let quoted = command.replace('\'', "'\\''");
            line["command"] = format!("{base} -- bash -c '{quoted}'").into();
            line
        }
        _ => serde_json::json!({ "type": "command", "command": base }),
    }
}

/// All terminals of this app run.
#[derive(Clone)]
pub struct SessionManager {
    inner: Arc<Inner>,
}

/// The keys that answer a request, as the spikes proved them: Allow is "1"; one option is its digit;
/// several are Space to tick, Down to move, then Right to the Submit tab and Enter.
fn answer_bytes(request: &NeedsRequest, answer: &Answer) -> io::Result<Vec<u8>> {
    match (request, answer) {
        (NeedsRequest::Permission { .. }, Answer::Allow) => Ok(b"1".to_vec()),
        (NeedsRequest::Handoff { .. }, Answer::Handoff { yes }) => Ok(if *yes {
            b"yes\r".to_vec()
        } else {
            b"no\r".to_vec()
        }),
        (NeedsRequest::Question { options, multi, .. }, Answer::Options { picked }) => {
            let mut picked = picked.clone();
            picked.sort_unstable();
            picked.dedup();
            if picked.is_empty() || picked.iter().any(|&at| at as usize >= options.len()) {
                return Err(invalid("the picked options are not in the question"));
            }
            if !multi {
                return match picked.as_slice() {
                    [at] if *at < 9 => Ok(vec![b'1' + *at as u8]),
                    _ => Err(invalid(
                        "a single answer needs one of the first nine options",
                    )),
                };
            }
            let mut bytes = Vec::new();
            let mut cursor = 0;
            for at in picked {
                for _ in cursor..at {
                    bytes.extend_from_slice(b"\x1b[B");
                }
                bytes.push(b' ');
                cursor = at;
            }
            bytes.extend_from_slice(b"\x1b[C\r");
            Ok(bytes)
        }
        _ => Err(invalid("the answer does not fit the request")),
    }
}

fn check_size(cols: u16, rows: u16) -> io::Result<()> {
    if (1..=MAX_SIZE).contains(&cols) && (1..=MAX_SIZE).contains(&rows) {
        Ok(())
    } else {
        Err(invalid("cols and rows must be between 1 and 1000"))
    }
}

impl SessionManager {
    pub fn new(
        conpty: ConptySource,
        events: impl Fn(Event) + Send + Sync + 'static,
    ) -> SessionManager {
        SessionManager::with_parts(
            conpty,
            events,
            Box::new(PtySpawner),
            Arc::new(|| std::env::vars_os().collect()),
        )
    }

    fn with_parts(
        conpty: ConptySource,
        events: impl Fn(Event) + Send + Sync + 'static,
        spawner: Box<dyn Spawner>,
        base_env: BaseEnv,
    ) -> SessionManager {
        let events: Events = Arc::new(events);
        let inner = Arc::new_cyclic(|weak| {
            let callback = {
                let weak = weak.clone();
                move |info: JobInfo| inspect::job_changed(&weak, &info)
            };
            let jobs = Jobs::new(conpty.clone(), Box::new(callback));
            Inner {
                conpty,
                events: events.clone(),
                spawner,
                base_env,
                registry: Mutex::new(Registry {
                    next_id: 1,
                    terminals: BTreeMap::new(),
                }),
                hooks: OnceLock::new(),
                sleep: Mutex::new(None),
                sleeper: AtomicBool::new(false),
                store: Mutex::new(None),
                next_rev: AtomicU64::new(1),
                emit: Mutex::new(()),
                inspections: Arc::default(),
                jobs,
                den_writes: Mutex::new(Vec::new()),
                config_changes: Mutex::new(Vec::new()),
                edits: Mutex::new(BTreeMap::new()),
            }
        });
        SessionManager { inner }
    }

    /// Starts the hook server. Claude Code sessions started after this report to it.
    pub fn start_hooks(&self) -> io::Result<()> {
        let inner = Arc::downgrade(&self.inner);
        let server = HookServer::start(move |message| {
            if let Some(inner) = Weak::upgrade(&inner) {
                inner.on_hook(message);
            }
        })?;
        let _ = self.inner.hooks.set(server);
        Ok(())
    }

    fn terminal(&self, id: TerminalId) -> io::Result<Arc<Terminal>> {
        lock(&self.inner.registry)
            .terminals
            .get(&id)
            .cloned()
            .ok_or_else(|| not_found(format!("terminal {id} not found")))
    }

    /// Starts Claude Code with a fresh `--session-id`, or the named program. The event `Exited`
    /// comes after the last output byte.
    pub fn start(&self, request: StartRequest) -> io::Result<Started> {
        check_size(request.cols, request.rows)?;
        let cwd = PathBuf::from(&request.cwd);
        if !cwd.is_dir() {
            return Err(not_found(format!("folder not found: {}", request.cwd)));
        }
        let base_env = (self.inner.base_env)();
        let den_options = lock(&self.inner.store)
            .as_ref()
            .map(|store| store.load_den().options)
            .unwrap_or_default();
        let helper = helper_path();
        let (program, claude_session_id, new_session) = match &request.program {
            Some(program) => (PathBuf::from(program), None, false),
            None => {
                let program = self
                    .chosen_claude()
                    .ok_or_else(|| not_found("Claude Code was not found"))?;
                match resumed(&request.args) {
                    Some(id) => (program, id, false),
                    None => (program, Some(uuid::Uuid::new_v4().to_string()), true),
                }
            }
        };
        // The registry stays locked across the spawn so ids count up without gaps.
        let mut registry = lock(&self.inner.registry);
        let id = registry.next_id;
        let mut given = request.args.clone();
        let mut env_changes = request.env.clone();
        let server = self.inner.hooks.get();
        let hooks_given = request.program.is_none() && server.is_some();
        if request.program.is_none()
            && let Some(server) = server
        {
            let settings =
                settings_with_hooks(server, id, helper.as_deref(), &mut given, &den_options)?;
            given.push("--settings".into());
            given.push(settings);
        }
        if request.program.is_none() {
            let url = server.map(|server| server.url(id, "Edit"));
            env_changes.extend(edit_env(
                den_options.terminal.ctrl_g_box,
                helper.as_deref(),
                url.as_deref(),
                server.map(|server| server.token()),
                &base_env,
            ));
        }
        let mut args: Vec<OsString> = Vec::new();
        if new_session && let Some(session_id) = &claude_session_id {
            args.push("--session-id".into());
            args.push(session_id.into());
        }
        args.extend(given.iter().map(OsString::from));
        let options = SpawnOptions {
            program,
            args,
            cwd: cwd.clone(),
            env: program_env(base_env.into_iter(), &env_changes),
            size: Size {
                cols: request.cols,
                rows: request.rows,
            },
            source: self.inner.conpty.clone(),
        };

        let events = self.inner.events.clone();
        let hub_events = events.clone();
        let hub_sink: EventSink = Box::new(move |event| hub_events(event));
        let hub = OutputHub::new(id, hub_sink);
        let status = Arc::new(Mutex::new(Status {
            cols: request.cols,
            rows: request.rows,
            exit_code: None,
            state: (SessionState::Starting, None),
            hooks: hooks_given,
            hooks_blocked: false,
            turns_without_hooks: 0,
        }));
        let answers = Arc::<Mutex<Answers>>::default();
        let sink = HubSink {
            id,
            hub: hub.clone(),
            status: status.clone(),
            events,
            scan: Scan::default(),
            found: Vec::new(),
            answers: answers.clone(),
            inner: Arc::downgrade(&self.inner),
        };
        let running = self.inner.spawner.spawn(options, Box::new(sink))?;
        let pid = running.pid();
        registry.next_id += 1;
        let terminal = Arc::new(Terminal {
            pid,
            cwd,
            started: unix_ms(),
            account: request.account.clone(),
            claude_session_id: Mutex::new(claude_session_id.clone()),
            request: Mutex::new(None),
            name: Mutex::new(None),
            status_line: Mutex::new(None),
            hub,
            running: Mutex::new(running),
            status,
            quiet_since: Mutex::new(Instant::now()),
            awake: Mutex::new(Awake::default()),
            pending: Mutex::new(None),
            transcript: Mutex::new(None),
        });
        lock(&answers).connect(&terminal);
        registry.terminals.insert(id, terminal.clone());
        drop(registry);
        if claude_session_id.is_some() {
            self.inner.record_start(&terminal);
            self.inner.send_terminal_row(&terminal);
        }
        Ok(Started {
            id,
            pid,
            claude_session_id,
        })
    }

    pub fn attach(&self, id: TerminalId, view: impl View) -> io::Result<()> {
        self.terminal(id)?.hub.attach(view);
        Ok(())
    }

    pub fn detach(&self, id: TerminalId) -> io::Result<()> {
        self.terminal(id)?.hub.detach();
        Ok(())
    }

    pub fn ack(&self, id: TerminalId, bytes: u64) -> io::Result<()> {
        self.terminal(id)?.hub.ack(bytes);
        Ok(())
    }

    pub fn write(&self, id: TerminalId, bytes: &[u8]) -> io::Result<()> {
        let terminal = self.terminal(id)?;
        {
            let mut awake = lock(&terminal.awake);
            awake.unsent = sleep::track_input(awake.unsent, bytes);
        }
        lock(&terminal.running).write(bytes)
    }

    /// Sets the sleep rule. The first call starts the one sleeper thread.
    pub fn set_sleep(&self, policy: SleepPolicy) {
        *lock(&self.inner.sleep) = Some(policy);
        if self.inner.sleeper.swap(true, Ordering::SeqCst) {
            return;
        }
        let inner = Arc::downgrade(&self.inner);
        let _ = thread::Builder::new()
            .name("den-sleep".into())
            .spawn(move || {
                while let Some(shared) = Weak::upgrade(&inner) {
                    let policy = *lock(&shared.sleep);
                    if let Some(policy) = policy {
                        shared.sleep_round(policy);
                    }
                    drop(shared);
                    thread::sleep(policy.map_or(Duration::from_millis(50), |p| p.every));
                }
            });
    }

    /// Keeps the sessions of `store`, from now on.
    pub fn use_store(&self, store: Store) {
        *lock(&self.inner.store) = Some(store);
    }

    /// The saved records of sessions no running terminal holds.
    pub fn stored(&self) -> Vec<SessionRecord> {
        let store = lock(&self.inner.store);
        let Some(store) = store.as_ref() else {
            return Vec::new();
        };
        let mut file = store.load_sessions();
        let running: Vec<Option<String>> = lock(&self.inner.registry)
            .terminals
            .values()
            .filter(|terminal| lock(&terminal.status).exit_code.is_none())
            .map(|terminal| lock(&terminal.claude_session_id).clone())
            .collect();
        file.sessions
            .retain(|record| !running.contains(&Some(record.id.clone())));
        file.sessions
    }

    pub fn resize(&self, id: TerminalId, cols: u16, rows: u16) -> io::Result<()> {
        check_size(cols, rows)?;
        let terminal = self.terminal(id)?;
        lock(&terminal.running).resize(Size { cols, rows })?;
        let mut status = lock(&terminal.status);
        status.cols = cols;
        status.rows = rows;
        Ok(())
    }

    pub fn kill(&self, id: TerminalId) -> io::Result<()> {
        let terminal = self.terminal(id)?;
        if lock(&terminal.status).exit_code.is_some() {
            return Ok(());
        }
        lock(&terminal.running).kill()
    }

    /// Forgets an ended terminal, with its replay. Fails while the program runs.
    pub fn forget(&self, id: TerminalId) -> io::Result<()> {
        let mut registry = lock(&self.inner.registry);
        let terminal = registry
            .terminals
            .get(&id)
            .ok_or_else(|| not_found(format!("terminal {id} not found")))?;
        if lock(&terminal.status).exit_code.is_none() {
            return Err(io::Error::other(format!("terminal {id} is still running")));
        }
        let removed = registry.terminals.remove(&id);
        drop(registry);
        drop(removed);
        Ok(())
    }

    pub fn list(&self) -> Vec<TerminalInfo> {
        let terminals: Vec<(TerminalId, Arc<Terminal>)> = lock(&self.inner.registry)
            .terminals
            .iter()
            .map(|(id, terminal)| (*id, terminal.clone()))
            .collect();
        terminals
            .into_iter()
            .map(|(id, terminal)| {
                let status = lock(&terminal.status);
                TerminalInfo {
                    id,
                    pid: terminal.pid,
                    running: status.exit_code.is_none(),
                    exit_code: status.exit_code,
                    cols: status.cols,
                    rows: status.rows,
                    claude_session_id: lock(&terminal.claude_session_id).clone(),
                    state: status.state.0,
                    detail: status.state.1.clone(),
                }
            })
            .collect()
    }

    /// Every session row (running and stored), the workspaces and the page's saved look.
    pub fn snapshot(&self) -> Snapshot {
        let _emit = lock(&self.inner.emit);
        let (records, den) = match lock(&self.inner.store).as_ref() {
            Some(store) => (store.load_sessions().sessions, store.load_den()),
            None => (Vec::new(), DenFile::default()),
        };
        let mut ids: Vec<String> = records.iter().map(|record| record.id.clone()).collect();
        let running: Vec<Option<String>> = lock(&self.inner.registry)
            .terminals
            .values()
            .map(|terminal| lock(&terminal.claude_session_id).clone())
            .collect();
        for id in running.into_iter().flatten() {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        let sessions = ids
            .iter()
            .filter_map(|id| {
                let record = records.iter().find(|record| record.id == *id).cloned();
                self.inner.build_row(id, record, &den.workspaces)
            })
            .collect();
        let mut workspaces: Vec<WorkspaceInfo> = den
            .workspaces
            .iter()
            .map(|workspace| WorkspaceInfo {
                id: workspace.id.clone(),
                name: workspace.name.clone(),
                short: workspace.short.clone(),
                color: workspace
                    .extra
                    .get("color")
                    .and_then(|color| color.as_str())
                    .map(str::to_string),
                folders: workspace
                    .folders
                    .iter()
                    .map(|folder| folder.display().to_string())
                    .collect(),
            })
            .collect();
        match workspaces
            .iter()
            .position(|workspace| workspace.id == GENERAL)
        {
            Some(at) => workspaces[..=at].rotate_right(1),
            None => workspaces.insert(
                0,
                WorkspaceInfo {
                    id: GENERAL.to_string(),
                    name: "General".to_string(),
                    short: "GEN".to_string(),
                    color: Some("#FFC107".to_string()),
                    folders: Vec::new(),
                },
            ),
        }
        let accounts = crate::accounts::list(&den.accounts, &home_dir());
        let claude = self.claude_find();
        Snapshot {
            sessions,
            workspaces,
            settings: den.options,
            accounts,
            claude,
            ui: den.ui,
            cwd: std::env::current_dir()
                .map(|dir| dir.display().to_string())
                .unwrap_or_default(),
            rev: self.inner.next_rev.load(Ordering::SeqCst) - 1,
        }
    }

    /// The extra Claude Code arguments of `den.json` (`options.claudeArgs`).
    fn claude_args(&self) -> Vec<String> {
        let store = lock(&self.inner.store);
        let Some(store) = store.as_ref() else {
            return Vec::new();
        };
        store
            .load_den()
            .options
            .extra
            .get("claudeArgs")
            .and_then(|args| args.as_array())
            .map(|args| {
                args.iter()
                    .filter_map(|arg| arg.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Starts Claude Code in `request.cwd` with `request.prompt` as its first message.
    pub fn new_session(&self, request: NewSession) -> io::Result<Started> {
        let mut args = self.claude_args();
        if let Some(prompt) = request
            .prompt
            .clone()
            .filter(|prompt| !prompt.trim().is_empty())
        {
            args.push(prompt);
        }
        // After the prompt: `--worktree` takes an optional value and would read the prompt as the name.
        if let Some(name) = &request.worktree {
            args.push("--worktree".to_string());
            if !name.is_empty() {
                args.push(name.clone());
            }
        }
        let env = match &request.account {
            Some(id) => {
                let account = self.account(Some(id))?;
                crate::accounts::env(&account)
            }
            None => Vec::new(),
        };
        self.start(StartRequest {
            cwd: request.cwd,
            program: None,
            args,
            env,
            cols: request.cols,
            rows: request.rows,
            account: request.account.clone(),
        })
    }

    /// Starts a stored session again with `--resume`, in the folder it ran in.
    pub fn resume_session(
        &self,
        claude_session_id: &str,
        cols: u16,
        rows: u16,
    ) -> io::Result<Started> {
        if let Some((_, terminal)) = self.inner.find_terminal(claude_session_id) {
            let state = lock(&terminal.status).state.0;
            if lock(&terminal.status).exit_code.is_none() && state != SessionState::Asleep {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "already running",
                ));
            }
        }
        let record = lock(&self.inner.store)
            .as_ref()
            .and_then(|store| {
                store
                    .load_sessions()
                    .sessions
                    .into_iter()
                    .find(|record| record.id == claude_session_id)
            })
            .ok_or_else(|| not_found(format!("session {claude_session_id} not found")))?;
        let mut args = vec!["--resume".to_string(), claude_session_id.to_string()];
        args.extend(self.claude_args());
        let (env, account) = match &record.account {
            Some(id) => match self.account(Some(id)) {
                Ok(found) => (crate::accounts::env(&found), record.account.clone()),
                Err(_) => {
                    return Err(not_found("the account of this session was removed"));
                }
            },
            None => (Vec::new(), None),
        };
        self.start(StartRequest {
            cwd: record.cwd.display().to_string(),
            program: None,
            args,
            env,
            cols,
            rows,
            account,
        })
    }

    /// Types the answer to the request the terminal's session waits for.
    pub fn answer(&self, id: TerminalId, answer: Answer) -> io::Result<()> {
        let terminal = self.terminal(id)?;
        let request = lock(&terminal.request).clone();
        let waiting = lock(&terminal.status).state.0 == SessionState::NeedsYou;
        let (true, Some(request)) = (waiting, request) else {
            return Err(invalid("the session is not waiting for an answer"));
        };
        let bytes = answer_bytes(&request, &answer)?;
        lock(&terminal.running).write(&bytes)?;
        *lock(&terminal.request) = None;
        self.inner.send_terminal_row(&terminal);
        Ok(())
    }

    /// The user has looked at the session since it last finished.
    pub fn mark_seen(&self, claude_session_id: &str) -> io::Result<()> {
        if !self
            .inner
            .update_record(claude_session_id, |record| record.seen = true)
        {
            return Err(not_found(format!("session {claude_session_id} not found")));
        }
        self.inner.send_row(claude_session_id);
        Ok(())
    }

    /// Keeps the page's look in `den.json` `ui`.
    pub fn save_ui(&self, ui: serde_json::Value) -> io::Result<()> {
        let store = lock(&self.inner.store);
        let store = store.as_ref().ok_or_else(|| io::Error::other("no store"))?;
        let mut den = store.load_den();
        den.ui = ui;
        store.save_den(&den)
    }

    /// The folders of a workspace, with their git branch.
    pub fn folders(&self, workspace: &str) -> Vec<FolderInfo> {
        let roots = match lock(&self.inner.store).as_ref() {
            Some(store) => store
                .load_den()
                .workspaces
                .into_iter()
                .find(|candidate| candidate.id == workspace)
                .map(|found| found.folders)
                .unwrap_or_default(),
            None => Vec::new(),
        };
        crate::folders::list(&roots)
    }

    /// Den's options.
    pub fn settings(&self) -> Settings {
        lock(&self.inner.store)
            .as_ref()
            .map(|store| store.load_den().options)
            .unwrap_or_default()
    }

    /// Merges `patch` into Den's options, saves them and sends the whole set to the page.
    pub fn settings_set(&self, patch: &serde_json::Value) -> io::Result<Settings> {
        let settings = {
            let store = lock(&self.inner.store);
            let store = store.as_ref().ok_or_else(|| io::Error::other("no store"))?;
            let mut den = store.load_den();
            den.options = crate::settings::apply_patch(&den.options, patch);
            store.save_den(&den)?;
            den.options
        };
        let minutes = settings.sleep_minutes;
        self.set_sleep(SleepPolicy {
            after: (minutes > 0).then(|| Duration::from_secs(minutes * 60)),
            every: Duration::from_secs(30),
        });
        (self.inner.events)(Event::Settings {
            settings: Box::new(settings.clone()),
        });
        Ok(settings)
    }

    /// The accounts Den knows; sign-in state is not read here.
    pub fn accounts(&self) -> Vec<AccountInfo> {
        let stored = lock(&self.inner.store)
            .as_ref()
            .map(|store| store.load_den().accounts)
            .unwrap_or_default();
        crate::accounts::list(&stored, &home_dir())
    }

    fn account(&self, id: Option<&str>) -> io::Result<AccountInfo> {
        let id = id.unwrap_or("default");
        self.accounts()
            .into_iter()
            .find(|account| account.id == id)
            .ok_or_else(|| not_found(format!("account {id} not found")))
    }

    fn claude_roots(&self, account: &AccountInfo, cwd: Option<&str>) -> crate::ccfiles::Roots {
        crate::ccfiles::Roots::new(
            &home_dir(),
            account.config_dir.as_deref().map(Path::new),
            cwd.map(Path::new),
        )
    }

    /// What Claude Code's own files say, for one account and optionally one project folder.
    pub fn claude_config(
        &self,
        account: Option<&str>,
        cwd: Option<&str>,
    ) -> io::Result<ClaudeConfig> {
        let account = self.account(account)?;
        let roots = self.claude_roots(&account, cwd);
        Ok(crate::ccfiles::read(&roots, &account.id))
    }

    /// Writes one allow-listed key into one Claude Code settings file; returns the backup's path
    /// (`None` when the file was new).
    pub fn claude_config_write(
        &self,
        account: Option<&str>,
        cwd: Option<&str>,
        write: &CcWrite,
    ) -> io::Result<Option<PathBuf>> {
        if !crate::ccwrite::ALLOWED.contains(&write.key.as_str()) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Den does not change {}", write.key),
            ));
        }
        let account = self.account(account)?;
        let roots = self.claude_roots(&account, cwd);
        let target = crate::ccfiles::settings_path(&roots, &write.scope).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Den cannot change the {} scope", write.scope),
            )
        })?;
        let dir = lock(&self.inner.store)
            .as_ref()
            .map(|store| store.dir().to_path_buf())
            .ok_or_else(|| io::Error::other("no store"))?;
        let written = crate::ccwrite::write(
            &target,
            &write.key,
            &write.value,
            &crate::ccwrite::Den {
                backups: dir.join("backups"),
                added: dir.join("added.json"),
            },
        )?;
        self.inner.record_den_write(&target.display().to_string());
        Ok(written)
    }

    /// Adds an account with its own config folder and sends the new list.
    pub fn account_add(&self, name: &str, config_dir: &str) -> io::Result<Vec<AccountInfo>> {
        {
            let store = lock(&self.inner.store);
            let store = store.as_ref().ok_or_else(|| io::Error::other("no store"))?;
            let mut den = store.load_den();
            if den
                .accounts
                .iter()
                .any(|account| account.config_dir == Path::new(config_dir))
            {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    format!("an account already uses {config_dir}"),
                ));
            }
            den.accounts.push(crate::store::Account {
                name: name.to_string(),
                config_dir: PathBuf::from(config_dir),
                extra: Default::default(),
            });
            store.save_den(&den)?;
        }
        let accounts = self.accounts();
        (self.inner.events)(Event::Accounts {
            accounts: accounts.clone(),
        });
        Ok(accounts)
    }

    /// Forgets a non-default account (its files stay) and sends the new list.
    pub fn account_remove(&self, id: &str) -> io::Result<Vec<AccountInfo>> {
        {
            let store = lock(&self.inner.store);
            let store = store.as_ref().ok_or_else(|| io::Error::other("no store"))?;
            let mut den = store.load_den();
            let before = den.accounts.len();
            den.accounts
                .retain(|account| account.config_dir.display().to_string() != id);
            if den.accounts.len() == before {
                return Err(not_found(format!("account {id} not found")));
            }
            store.save_den(&den)?;
        }
        let accounts = self.accounts();
        (self.inner.events)(Event::Accounts {
            accounts: accounts.clone(),
        });
        Ok(accounts)
    }

    /// Opens Claude Code's own `auth login` or `auth logout` for one account in a console window
    /// of its own (Den's tabs are only for sessions). The page reads the status again afterwards.
    pub fn account_sign(&self, id: &str, sign_in: bool) -> io::Result<()> {
        let account = self.account(Some(id))?;
        let program = self
            .chosen_claude()
            .ok_or_else(|| not_found("Claude Code was not found"))?;
        let mut command = command_for(&program, &crate::accounts::sign_args(sign_in));
        command
            .envs(crate::accounts::env(&account))
            .current_dir(home_dir())
            .creation_flags(0x0000_0010);
        command.spawn()?;
        Ok(())
    }

    /// The accounts with what `claude auth status --json` says for each (a few seconds per account).
    pub fn accounts_with_status(&self) -> Vec<AccountInfo> {
        let accounts = self.accounts();
        let Some(program) = self.chosen_claude() else {
            return accounts;
        };
        let handles: Vec<_> = accounts
            .iter()
            .map(|account| {
                let program = program.clone();
                let account = account.clone();
                thread::Builder::new()
                    .name("den-auth-status".into())
                    .spawn(move || run_auth_status(&program, &account))
            })
            .collect();
        accounts
            .into_iter()
            .zip(handles)
            .map(|(account, handle)| match handle {
                Ok(handle) => handle.join().unwrap_or_else(|_| account.clone()),
                Err(_) => account,
            })
            .collect()
    }
}

/// A command that runs `program` with `args`: `.cmd` and `.bat` wrappers go through `cmd.exe /d /c`.
fn command_for(program: &Path, args: &[String]) -> Command {
    let extension = program
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase());
    let mut command = match extension.as_deref() {
        Some("cmd" | "bat") => {
            let mut command = Command::new("cmd.exe");
            command.args(["/d", "/c"]).arg(program);
            command
        }
        _ => Command::new(program),
    };
    command.args(args);
    command
}

/// Claude Code's `auth status --json` for one account: at most 15 s, then the process is killed.
fn run_auth_status(program: &Path, account: &AccountInfo) -> AccountInfo {
    let output = run_with_timeout(
        program,
        &[
            "auth".to_string(),
            "status".to_string(),
            "--json".to_string(),
        ],
        &crate::accounts::env(account),
        Duration::from_secs(15),
    );
    match output {
        Some(stdout) => crate::accounts::with_status(account.clone(), &stdout),
        None => account.clone(),
    }
}

/// Runs `program` with `args`, stdout piped and no window, waiting at most `timeout`; `None` only
/// when the program could not be run or ran over (killed). The exit code is not part of the
/// answer: `claude auth status --json` prints the state whether signed in or not.
fn run_with_timeout(
    program: &Path,
    args: &[String],
    env: &[(String, String)],
    timeout: Duration,
) -> Option<String> {
    let mut command = command_for(program, args);
    let mut child = command
        .envs(env.iter().cloned())
        .stdout(Stdio::piped())
        .creation_flags(0x0800_0000)
        .spawn()
        .ok()?;
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                return None;
            }
        }
    }
    let mut stdout = String::new();
    child.stdout.take()?.read_to_string(&mut stdout).ok()?;
    Some(stdout)
}

/// The user's home folder.
fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .unwrap_or_default()
}

mod act;
mod edit;
mod export;
mod inspect;
mod jobs;
mod setup;

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU32, Ordering};

    static NEXT_DIR: AtomicU32 = AtomicU32::new(0);

    pub(super) struct TempDir(PathBuf);

    impl TempDir {
        pub(super) fn new() -> TempDir {
            let base = std::env::current_exe()
                .unwrap()
                .parent()
                .unwrap()
                .join("den-core-test-tmp");
            let dir = base.join(format!(
                "{}-{}",
                std::process::id(),
                NEXT_DIR.fetch_add(1, Ordering::SeqCst)
            ));
            fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        pub(super) fn file(&self, relative: &str) -> PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, b"").unwrap();
            path
        }

        pub(super) fn dir(&self, relative: &str) -> PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(&path).unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    pub(super) fn os(text: &str) -> OsString {
        OsString::from(text)
    }

    pub(super) fn vars(pairs: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        pairs.iter().map(|(k, v)| (os(k), os(v))).collect()
    }

    pub(super) fn path_of(dirs: &[&Path]) -> OsString {
        std::env::join_paths(dirs).unwrap()
    }

    #[test]
    fn find_claude_prefers_den_claude() {
        let tmp = TempDir::new();
        let den = tmp.file("den\\claude.exe");
        tmp.file("home\\.local\\bin\\claude.exe");
        let env = vars(&[
            ("den_claude", den.to_str().unwrap()),
            ("USERPROFILE", tmp.0.join("home").to_str().unwrap()),
        ]);
        assert_eq!(find_claude(&env), Some(den));
    }

    #[test]
    fn find_claude_skips_missing_den_claude_and_uses_native_install() {
        let tmp = TempDir::new();
        let native = tmp.file("home\\.local\\bin\\claude.exe");
        let env = vars(&[
            ("DEN_CLAUDE", tmp.0.join("missing.exe").to_str().unwrap()),
            ("userprofile", tmp.0.join("home").to_str().unwrap()),
        ]);
        assert_eq!(find_claude(&env), Some(native));
    }

    #[test]
    fn find_claude_den_claude_pointing_at_a_folder_is_ignored() {
        let tmp = TempDir::new();
        let folder = tmp.dir("folder");
        let env = vars(&[("DEN_CLAUDE", folder.to_str().unwrap())]);
        assert_eq!(find_claude(&env), None);
    }

    #[test]
    fn find_claude_walks_path_in_order() {
        let tmp = TempDir::new();
        let empty = tmp.dir("empty");
        let first = tmp.file("first\\claude.exe");
        tmp.file("second\\claude.exe");
        let second = tmp.0.join("second");
        let env = vec![(
            os("Path"),
            path_of(&[
                &empty,
                &tmp.0.join("nothere"),
                &tmp.0.join("first"),
                &second,
            ]),
        )];
        assert_eq!(find_claude(&env), Some(first));
    }

    #[test]
    fn find_claude_handles_empty_entries_and_quotes() {
        let tmp = TempDir::new();
        let exe = tmp.file("with space;semi\\claude.exe");
        let dir = tmp.0.join("with space;semi");
        let list = format!(";;\"{}\";", dir.display());
        let env = vec![(os("PATH"), os(&list))];
        assert_eq!(find_claude(&env), Some(exe));
    }

    #[test]
    fn find_claude_follows_the_npm_layout() {
        let tmp = TempDir::new();
        tmp.file("npm\\claude.cmd");
        let exe = tmp.file("npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe");
        let env = vec![(os("PATH"), path_of(&[&tmp.0.join("npm")]))];
        assert_eq!(find_claude(&env), Some(exe));
    }

    #[test]
    fn find_claude_cmd_without_the_npm_package_is_skipped() {
        let tmp = TempDir::new();
        tmp.file("lonely\\claude.cmd");
        let exe = tmp.file("later\\claude.exe");
        let env = vec![(
            os("PATH"),
            path_of(&[&tmp.0.join("lonely"), &tmp.0.join("later")]),
        )];
        assert_eq!(find_claude(&env), Some(exe));
    }

    #[test]
    fn find_claude_exe_beats_cmd_in_the_same_folder() {
        let tmp = TempDir::new();
        tmp.file("both\\claude.cmd");
        tmp.file("both\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe");
        let exe = tmp.file("both\\claude.exe");
        let env = vec![(os("PATH"), path_of(&[&tmp.0.join("both")]))];
        assert_eq!(find_claude(&env), Some(exe));
    }

    #[test]
    fn find_claude_none_without_variables_or_files() {
        let tmp = TempDir::new();
        assert_eq!(find_claude(&[]), None);
        let env = vec![(os("PATH"), path_of(&[&tmp.dir("a")]))];
        assert_eq!(find_claude(&env), None);
    }

    #[test]
    fn program_env_removes_terminal_markers_and_applies_changes() {
        let base = vars(&[
            ("Path", "C:\\bin"),
            ("wt_session", "x"),
            ("TERM_PROGRAM", "vscode"),
            ("Term_Program_Version", "1"),
            ("KEEP", "1"),
            ("DROP", "1"),
            ("Replace", "old"),
        ]);
        let changes = vec![
            ("drop".to_string(), String::new()),
            ("REPLACE".to_string(), "new".to_string()),
            ("Added".to_string(), "yes".to_string()),
            ("missing".to_string(), String::new()),
        ];
        let result = program_env(base.into_iter(), &changes);
        assert_eq!(
            result,
            vars(&[
                ("Added", "yes"),
                ("KEEP", "1"),
                ("Path", "C:\\bin"),
                ("REPLACE", "new"),
            ])
        );
    }

    #[test]
    fn program_env_sorts_case_insensitively() {
        let base = vars(&[("b", "1"), ("A", "2"), ("c", "3")]);
        let names: Vec<_> = program_env(base.into_iter(), &[])
            .into_iter()
            .map(|(k, _)| k)
            .collect();
        assert_eq!(names, vec![os("A"), os("b"), os("c")]);
    }

    struct FakeRunning {
        pid: u32,
        log: Arc<Mutex<Vec<String>>>,
    }

    impl Running for FakeRunning {
        fn pid(&self) -> u32 {
            self.pid
        }
        fn write(&self, bytes: &[u8]) -> io::Result<()> {
            lock(&self.log).push(format!("write {}", String::from_utf8_lossy(bytes)));
            Ok(())
        }
        fn resize(&self, size: Size) -> io::Result<()> {
            lock(&self.log).push(format!("resize {}x{}", size.cols, size.rows));
            Ok(())
        }
        fn kill(&self) -> io::Result<()> {
            lock(&self.log).push("kill".to_string());
            Ok(())
        }
    }

    #[derive(Clone, Default)]
    pub(super) struct Fake {
        pub(super) spawned: Arc<Mutex<Vec<SpawnOptions>>>,
        pub(super) sinks: Arc<Mutex<Vec<Box<dyn OutputSink>>>>,
        pub(super) log: Arc<Mutex<Vec<String>>>,
    }

    impl Spawner for Fake {
        fn spawn(
            &self,
            options: SpawnOptions,
            sink: Box<dyn OutputSink>,
        ) -> io::Result<Box<dyn Running>> {
            let mut spawned = lock(&self.spawned);
            spawned.push(options);
            lock(&self.sinks).push(sink);
            Ok(Box::new(FakeRunning {
                pid: 1000 + spawned.len() as u32,
                log: self.log.clone(),
            }))
        }
    }

    impl Fake {
        pub(super) fn output(&self, index: usize, bytes: &[u8]) {
            lock(&self.sinks)[index].output(bytes);
        }
        fn exit(&self, index: usize, code: u32) {
            lock(&self.sinks)[index].exited(Exit { code });
        }
        pub(super) fn options(&self, index: usize) -> SpawnOptions {
            lock(&self.spawned)[index].clone()
        }
    }

    type Journal = Arc<Mutex<Vec<String>>>;

    pub(super) struct Harness {
        pub(super) manager: SessionManager,
        pub(super) fake: Fake,
        pub(super) events: Arc<Mutex<Vec<Event>>>,
        pub(super) journal: Journal,
    }

    pub(super) fn harness(base_env: Vec<(OsString, OsString)>) -> Harness {
        let fake = Fake::default();
        let events: Arc<Mutex<Vec<Event>>> = Arc::default();
        let journal: Journal = Arc::default();
        let (event_log, event_journal) = (events.clone(), journal.clone());
        let manager = SessionManager::with_parts(
            ConptySource::System,
            move |event| {
                lock(&event_journal).push(format!("event {event:?}"));
                lock(&event_log).push(event);
            },
            Box::new(fake.clone()),
            Arc::new(move || base_env.clone()),
        );
        Harness {
            manager,
            fake,
            events,
            journal,
        }
    }

    pub(super) fn request(program: Option<&str>) -> StartRequest {
        StartRequest {
            cwd: std::env::current_dir()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            program: program.map(str::to_string),
            args: vec!["--flag".into(), "value".into()],
            env: Vec::new(),
            cols: 120,
            rows: 30,
            account: None,
        }
    }

    struct JournalView(Journal);

    impl View for JournalView {
        fn bytes(&mut self, chunk: &[u8]) -> bool {
            lock(&self.0).push(format!("out {}", String::from_utf8_lossy(chunk)));
            true
        }
    }

    #[test]
    fn a_resumed_claude_session_keeps_its_id_and_gets_no_new_one() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        let mut req = request(None);
        req.args = vec!["--resume".into(), "abc".into()];
        let started = h.manager.start(req.clone()).unwrap();
        assert_eq!(started.claude_session_id.as_deref(), Some("abc"));
        assert_eq!(h.fake.options(0).args, [os("--resume"), os("abc")]);
        req.args = vec!["--continue".into()];
        assert_eq!(h.manager.start(req).unwrap().claude_session_id, None);
        assert_eq!(h.fake.options(1).args, [os("--continue")]);
        assert_eq!(resumed(&["-r".into(), "--model".into()]), Some(None));
        assert_eq!(resumed(&["--model".into(), "haiku".into()]), None);
    }

    #[test]
    fn claude_gets_den_hooks_merged_into_its_own_settings() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let own = tmp.file("own.json");
        std::fs::write(
            &own,
            r#"{"tui":"fullscreen","hooks":{"Stop":[{"hooks":[{"type":"command","command":"mine"}]}]}}"#,
        )
        .unwrap();
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.start_hooks().unwrap();
        let mut req = request(None);
        req.args = vec![
            "--model".into(),
            "haiku".into(),
            "--settings".into(),
            own.to_string_lossy().into_owned(),
        ];
        h.manager.start(req).unwrap();
        let args = h.fake.options(0).args;
        let at = args.iter().position(|a| a == "--settings").unwrap();
        assert_eq!(args.iter().filter(|a| *a == "--settings").count(), 1);
        assert_eq!(args[2..4], [os("--model"), os("haiku")]);
        let settings: serde_json::Value =
            serde_json::from_str(args[at + 1].to_str().unwrap()).unwrap();
        assert_eq!(settings["tui"], "fullscreen");
        let stop = settings["hooks"]["Stop"].as_array().unwrap();
        assert_eq!(stop.len(), 2);
        assert_eq!(stop[0]["hooks"][0]["command"], "mine");
        let den = &stop[1]["hooks"][0];
        assert_eq!(den["type"], "http");
        assert!(
            den["url"]
                .as_str()
                .unwrap()
                .ends_with("/hook/Stop?terminal=1")
        );
        assert_eq!(den["headers"]["X-Den-Token"].as_str().unwrap().len(), 64);
        assert_eq!(settings["hooks"]["PreToolUse"][0]["matcher"], "");
        assert!(settings["hooks"].get("SessionStart").is_none());
        assert!(
            settings["env"]
                .get("CLAUDE_CODE_ENABLE_TODO_TOOLS")
                .is_none()
        );
    }

    #[test]
    fn settings_get_a_session_start_command_hook_when_the_helper_is_there() {
        let server = HookServer::start(|_| {}).unwrap();
        let helper = Path::new("C:\\den\\den-helper.exe");
        let mut args = Vec::new();
        let settings: serde_json::Value = serde_json::from_str(
            &settings_with_hooks(
                &server,
                3,
                Some(helper),
                &mut args,
                &crate::store::DenOptions::default(),
            )
            .unwrap(),
        )
        .unwrap();
        let group = &settings["hooks"]["SessionStart"][0];
        let hook = &group["hooks"][0];
        assert_eq!(hook["type"], "command");
        assert_eq!(hook["timeout"], 5);
        assert_eq!(
            hook["command"],
            format!(
                "\"{}\" hook \"{}\" {}",
                helper.display(),
                server.url(3, "SessionStart"),
                server.token()
            )
        );
        let mut args = Vec::new();
        let settings: serde_json::Value = serde_json::from_str(
            &settings_with_hooks(
                &server,
                3,
                None,
                &mut args,
                &crate::store::DenOptions::default(),
            )
            .unwrap(),
        )
        .unwrap();
        assert!(settings["hooks"].get("SessionStart").is_none());
        assert!(settings.get("statusLine").is_none());
    }

    /// The settings worker's `add_to_session_settings` body may still be empty in this branch (the
    /// brief's fallback for that case): the test pins the wiring around the call. The options are
    /// threaded through, the user's own keys are never replaced, and Den's hooks (now eleven, with
    /// `ConfigChange`) are added either way. The task tools' `env.CLAUDE_CODE_ENABLE_TODO_TOOLS`
    /// is only added by the settings worker's own body, so the direct assertion for it is left to
    /// the branch that fills that function.
    #[test]
    fn settings_with_options_keep_the_users_own_tui_and_env_and_add_den_hooks() {
        let server = HookServer::start(|_| {}).unwrap();
        let mut args = vec![
            "--settings".to_string(),
            r#"{"tui":"default","env":{"CLAUDE_CODE_ENABLE_TODO_TOOLS":"0"}}"#.to_string(),
        ];
        let options = crate::store::DenOptions {
            new_sessions: crate::store::NewSessionOptions {
                task_tools: true,
                ..crate::store::NewSessionOptions::default()
            },
            ..crate::store::DenOptions::default()
        };
        let settings: serde_json::Value = serde_json::from_str(
            &settings_with_hooks(&server, 3, None, &mut args, &options).unwrap(),
        )
        .unwrap();
        assert!(args.is_empty());
        assert_eq!(settings["tui"], "default");
        assert_eq!(settings["env"]["CLAUDE_CODE_ENABLE_TODO_TOOLS"], "0");
        assert_eq!(settings["hooks"]["Stop"][0]["hooks"][0]["type"], "http");
        assert_eq!(
            settings["hooks"]["ConfigChange"][0]["hooks"][0]["type"],
            "http"
        );

        let mut clean = Vec::new();
        let fresh: serde_json::Value = serde_json::from_str(
            &settings_with_hooks(
                &server,
                3,
                None,
                &mut clean,
                &crate::store::DenOptions::default(),
            )
            .unwrap(),
        )
        .unwrap();
        assert!(matches!(
            fresh.get("tui").and_then(|tui| tui.as_str()),
            None | Some("fullscreen")
        ));
    }

    #[test]
    fn the_status_line_runs_through_the_helper_and_keeps_the_users_command() {
        let helper = Path::new("C:\\den\\den-helper.exe");
        let url = "http://127.0.0.1:9/hook/StatusLine?terminal=3";
        let own = serde_json::json!({
            "type": "command",
            "command": "bash ~/.claude/it's.sh",
            "padding": 0
        });
        let line = status_line_through_helper(Some(own), helper, url, "tok");
        assert_eq!(line["padding"], 0);
        assert_eq!(
            line["command"],
            format!(
                "\"{}\" statusline \"{url}\" tok -- bash -c 'bash ~/.claude/it'\\''s.sh'",
                helper.display()
            )
        );
        let line = status_line_through_helper(None, helper, url, "tok");
        assert_eq!(line["type"], "command");
        assert_eq!(
            line["command"],
            format!("\"{}\" statusline \"{url}\" tok", helper.display())
        );
    }

    #[test]
    fn a_status_line_report_fills_the_rows_status() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        let id = h.manager.start(request(None)).unwrap().id;
        let inner = &h.manager.inner;
        inner.on_hook(HookMessage {
            terminal: id,
            event: "SessionStart".into(),
            body: serde_json::json!({ "session_id": "s-status", "permission_mode": "plan" }),
        });
        inner.on_hook(HookMessage {
            terminal: id,
            event: "StatusLine".into(),
            body: serde_json::json!({
                "model": { "display_name": "Haiku 5.5" },
                "session_name": "Northwind orders CSV export",
                "cost": { "total_cost_usd": 0.02 }
            }),
        });
        let row = h
            .manager
            .snapshot()
            .sessions
            .into_iter()
            .find(|row| row.claude_session_id == "s-status")
            .unwrap();
        let status = row.status.unwrap();
        assert_eq!(status.model.as_deref(), Some("Haiku 5.5"));
        assert_eq!(status.cost_usd, Some(0.02));
        assert_eq!(status.permission_mode.as_deref(), Some("plan"));
        assert_eq!(row.name.as_deref(), Some("Northwind orders CSV export"));
    }

    #[test]
    fn a_session_start_hook_moves_the_terminal_to_the_new_session_id() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager
            .use_store(crate::store::Store::at(tmp.dir("store")).unwrap());
        let reading = crate::store::Store::at(tmp.0.join("store")).unwrap();
        let first = h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        let hook = |id: &str| HookMessage {
            terminal: 1,
            event: "SessionStart".into(),
            body: serde_json::json!({ "session_id": id, "source": "clear" }),
        };
        h.manager.inner.on_hook(hook("new-1"));
        assert_eq!(
            h.manager.list()[0].claude_session_id.as_deref(),
            Some("new-1")
        );
        let records = reading.load_sessions().sessions;
        let fresh = records
            .iter()
            .find(|record| record.id == "new-1")
            .expect("the record for the new id");
        assert_eq!(fresh.last_state.as_deref(), Some("starting"));
        assert!(records.iter().any(|record| record.id == first));
        let created = fresh.created;

        h.manager.inner.on_hook(hook("new-1"));
        let records = reading.load_sessions().sessions;
        assert_eq!(
            records.iter().filter(|record| record.id == "new-1").count(),
            1
        );
        assert_eq!(
            records
                .iter()
                .find(|record| record.id == "new-1")
                .unwrap()
                .created,
            created
        );
    }

    #[test]
    fn hooks_and_status_reports_set_the_state_once_per_change() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.start(request(None)).unwrap();
        h.fake
            .output(0, b"\x1b]7501;state=working:app=claude-code\x07");
        h.fake
            .output(0, b"\x1b]7501;state=working:app=claude-code\x07");
        h.manager.inner.on_hook(HookMessage {
            terminal: 1,
            event: "PermissionRequest".into(),
            body: serde_json::json!({"tool_name": "Write"}),
        });
        h.manager.inner.on_hook(HookMessage {
            terminal: 9,
            event: "Stop".into(),
            body: serde_json::json!({}),
        });
        let states: Vec<_> = lock(&h.events)
            .iter()
            .filter_map(|e| match e {
                Event::State { id, state, detail } => Some((*id, *state, detail.clone())),
                _ => None,
            })
            .collect();
        assert_eq!(
            states,
            [
                (1, SessionState::Working, None),
                (1, SessionState::NeedsYou, Some("Write".into())),
            ]
        );
        let info = &h.manager.list()[0];
        assert_eq!(
            (info.state, info.detail.as_deref()),
            (SessionState::NeedsYou, Some("Write"))
        );
    }

    fn claude_config_events(events: &Arc<Mutex<Vec<Event>>>) -> Vec<String> {
        lock(events)
            .iter()
            .filter_map(|event| match event {
                Event::ClaudeConfig { path } => Some(path.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_config_change_from_two_terminals_for_one_path_is_reported_once() {
        let h = harness(Vec::new());
        let body = || serde_json::json!({ "file_path": "C:\\Users\\alex\\.claude\\settings.json" });
        for terminal in [1, 2] {
            h.manager.inner.on_hook(HookMessage {
                terminal,
                event: "ConfigChange".into(),
                body: body(),
            });
        }
        assert_eq!(
            claude_config_events(&h.events),
            ["C:\\Users\\alex\\.claude\\settings.json"]
        );

        h.manager.inner.on_hook(HookMessage {
            terminal: 3,
            event: "ConfigChange".into(),
            body: serde_json::json!({ "file_path": "C:/Users/alex/.claude/settings.json" }),
        });
        assert_eq!(claude_config_events(&h.events).len(), 1);

        h.manager.inner.on_hook(HookMessage {
            terminal: 4,
            event: "ConfigChange".into(),
            body: serde_json::json!({}),
        });
        assert_eq!(claude_config_events(&h.events).len(), 1);
    }

    #[test]
    fn a_config_change_for_a_file_den_just_wrote_is_not_reported() {
        let h = harness(Vec::new());
        h.manager
            .inner
            .record_den_write("C:\\Users\\alex\\.claude\\settings.json");
        h.manager.inner.on_hook(HookMessage {
            terminal: 1,
            event: "ConfigChange".into(),
            body: serde_json::json!({ "file_path": "c:/users/alex/.claude/settings.json" }),
        });
        assert!(claude_config_events(&h.events).is_empty());
    }

    #[test]
    fn the_status_query_is_answered_once_also_before_the_terminal_is_registered() {
        let h = harness(Vec::new());
        h.manager.start(request(Some("C:\\p.exe"))).unwrap();
        h.fake.output(0, b"\x1b]7501;");
        h.fake.output(0, b"?\x07 and again \x1b]7501;?\x07");
        let answers = lock(&h.fake.log)
            .iter()
            .filter(|line| *line == "write \x1b]7501;?\x07")
            .count();
        assert_eq!(answers, 2);

        let mut early = Answers::default();
        early.send(1);
        assert_eq!(early.owed, 1);
    }

    #[test]
    fn start_named_program_passes_args_env_and_size() {
        let h = harness(vars(&[("A", "1"), ("WT_SESSION", "x"), ("DROP", "1")]));
        let mut req = request(Some("C:\\tools\\prog.exe"));
        req.env = vec![("B".into(), "2".into()), ("DROP".into(), String::new())];
        let started = h.manager.start(req).unwrap();
        assert_eq!(started.id, 1);
        assert_eq!(started.pid, 1001);
        assert_eq!(started.claude_session_id, None);
        let options = h.fake.options(0);
        assert_eq!(options.program, PathBuf::from("C:\\tools\\prog.exe"));
        assert_eq!(options.args, vec![os("--flag"), os("value")]);
        assert_eq!(options.env, vars(&[("A", "1"), ("B", "2")]));
        assert_eq!(
            options.size,
            Size {
                cols: 120,
                rows: 30
            }
        );
        assert_eq!(options.source, ConptySource::System);
    }

    #[test]
    fn start_claude_adds_a_uuid_session_id_before_the_args_and_ids_count_up() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        let first = h.manager.start(request(None)).unwrap();
        let second = h.manager.start(request(None)).unwrap();
        assert_eq!((first.id, second.id), (1, 2));
        let first_session = first.claude_session_id.clone().unwrap();
        let parsed = uuid::Uuid::parse_str(&first_session).unwrap();
        assert_eq!(parsed.get_version_num(), 4);
        assert_ne!(first.claude_session_id, second.claude_session_id);
        let options = h.fake.options(0);
        assert_eq!(options.program, exe);
        assert_eq!(
            options.args,
            vec![
                os("--session-id"),
                os(&first_session),
                os("--flag"),
                os("value")
            ]
        );
        let info = h.manager.list();
        assert_eq!(
            info[0].claude_session_id.as_deref(),
            Some(first_session.as_str())
        );
    }

    #[test]
    fn start_without_claude_is_not_found() {
        let h = harness(Vec::new());
        let err = h.manager.start(request(None)).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
        assert_eq!(err.to_string(), "Claude Code was not found");
        assert!(lock(&h.fake.spawned).is_empty());
    }

    #[test]
    fn start_validates_size_and_cwd_and_does_not_use_up_ids() {
        let h = harness(Vec::new());
        for (cols, rows) in [(0, 10), (10, 0), (1001, 10), (10, 1001)] {
            let mut req = request(Some("p.exe"));
            req.cols = cols;
            req.rows = rows;
            let err = h.manager.start(req).unwrap_err();
            assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
        }
        let mut req = request(Some("p.exe"));
        req.cols = 1000;
        req.rows = 1;
        assert!(h.manager.start(req).is_ok());

        let tmp = TempDir::new();
        let mut req = request(Some("p.exe"));
        req.cwd = tmp.0.join("missing").to_string_lossy().into_owned();
        assert_eq!(
            h.manager.start(req).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
        let mut req = request(Some("p.exe"));
        req.cwd = tmp.file("a-file").to_string_lossy().into_owned();
        assert_eq!(
            h.manager.start(req).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );

        assert_eq!(h.manager.start(request(Some("p.exe"))).unwrap().id, 2);
    }

    #[test]
    fn unknown_ids_are_not_found() {
        let h = harness(Vec::new());
        struct Nobody;
        impl View for Nobody {
            fn bytes(&mut self, _: &[u8]) -> bool {
                true
            }
        }
        let kinds = [
            h.manager.attach(9, Nobody).unwrap_err().kind(),
            h.manager.detach(9).unwrap_err().kind(),
            h.manager.ack(9, 1).unwrap_err().kind(),
            h.manager.write(9, b"x").unwrap_err().kind(),
            h.manager.resize(9, 1, 1).unwrap_err().kind(),
            h.manager.kill(9).unwrap_err().kind(),
            h.manager.forget(9).unwrap_err().kind(),
        ];
        assert!(kinds.iter().all(|k| *k == io::ErrorKind::NotFound));
    }

    #[test]
    fn exited_event_comes_after_the_last_output() {
        let h = harness(Vec::new());
        let id = h.manager.start(request(Some("p.exe"))).unwrap().id;
        h.manager
            .attach(id, JournalView(h.journal.clone()))
            .unwrap();
        h.fake.output(0, b"first");
        h.fake.output(0, b"last");
        h.fake.exit(0, 3);
        assert_eq!(
            *lock(&h.journal),
            vec![
                "out first".to_string(),
                "out last".to_string(),
                format!("event {:?}", Event::Exited { id, code: 3 }),
            ]
        );
        let info = h.manager.list();
        assert!(!info[0].running);
        assert_eq!(info[0].exit_code, Some(3));
    }

    #[test]
    fn replay_stays_readable_after_exit_and_output_goes_through_attach() {
        let h = harness(Vec::new());
        let id = h.manager.start(request(Some("p.exe"))).unwrap().id;
        h.fake.output(0, b"before view");
        h.fake.exit(0, 0);
        h.manager
            .attach(id, JournalView(h.journal.clone()))
            .unwrap();
        assert_eq!(lock(&h.journal).last().unwrap(), "out before view");
    }

    #[test]
    fn list_keeps_ended_terminals_until_forget() {
        let h = harness(Vec::new());
        let a = h.manager.start(request(Some("a.exe"))).unwrap().id;
        let b = h.manager.start(request(Some("b.exe"))).unwrap().id;
        assert_eq!(h.manager.list().len(), 2);
        assert_eq!(
            h.manager.forget(a).unwrap_err().to_string(),
            "terminal 1 is still running"
        );
        h.fake.exit(0, 0);
        let info = h.manager.list();
        assert_eq!(info.len(), 2);
        assert_eq!((info[0].id, info[0].running), (a, false));
        assert_eq!((info[1].id, info[1].running, info[1].pid), (b, true, 1002));
        assert_eq!((info[1].cols, info[1].rows), (120, 30));
        h.manager.forget(a).unwrap();
        assert_eq!(h.manager.list().len(), 1);
        assert_eq!(
            h.manager.forget(a).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
        assert_eq!(h.manager.start(request(Some("c.exe"))).unwrap().id, 3);
    }

    #[test]
    fn write_resize_and_kill_reach_the_program() {
        let h = harness(Vec::new());
        let id = h.manager.start(request(Some("p.exe"))).unwrap().id;
        h.manager.write(id, b"hi").unwrap();
        h.manager.resize(id, 80, 24).unwrap();
        assert_eq!(
            h.manager.resize(id, 0, 24).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
        assert_eq!(
            h.manager.resize(id, 80, 1001).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
        h.manager.kill(id).unwrap();
        assert_eq!(*lock(&h.fake.log), vec!["write hi", "resize 80x24", "kill"]);
        let info = h.manager.list();
        assert_eq!((info[0].cols, info[0].rows), (80, 24));
    }

    #[test]
    fn kill_of_an_ended_terminal_is_fine() {
        let h = harness(Vec::new());
        let id = h.manager.start(request(Some("p.exe"))).unwrap().id;
        h.fake.exit(0, 1);
        h.manager.kill(id).unwrap();
        assert!(lock(&h.fake.log).is_empty());
    }

    #[test]
    fn ack_and_detach_reach_the_hub() {
        let h = harness(Vec::new());
        let id = h.manager.start(request(Some("p.exe"))).unwrap().id;
        h.manager
            .attach(id, JournalView(h.journal.clone()))
            .unwrap();
        h.manager.ack(id, 5).unwrap();
        h.manager.detach(id).unwrap();
        h.fake.output(0, b"unseen");
        assert!(lock(&h.journal).is_empty());
        assert!(lock(&h.events).is_empty());
    }

    fn wait_for(what: &str, check: impl Fn() -> bool) {
        let start = Instant::now();
        while !check() {
            assert!(
                start.elapsed() < Duration::from_secs(3),
                "timed out: {what}"
            );
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn idle_terminal(h: &Harness) -> TerminalId {
        let id = h.manager.start(request(None)).unwrap().id;
        h.manager.set_sleep(SleepPolicy {
            after: Some(Duration::from_secs(1)),
            every: Duration::from_millis(100),
        });
        h.fake
            .output(0, b"\x1b]7501;state=idle:app=claude-code\x07");
        id
    }

    #[test]
    fn a_quiet_idle_claude_session_goes_to_sleep_and_stays_asleep() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        let id = idle_terminal(&h);
        wait_for("the session to sleep", || {
            h.manager.list()[0].state == SessionState::Asleep
        });
        assert!(lock(&h.fake.log).iter().any(|line| line == "kill"));
        h.fake.exit(0, 1);
        h.manager.inner.on_hook(HookMessage {
            terminal: id,
            event: "SessionEnd".into(),
            body: serde_json::json!({ "reason": "other" }),
        });
        let info = h.manager.list();
        assert_eq!(info[0].state, SessionState::Asleep);
        assert!(!info[0].running);
        assert!(!lock(&h.events).iter().any(|event| matches!(
            event,
            Event::State {
                state: SessionState::Ended,
                ..
            }
        )));
    }

    #[test]
    fn an_unsent_prompt_keeps_the_session_awake() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        let id = idle_terminal(&h);
        h.manager.write(id, b"hi").unwrap();
        thread::sleep(Duration::from_millis(1500));
        let info = h.manager.list();
        assert_eq!(info[0].state, SessionState::Idle);
        assert!(info[0].running);
    }

    #[test]
    fn a_working_session_stays_awake() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        idle_terminal(&h);
        h.fake
            .output(0, b"\x1b]7501;state=working:app=claude-code\x07");
        thread::sleep(Duration::from_millis(1500));
        let info = h.manager.list();
        assert_eq!(info[0].state, SessionState::Working);
        assert!(info[0].running);
    }

    #[test]
    fn the_store_keeps_a_started_session_and_leaves_out_running_ones() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        let store = crate::store::Store::at(tmp.dir("store")).unwrap();
        h.manager.use_store(store);
        let reading = crate::store::Store::at(tmp.0.join("store")).unwrap();
        let started = h.manager.start(request(None)).unwrap();
        let id = started.claude_session_id.clone().unwrap();
        let record =
            |records: Vec<SessionRecord>| records.into_iter().find(|record| record.id == id);

        let saved = record(reading.load_sessions().sessions).expect("the started record");
        assert_eq!(saved.last_state.as_deref(), Some("starting"));
        assert!(h.manager.stored().is_empty());

        h.fake
            .output(0, b"\x1b]7501;state=idle:app=claude-code\x07");
        let saved = record(reading.load_sessions().sessions).expect("the idle record");
        assert_eq!(saved.last_state.as_deref(), Some("idle"));
        assert!(h.manager.stored().is_empty());

        h.fake.exit(0, 0);
        let listed = record(h.manager.stored()).expect("the record after exit");
        assert_eq!(listed.last_state.as_deref(), Some("idle"));
    }

    struct Rig {
        h: Harness,
        _tmp: TempDir,
        reading: Store,
        cwd: String,
    }

    fn rig() -> Rig {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.use_store(Store::at(tmp.dir("store")).unwrap());
        let reading = Store::at(tmp.0.join("store")).unwrap();
        let cwd = request(None).cwd;
        Rig {
            h,
            _tmp: tmp,
            reading,
            cwd,
        }
    }

    fn hook(rig: &Rig, event: &str, body: serde_json::Value) {
        rig.h.manager.inner.on_hook(HookMessage {
            terminal: 1,
            event: event.into(),
            body,
        });
    }

    fn rows(rig: &Rig) -> Vec<SessionInfo> {
        lock(&rig.h.events)
            .iter()
            .filter_map(|event| match event {
                Event::Session { session } => Some((**session).clone()),
                _ => None,
            })
            .collect()
    }

    fn last_row(rig: &Rig) -> SessionInfo {
        rows(rig).pop().expect("a session row was sent")
    }

    fn written(rig: &Rig) -> Vec<String> {
        lock(&rig.h.fake.log)
            .iter()
            .filter(|line| line.starts_with("write "))
            .cloned()
            .collect()
    }

    fn workspace(id: &str, folders: &[&str]) -> Workspace {
        Workspace {
            id: id.into(),
            name: id.to_uppercase(),
            short: id.to_uppercase(),
            folders: folders.iter().map(PathBuf::from).collect(),
            ..Workspace::default()
        }
    }

    #[test]
    fn the_workspace_is_the_longest_folder_match_or_general() {
        let all = [
            workspace("nwd", &["C:\\Users\\alex\\src"]),
            workspace("api", &["c:\\users\\ALEX\\src\\api-server\\"]),
        ];
        let id = |cwd: &str| workspace_for(&all, Path::new(cwd));
        assert_eq!(id("C:\\Users\\alex\\src\\api-server"), "api");
        assert_eq!(id("C:\\Users\\alex\\src\\api-server\\crates"), "api");
        assert_eq!(id("C:\\Users\\alex\\src\\admin-web"), "nwd");
        assert_eq!(id("C:\\Users\\alex\\src-old"), "general");
        assert_eq!(id("C:\\Users\\alex\\src\\api-server-2"), "nwd");
        assert_eq!(id("D:\\Users\\alex\\src"), "general");
        assert_eq!(workspace_for(&[], Path::new("C:\\x")), "general");
    }

    #[test]
    fn the_snapshot_merges_stored_and_running_rows_and_puts_general_first() {
        let rig = rig();
        let mut den = DenFile::default();
        let mut helix = workspace("hlx", &[&rig.cwd]);
        helix
            .extra
            .insert("color".into(), serde_json::json!("#1E88E5"));
        den.workspaces = vec![workspace("nwd", &["C:\\Users\\alex\\src"]), helix];
        den.ui = serde_json::json!({ "theme": "dark" });
        rig.reading.save_den(&den).unwrap();
        let mut file = rig.reading.load_sessions();
        for (id, state) in [("old-1", "done"), ("old-2", "bogus"), ("old-3", "asleep")] {
            file.sessions.push(SessionRecord {
                id: id.into(),
                cwd: PathBuf::from("C:\\Users\\alex\\src\\api-server"),
                last_state: Some(state.into()),
                name: Some(format!("name of {id}")),
                ..SessionRecord::default()
            });
        }
        rig.reading.save_sessions(&file).unwrap();

        let started = rig.h.manager.start(request(None)).unwrap();
        let running = started.claude_session_id.unwrap();
        let snapshot = rig.h.manager.snapshot();

        let ids: Vec<_> = snapshot
            .sessions
            .iter()
            .map(|row| row.claude_session_id.as_str())
            .collect();
        assert_eq!(ids, ["old-1", "old-2", "old-3", running.as_str()]);
        let by = |id: &str| {
            snapshot
                .sessions
                .iter()
                .find(|row| row.claude_session_id == id)
        };
        let old = by("old-1").unwrap();
        assert_eq!(
            (old.terminal, old.state, old.workspace.as_str()),
            (None, SessionState::Done, "nwd")
        );
        assert_eq!(old.name.as_deref(), Some("name of old-1"));
        assert_eq!(by("old-2").unwrap().state, SessionState::Ended);
        assert_eq!(by("old-3").unwrap().state, SessionState::Asleep);
        let live = by(&running).unwrap();
        assert_eq!(live.terminal, Some(1));
        assert_eq!(live.state, SessionState::Starting);
        assert_eq!(live.workspace, "hlx");

        let names: Vec<_> = snapshot.workspaces.iter().map(|w| w.id.as_str()).collect();
        assert_eq!(names, ["general", "nwd", "hlx"]);
        assert_eq!(snapshot.workspaces[0].short, "GEN");
        assert_eq!(snapshot.workspaces[0].color.as_deref(), Some("#FFC107"));
        assert_eq!(snapshot.workspaces[2].color.as_deref(), Some("#1E88E5"));
        assert_eq!(snapshot.ui, serde_json::json!({ "theme": "dark" }));
        let newest = snapshot.sessions.iter().map(|row| row.rev).max().unwrap();
        assert_eq!(snapshot.rev, newest);

        den.workspaces.push(workspace("general", &[]));
        rig.reading.save_den(&den).unwrap();
        let again = rig.h.manager.snapshot();
        assert_eq!(again.workspaces.len(), 3);
        assert_eq!(again.workspaces[0].id, "general");
        assert!(again.rev > snapshot.rev);
    }

    #[test]
    fn row_revs_strictly_increase_with_every_change() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(&rig, "UserPromptSubmit", serde_json::json!({}));
        hook(&rig, "Stop", serde_json::json!({}));
        rig.h
            .fake
            .output(0, b"\x1b]7501;state=working:app=claude-code\x07");
        rig.h
            .manager
            .mark_seen(&last_row(&rig).claude_session_id)
            .unwrap();
        rig.h.fake.exit(0, 0);
        let revs: Vec<u64> = rows(&rig).iter().map(|row| row.rev).collect();
        assert_eq!(revs.len(), 6);
        assert_eq!(revs[0], 1);
        assert!(revs.windows(2).all(|pair| pair[0] < pair[1]), "{revs:?}");
        assert_eq!(rig.h.manager.snapshot().rev, *revs.last().unwrap() + 1);
    }

    #[test]
    fn a_clear_sends_the_old_row_without_terminal_and_the_new_row_with_it() {
        let rig = rig();
        let first = rig
            .h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        let before = rows(&rig).len();
        hook(
            &rig,
            "SessionStart",
            serde_json::json!({ "session_id": "new-1", "source": "clear" }),
        );
        let sent = rows(&rig).split_off(before);
        assert_eq!(sent.len(), 2);
        assert_eq!(sent[0].claude_session_id, first);
        assert_eq!(sent[0].terminal, None);
        assert_eq!(sent[1].claude_session_id, "new-1");
        assert_eq!(sent[1].terminal, Some(1));
        assert!(sent[0].rev < sent[1].rev);
    }

    #[test]
    fn a_permission_request_hook_gives_a_permission_request() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(
            &rig,
            "PermissionRequest",
            serde_json::json!({
                "tool_name": "Bash",
                "tool_input": {
                    "command": "dotnet ef database update",
                    "description": "Apply the migrations",
                },
            }),
        );
        let row = last_row(&rig);
        assert_eq!(row.state, SessionState::NeedsYou);
        assert_eq!(
            row.request,
            Some(NeedsRequest::Permission {
                tool: "Bash".into(),
                command: Some("dotnet ef database update".into()),
                reason: Some("Apply the migrations".into()),
            })
        );
        hook(
            &rig,
            "PostToolUse",
            serde_json::json!({ "tool_name": "Bash" }),
        );
        let row = last_row(&rig);
        assert_eq!((row.state, row.request), (SessionState::Working, None));

        hook(
            &rig,
            "PermissionRequest",
            serde_json::json!({
                "tool_name": "Write",
                "tool_input": { "file_path": "C:\\Users\\alex\\src\\api-server\\notes.txt" },
            }),
        );
        assert_eq!(
            last_row(&rig).request,
            Some(NeedsRequest::Permission {
                tool: "Write".into(),
                command: Some("C:\\Users\\alex\\src\\api-server\\notes.txt".into()),
                reason: None,
            })
        );
    }

    fn ask(rig: &Rig, multi: bool) {
        hook(
            rig,
            "PreToolUse",
            serde_json::json!({
                "tool_name": "AskUserQuestion",
                "tool_input": { "questions": [{
                    "question": "Which database?",
                    "header": "Database",
                    "multiSelect": multi,
                    "options": [
                        { "label": "Postgres", "description": "server" },
                        { "label": "SQLite", "description": "file" },
                        { "label": "MySQL", "description": "server" },
                    ],
                }] },
            }),
        );
        rig.h.fake.output(
            0,
            b"\x1b]7501;state=blocked:app=claude-code:kind=question\x07",
        );
    }

    #[test]
    fn an_ask_user_question_hook_gives_a_question_once_the_session_is_blocked() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(&rig, "UserPromptSubmit", serde_json::json!({}));
        ask(&rig, true);
        let row = last_row(&rig);
        assert_eq!(row.state, SessionState::NeedsYou);
        assert_eq!(
            row.request,
            Some(NeedsRequest::Question {
                question: "Which database?".into(),
                options: vec!["Postgres".into(), "SQLite".into(), "MySQL".into()],
                multi: true,
            })
        );
        rig.h
            .fake
            .output(0, b"\x1b]7501;state=working:app=claude-code\x07");
        assert_eq!(last_row(&rig).request, None);
    }

    #[test]
    fn answer_types_the_proven_keys_and_refuses_when_nothing_is_asked() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        let refused =
            |rig: &Rig, answer: Answer| rig.h.manager.answer(1, answer).unwrap_err().kind();
        hook(&rig, "UserPromptSubmit", serde_json::json!({}));
        assert_eq!(refused(&rig, Answer::Allow), io::ErrorKind::InvalidInput);

        hook(
            &rig,
            "PermissionRequest",
            serde_json::json!({ "tool_name": "Bash", "tool_input": { "command": "dotnet ef database update" } }),
        );
        assert_eq!(
            refused(&rig, Answer::Options { picked: vec![0] }),
            io::ErrorKind::InvalidInput
        );
        assert!(written(&rig).is_empty());
        rig.h.manager.answer(1, Answer::Allow).unwrap();
        assert_eq!(written(&rig), ["write 1"]);
        assert_eq!(
            rig.h.manager.answer(9, Answer::Allow).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );

        hook(
            &rig,
            "PostToolUse",
            serde_json::json!({ "tool_name": "Bash" }),
        );
        ask(&rig, false);
        assert_eq!(refused(&rig, Answer::Allow), io::ErrorKind::InvalidInput);
        assert_eq!(
            refused(&rig, Answer::Options { picked: vec![0, 1] }),
            io::ErrorKind::InvalidInput
        );
        assert_eq!(
            refused(&rig, Answer::Options { picked: vec![3] }),
            io::ErrorKind::InvalidInput
        );
        rig.h
            .manager
            .answer(1, Answer::Options { picked: vec![1] })
            .unwrap();
        assert_eq!(written(&rig), ["write 1", "write 2"]);

        hook(
            &rig,
            "PostToolUse",
            serde_json::json!({ "tool_name": "AskUserQuestion" }),
        );
        ask(&rig, true);
        rig.h
            .manager
            .answer(1, Answer::Options { picked: vec![2, 0] })
            .unwrap();
        assert_eq!(
            written(&rig).last().unwrap(),
            "write  \x1b[B\x1b[B \x1b[C\r"
        );
    }

    #[test]
    fn new_session_puts_the_prompt_last_after_the_configured_arguments() {
        let rig = rig();
        let mut den = DenFile::default();
        den.options
            .extra
            .insert("claudeArgs".into(), serde_json::json!(["--model", "haiku"]));
        rig.reading.save_den(&den).unwrap();
        let new = |prompt: Option<&str>| NewSession {
            cwd: rig.cwd.clone(),
            prompt: prompt.map(str::to_string),
            cols: 100,
            rows: 40,
            worktree: None,
            base_ref: None,
            continues: None,
            account: None,
        };
        rig.h
            .manager
            .new_session(new(Some("fix the login bug")))
            .unwrap();
        let args = rig.h.fake.options(0).args;
        assert_eq!(args[0], os("--session-id"));
        assert_eq!(
            args[2..],
            [os("--model"), os("haiku"), os("fix the login bug")]
        );
        assert_eq!(rig.h.fake.options(0).size.cols, 100);

        rig.h.manager.new_session(new(Some("  "))).unwrap();
        rig.h.manager.new_session(new(None)).unwrap();
        assert_eq!(
            rig.h.fake.options(1).args[2..],
            [os("--model"), os("haiku")]
        );
        assert_eq!(
            rig.h.fake.options(2).args[2..],
            [os("--model"), os("haiku")]
        );
    }

    #[test]
    fn a_started_sessions_record_keeps_its_account() {
        let rig = rig();
        let mut req = request(None);
        req.account = Some("X".to_string());
        let id = rig.h.manager.start(req).unwrap().claude_session_id.unwrap();
        let saved = rig.reading.load_sessions().sessions;
        assert_eq!(
            saved
                .iter()
                .find(|r| r.id == id)
                .unwrap()
                .account
                .as_deref(),
            Some("X")
        );
    }

    #[test]
    fn new_session_args_carry_the_worktree_name_after_the_prompt() {
        let rig = rig();
        let new = |worktree: Option<&str>, prompt: Option<&str>| NewSession {
            cwd: rig.cwd.clone(),
            prompt: prompt.map(str::to_string),
            cols: 100,
            rows: 40,
            worktree: worktree.map(str::to_string),
            base_ref: None,
            continues: None,
            account: None,
        };
        rig.h
            .manager
            .new_session(new(Some("nw-1482"), Some("fix the login bug")))
            .unwrap();
        let args = rig.h.fake.options(0).args;
        assert_eq!(args[0], os("--session-id"));
        assert_eq!(
            args[2..],
            [os("fix the login bug"), os("--worktree"), os("nw-1482")]
        );

        rig.h.manager.new_session(new(Some(""), None)).unwrap();
        assert_eq!(rig.h.fake.options(1).args[2..], [os("--worktree")]);
    }

    #[test]
    fn resume_session_refuses_a_running_id_and_resumes_a_stopped_one_in_its_folder() {
        let rig = rig();
        let id = rig
            .h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        let error = rig.h.manager.resume_session(&id, 120, 30).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(error.to_string(), "already running");
        assert_eq!(
            rig.h
                .manager
                .resume_session("missing", 120, 30)
                .unwrap_err()
                .kind(),
            io::ErrorKind::NotFound
        );

        hook(
            &rig,
            "UserPromptSubmit",
            serde_json::json!({ "session_title": "Orders export" }),
        );
        rig.h.fake.exit(0, 0);
        let started = rig.h.manager.resume_session(&id, 90, 20).unwrap();
        assert_eq!(started.id, 2);
        assert_eq!(started.claude_session_id.as_deref(), Some(id.as_str()));
        let options = rig.h.fake.options(1);
        assert_eq!(options.args[..2], [os("--resume"), os(&id)]);
        assert_eq!(options.cwd, PathBuf::from(&rig.cwd));
        let row = last_row(&rig);
        assert_eq!(row.terminal, Some(2));
        assert_eq!(row.name.as_deref(), Some("Orders export"));
        assert_eq!(
            rig.h
                .manager
                .resume_session(&id, 90, 20)
                .unwrap_err()
                .kind(),
            io::ErrorKind::AlreadyExists
        );
    }

    #[test]
    fn the_session_title_of_a_hook_is_the_name_and_is_kept() {
        let rig = rig();
        let id = rig
            .h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        hook(
            &rig,
            "UserPromptSubmit",
            serde_json::json!({ "prompt": "hi", "session_title": "Orders CSV export" }),
        );
        assert_eq!(last_row(&rig).name.as_deref(), Some("Orders CSV export"));
        let saved = rig.reading.load_sessions().sessions;
        assert_eq!(
            saved.iter().find(|r| r.id == id).unwrap().name.as_deref(),
            Some("Orders CSV export")
        );
    }

    #[test]
    fn done_clears_seen_and_mark_seen_sets_it() {
        let rig = rig();
        let id = rig
            .h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        assert_eq!(
            rig.h.manager.mark_seen("missing").unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
        rig.h.manager.mark_seen(&id).unwrap();
        assert!(last_row(&rig).seen);
        hook(&rig, "Stop", serde_json::json!({}));
        let row = last_row(&rig);
        assert_eq!((row.state, row.seen), (SessionState::Done, false));
        rig.h.manager.mark_seen(&id).unwrap();
        assert!(rig.reading.load_sessions().sessions[0].seen);
    }

    #[test]
    fn a_sleeping_session_has_no_terminal_and_the_exit_sends_a_row() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(&rig, "Stop", serde_json::json!({}));
        let terminal = lock(&rig.h.manager.inner.registry).terminals[&1].clone();
        rig.h.manager.inner.put_to_sleep(1, &terminal);
        let row = last_row(&rig);
        assert_eq!((row.terminal, row.state), (None, SessionState::Asleep));
        let before = rows(&rig).len();
        rig.h.fake.exit(0, 1);
        let after = rows(&rig).split_off(before);
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].terminal, None);
    }

    #[test]
    fn save_ui_round_trips_through_den_json() {
        let rig = rig();
        let ui = serde_json::json!({ "left": 320, "theme": "dark" });
        rig.h.manager.save_ui(ui.clone()).unwrap();
        assert_eq!(rig.reading.load_den().ui, ui);
        assert_eq!(rig.h.manager.snapshot().ui, ui);
        let bare = harness(Vec::new());
        assert!(bare.manager.save_ui(ui).is_err());
    }

    #[test]
    fn act_types_a_command_into_an_idle_session() {
        use crate::api::ActResult;
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        rig.h
            .fake
            .output(0, b"\x1b]7501;state=idle:app=claude-code\x07");
        let result = rig
            .h
            .manager
            .act(1, TypedAction::Compact { focus: None })
            .unwrap();
        assert_eq!(result, ActResult::Typed);
        assert_eq!(written(&rig), ["write /compact\r"]);
        assert_eq!(last_row(&rig).pending, None);
    }

    #[test]
    fn act_copies_a_slash_command_and_types_nothing_when_typing_is_off() {
        use crate::api::ActResult;
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        let mut den = rig.reading.load_den();
        den.options.typing = false;
        rig.reading.save_den(&den).unwrap();
        let result = rig
            .h
            .manager
            .act(1, TypedAction::Compact { focus: None })
            .unwrap();
        assert_eq!(
            result,
            ActResult::Copied {
                text: "/compact".to_string()
            }
        );
        assert!(written(&rig).is_empty());
        assert_eq!(last_row(&rig).pending, None);
        assert_eq!(
            rig.h
                .manager
                .act(
                    1,
                    TypedAction::Draft {
                        text: "plain text".into()
                    }
                )
                .unwrap_err(),
            "Typing into sessions is off (Settings > General)"
        );
        assert!(written(&rig).is_empty());
    }

    #[test]
    fn act_copies_a_mention_without_the_paste_markers_when_typing_is_off() {
        use crate::api::ActResult;
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        let mut den = rig.reading.load_den();
        den.options.typing = false;
        rig.reading.save_den(&den).unwrap();
        let result = rig
            .h
            .manager
            .act(
                1,
                TypedAction::Mention {
                    paths: vec!["C:\\x.txt".into(), "C:\\pic.png".into()],
                },
            )
            .unwrap();
        assert_eq!(
            result,
            ActResult::Copied {
                text: "@C:\\x.txt C:\\pic.png".to_string()
            }
        );
        assert!(written(&rig).is_empty());
        assert_eq!(last_row(&rig).pending, None);
    }

    #[test]
    fn act_queues_on_a_working_session_and_types_it_when_idle() {
        use crate::api::ActResult;
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(&rig, "UserPromptSubmit", serde_json::json!({}));
        let result = rig
            .h
            .manager
            .act(1, TypedAction::Compact { focus: None })
            .unwrap();
        assert_eq!(result, ActResult::Queued);
        assert_eq!(last_row(&rig).pending.as_deref(), Some("compact"));
        assert!(written(&rig).is_empty());
        rig.h
            .fake
            .output(0, b"\x1b]7501;state=idle:app=claude-code\x07");
        assert_eq!(written(&rig), ["write /compact\r"]);
        assert_eq!(last_row(&rig).pending, None);
    }

    #[test]
    fn act_cancel_drops_the_queued_action_without_typing() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(&rig, "UserPromptSubmit", serde_json::json!({}));
        rig.h.manager.act(1, TypedAction::Clear).unwrap();
        assert_eq!(last_row(&rig).pending.as_deref(), Some("clear"));
        rig.h.manager.act_cancel(1).unwrap();
        assert_eq!(last_row(&rig).pending, None);
        rig.h
            .fake
            .output(0, b"\x1b]7501;state=idle:app=claude-code\x07");
        assert!(written(&rig).is_empty());
    }

    #[test]
    fn act_keeps_a_half_typed_prompt_with_the_stash() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        rig.h.manager.write(1, b"half typed").unwrap();
        hook(&rig, "Stop", serde_json::json!({}));
        rig.h
            .manager
            .act(1, TypedAction::Compact { focus: None })
            .unwrap();
        assert_eq!(written(&rig), ["write half typed", "write \x13/compact\r"]);
        let terminal = lock(&rig.h.manager.inner.registry).terminals[&1].clone();
        assert!(lock(&terminal.awake).unsent);
    }

    #[test]
    fn act_refuses_model_an_unknown_terminal_and_an_ended_one() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(&rig, "Stop", serde_json::json!({}));
        assert_eq!(
            rig.h
                .manager
                .act(
                    1,
                    TypedAction::Model {
                        name: "opus".into()
                    }
                )
                .unwrap_err(),
            "Den cannot do this yet; type the command in the session"
        );
        assert_eq!(
            rig.h.manager.act(9, TypedAction::Clear).unwrap_err(),
            "terminal 9 not found"
        );
        rig.h.fake.exit(0, 0);
        assert_eq!(
            rig.h.manager.act(1, TypedAction::Clear).unwrap_err(),
            "terminal 1 is not running"
        );
    }

    fn inspectors(rig: &Rig) -> Vec<crate::api::Inspector> {
        lock(&rig.h.events)
            .iter()
            .filter_map(|event| match event {
                Event::Inspector { inspector } => Some((**inspector).clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn hook_messages_feed_the_sessions_inspector() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        let id = "insp-steps";
        hook(
            &rig,
            "SessionStart",
            serde_json::json!({ "session_id": id, "source": "startup" }),
        );
        let before = rig.h.manager.inspector(id).unwrap().rev;
        hook(
            &rig,
            "PostToolUse",
            serde_json::json!({
                "cwd": "C:\\Users\\alex\\Projects\\api-server",
                "duration_ms": 40,
                "hook_event_name": "PostToolUse",
                "session_id": id,
                "tool_input": {
                    "activeForm": "Writing notes.txt",
                    "description": "Create notes.txt in the work folder with the first line.",
                    "subject": "Write notes.txt"
                },
                "tool_name": "TaskCreate",
                "tool_response": {
                    "task": {
                        "description": "Create notes.txt in the work folder with the first line.",
                        "id": "1",
                        "subject": "Write notes.txt"
                    }
                },
                "tool_use_id": "toolu_fake_2"
            }),
        );
        hook(
            &rig,
            "PostToolUse",
            serde_json::json!({
                "cwd": "C:\\Users\\alex\\Projects\\api-server",
                "duration_ms": 84,
                "hook_event_name": "PostToolUse",
                "session_id": id,
                "tool_input": {
                    "activeForm": "Adding second line",
                    "description": "Edit notes.txt to add a second line.",
                    "subject": "Add a second line to notes.txt"
                },
                "tool_name": "TaskCreate",
                "tool_response": {
                    "task": {
                        "description": "Edit notes.txt to add a second line.",
                        "id": "2",
                        "subject": "Add a second line to notes.txt"
                    }
                },
                "tool_use_id": "toolu_fake_3"
            }),
        );
        hook(
            &rig,
            "PostToolUse",
            serde_json::json!({
                "cwd": "C:\\Users\\alex\\Projects\\api-server",
                "duration_ms": 225,
                "hook_event_name": "PostToolUse",
                "session_id": id,
                "tool_input": { "status": "completed", "taskId": "1" },
                "tool_name": "TaskUpdate",
                "tool_response": {
                    "statusChange": { "from": "in_progress", "to": "completed" },
                    "success": true,
                    "taskId": "1",
                    "updatedFields": ["status"]
                },
                "tool_use_id": "toolu_fake_7"
            }),
        );
        let sent = inspectors(&rig).pop().expect("an inspector event");
        assert_eq!(sent.claude_session_id, id);
        let steps: Vec<(&str, &str, &str)> = sent
            .plan
            .as_ref()
            .unwrap()
            .steps
            .iter()
            .map(|step| (step.id.as_str(), step.text.as_str(), step.status.as_str()))
            .collect();
        assert_eq!(
            steps,
            [
                ("1", "Write notes.txt", "completed"),
                ("2", "Add a second line to notes.txt", "pending"),
            ]
        );
        assert!(sent.rev > before);
        let after = rig.h.manager.inspector(id).unwrap();
        assert!(after.rev > sent.rev);
        assert_eq!(after.plan.unwrap().steps.len(), 2);
    }

    #[test]
    fn a_job_start_and_end_reach_the_inspector() {
        let rig = rig();
        let id = rig
            .h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        let started = rig.h.manager.job_start(&id, "echo den").unwrap();
        assert!(started.running);
        let sent = inspectors(&rig).pop().expect("an inspector event");
        assert_eq!(sent.claude_session_id, id);
        assert_eq!(sent.jobs.len(), 1);
        assert!(sent.jobs[0].running);
        let deadline = Instant::now() + Duration::from_secs(20);
        while !inspectors(&rig)
            .last()
            .is_some_and(|sent| sent.jobs.iter().any(|job| !job.running))
        {
            assert!(Instant::now() < deadline, "timed out: the job to end");
            thread::sleep(Duration::from_millis(25));
        }
        let sent = inspectors(&rig).pop().unwrap();
        let job = sent.jobs.iter().find(|job| job.id == started.id).unwrap();
        assert!(!job.running);
        assert_eq!(job.exit_code, Some(0));
        assert_eq!(rig.h.manager.job_stop(99).unwrap_err(), "no such job");
        assert_eq!(rig.h.manager.job_output(99).unwrap_err(), "no such job");
    }

    #[test]
    fn btw_asked_adds_a_row_and_btw_remove_takes_it_away() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        hook(
            &rig,
            "SessionStart",
            serde_json::json!({ "session_id": "insp-btw" }),
        );
        let id = rig.h.manager.btw_asked("insp-btw", "What is a BTW?");
        assert_eq!(id, 1);
        let sent = inspectors(&rig).pop().expect("an inspector event");
        assert_eq!(sent.btw.len(), 1);
        assert_eq!(sent.btw[0].question, "What is a BTW?");
        assert_eq!(sent.btw[0].answer, None);
        let count = inspectors(&rig).len();
        rig.h.manager.btw_remove("insp-btw", &[99]);
        assert_eq!(inspectors(&rig).len(), count);
        rig.h.manager.btw_remove("insp-btw", &[id]);
        let sent = inspectors(&rig).pop().unwrap();
        assert!(sent.btw.is_empty());
        assert_eq!(rig.h.manager.btw_asked("insp-btw", "Second?"), 2);
    }

    #[test]
    fn a_session_without_hook_messages_has_no_inspector() {
        let rig = rig();
        let id = rig
            .h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        assert!(rig.h.manager.inspector(&id).is_none());
        assert!(inspectors(&rig).is_empty());
    }

    #[test]
    fn edit_env_sets_force_hyperlink_and_the_helper_when_the_box_is_on() {
        let helper = Path::new("C:\\den\\den-helper.exe");
        let base = vars(&[("VISUAL", "code -w"), ("EDITOR", "vim")]);
        let url = "http://127.0.0.1:9/hook/Edit?terminal=1";
        assert_eq!(
            edit_env(true, Some(helper), Some(url), Some("tok"), &base),
            vec![
                ("FORCE_HYPERLINK".to_string(), "1".to_string()),
                ("VISUAL".to_string(), "C:\\den\\den-helper.exe".to_string()),
                ("DEN_EDIT_URL".to_string(), url.to_string()),
                ("DEN_EDIT_TOKEN".to_string(), "tok".to_string()),
                ("DEN_USER_VISUAL".to_string(), "code -w".to_string()),
            ]
        );
        let spaced = Path::new("C:\\den tools\\den-helper.exe");
        let changes = edit_env(
            true,
            Some(spaced),
            Some("u"),
            Some("t"),
            &vars(&[("EDITOR", "notepad")]),
        );
        assert_eq!(changes[1].1, "\"C:\\den tools\\den-helper.exe\"");
        assert_eq!(
            changes[4],
            ("DEN_USER_VISUAL".to_string(), "notepad".to_string())
        );
        let plain = vec![("FORCE_HYPERLINK".to_string(), "1".to_string())];
        assert_eq!(
            edit_env(false, Some(helper), Some("u"), Some("t"), &base),
            plain
        );
        assert_eq!(edit_env(true, None, None, None, &base), plain);
        assert!(
            !edit_env(true, Some(helper), Some("u"), Some("t"), &vars(&[]))
                .iter()
                .any(|(key, _)| key == "DEN_USER_VISUAL")
        );
    }

    #[test]
    fn a_claude_start_gets_force_hyperlink_and_keeps_the_callers_env() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        let mut req = request(None);
        req.env = vec![("CLAUDE_CONFIG_DIR".into(), "C:\\cfg".into())];
        h.manager.start(req).unwrap();
        let env = h.fake.options(0).env;
        let value =
            |name: &str| env_value(&env, name).map(|value| value.to_string_lossy().into_owned());
        assert_eq!(value("FORCE_HYPERLINK").as_deref(), Some("1"));
        assert_eq!(value("CLAUDE_CONFIG_DIR").as_deref(), Some("C:\\cfg"));
    }

    #[test]
    fn an_edit_hook_opens_the_box_and_edit_done_writes_the_file_back() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        let tmp = TempDir::new();
        let file = tmp.file("claude-prompt-t.md");
        fs::write(&file, "hello").unwrap();
        hook(
            &rig,
            "Edit",
            serde_json::json!({ "file_path": file.display().to_string() }),
        );
        let request = lock(&rig.h.events)
            .iter()
            .find_map(|event| match event {
                Event::Edit { request } => Some(request.clone()),
                _ => None,
            })
            .expect("an edit event");
        assert_eq!(request.terminal, 1);
        assert_eq!(request.text, "hello");
        rig.h
            .manager
            .edit_done(&request.token, Some("hi".into()))
            .unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "hi");
        assert!(tmp.0.join("claude-prompt-t.md.den-done").is_file());
        assert!(
            lock(&rig.h.events).iter().any(
                |event| matches!(event, Event::EditClosed { token } if *token == request.token)
            )
        );
        assert_eq!(
            rig.h
                .manager
                .edit_done(&request.token, None)
                .unwrap_err()
                .kind(),
            io::ErrorKind::NotFound
        );
    }

    #[test]
    fn an_edit_hook_for_another_file_sends_nothing() {
        let rig = rig();
        rig.h.manager.start(request(None)).unwrap();
        let tmp = TempDir::new();
        let notes = tmp.file("notes.md");
        fs::write(&notes, "x").unwrap();
        let missing = tmp.0.join("claude-prompt-gone.md");
        let big = tmp.file("claude-prompt-big.md");
        fs::write(&big, vec![b'a'; 1024 * 1024 + 1]).unwrap();
        for file in [&notes, &missing] {
            hook(
                &rig,
                "Edit",
                serde_json::json!({ "file_path": file.display().to_string() }),
            );
        }
        assert!(
            !lock(&rig.h.events)
                .iter()
                .any(|event| matches!(event, Event::Edit { .. }))
        );
        assert!(!tmp.0.join("notes.md.den-done").exists());
        hook(
            &rig,
            "Edit",
            serde_json::json!({ "file_path": big.display().to_string() }),
        );
        assert!(edit::done_path(&big).is_file());
    }

    #[test]
    fn a_sessions_pictures_come_from_the_transcript_its_hooks_reported() {
        let rig = rig();
        let id = rig
            .h
            .manager
            .start(request(None))
            .unwrap()
            .claude_session_id
            .unwrap();
        hook(
            &rig,
            "UserPromptSubmit",
            serde_json::json!({
                "session_id": id,
                "transcript_path": fixture("two-messages.jsonl").display().to_string(),
            }),
        );
        let infos = rig.h.manager.session_images(&id).unwrap();
        assert_eq!(infos.len(), 3);
        assert!(
            rig.h
                .manager
                .session_image(&id, 2)
                .unwrap()
                .starts_with("data:image/png;base64,")
        );
    }

    #[test]
    fn a_stored_sessions_pictures_come_from_its_account_folder() {
        let rig = rig();
        let dir = rig._tmp.dir("cfg");
        let mut den = rig.reading.load_den();
        den.accounts.push(crate::store::Account {
            name: "Work".into(),
            config_dir: dir.clone(),
            extra: Default::default(),
        });
        rig.reading.save_den(&den).unwrap();
        let mut file = rig.reading.load_sessions();
        file.sessions.push(SessionRecord {
            id: "pic-1".into(),
            cwd: PathBuf::from("C:\\Users\\alex\\src\\api-server"),
            account: Some(dir.display().to_string()),
            ..SessionRecord::default()
        });
        rig.reading.save_sessions(&file).unwrap();
        assert_eq!(
            rig.h
                .manager
                .session_images("pic-1")
                .unwrap_err()
                .to_string(),
            "this session has no transcript yet"
        );
        let target = dir
            .join("projects")
            .join("C--Users-alex-src-api-server")
            .join("pic-1.jsonl");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::copy(fixture("two-messages.jsonl"), &target).unwrap();
        assert_eq!(rig.h.manager.session_images("pic-1").unwrap().len(), 3);
    }

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("images")
            .join(name)
    }

    #[test]
    fn the_projects_folder_name_replaces_everything_but_letters_and_digits() {
        assert_eq!(
            edit::project_folder("C:\\Users\\alex\\src\\api-server"),
            "C--Users-alex-src-api-server"
        );
    }
}
