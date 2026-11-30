//! What the window may ask of the core, and what the core tells the window.

use serde::{Deserialize, Serialize};

/// A terminal of this app run. Not Claude Code's session id.
pub type TerminalId = u32;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    /// Where the program is started.
    pub cwd: String,
    /// `None` starts the installed Claude Code. A path starts that program (tests and the dev panel).
    pub program: Option<String>,
    pub args: Vec<String>,
    /// Added to the environment Den builds. An empty value removes the variable.
    pub env: Vec<(String, String)>,
    pub cols: u16,
    pub rows: u16,
    /// `AccountInfo.id` the session runs under; kept in its record so a resume uses it too.
    #[serde(default)]
    pub account: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub id: TerminalId,
    pub pid: u32,
    /// The id Claude Code was started with (`--session-id`), when Den started Claude Code.
    pub claude_session_id: Option<String>,
}

/// Non-output news, as JSON. Output goes as raw bytes through the attached channel.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    /// A session row was added or changed. A row whose `terminal` is set takes that terminal from
    /// any other row (after `/clear` the terminal moves to the new session id).
    Session {
        session: Box<SessionInfo>,
    },
    /// The program is gone and every byte it wrote has been delivered.
    Exited {
        id: TerminalId,
        code: u32,
    },
    /// The view is this many bytes behind and the program is paused until it catches up.
    Paused {
        id: TerminalId,
        behind: u64,
    },
    Resumed {
        id: TerminalId,
    },
    /// The whole inspector of one session; one with a `rev` below the page's copy is dropped.
    Inspector {
        inspector: Box<Inspector>,
    },
    /// What the session is doing changed, from a hook or from Claude Code's status report.
    State {
        id: TerminalId,
        state: SessionState,
        /// The tool, the question or the turn's summary, when there is one.
        detail: Option<String>,
    },
    /// Den's options changed (after `settings_set`); the whole set.
    Settings {
        settings: Box<Settings>,
    },
    /// The account list changed, or an account signed in or out.
    Accounts {
        accounts: Vec<AccountInfo>,
    },
    /// A Claude Code settings file changed outside Den (`ConfigChange` hook): read it again.
    ClaudeConfig {
        path: String,
    },
    /// Claude Code opened its prompt in an editor (Ctrl+G); Den's box shows it.
    Edit {
        request: EditRequest,
    },
    /// The edit with this token ended (answered, cancelled, or its session is gone).
    EditClosed {
        token: String,
    },
    /// Files dragged over the window: `phase` is "over", "leave" or "drop".
    Drop {
        phase: String,
        paths: Vec<String>,
    },
    /// The Claude Code Den starts changed (chosen by the user, or found again); `None` when none is found.
    Claude {
        path: Option<String>,
    },
    /// A session ran a whole turn without any of Den's hooks reaching Den (or they came back).
    HooksBlocked {
        terminal: TerminalId,
        blocked: bool,
    },
}

/// What the uninstaller lists: Den's changes to the user's setup, then Den's own folder.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UninstallInfo {
    pub rows: Vec<AddedRow>,
    /// Den's own folder (`DEN_HOME` or `%APPDATA%\Den`) and its size in bytes.
    pub den_dir: String,
    pub den_bytes: u64,
}

/// One change Den made, folded per file and key: undoing it puts back the value from before Den's
/// first write, and only while the value is still the one Den wrote last.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AddedRow {
    pub id: String,
    pub name: String,
    pub detail: String,
    /// False when the value changed since Den wrote it: the row is shown, and undo leaves it.
    pub can_undo: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UninstallResult {
    pub undone: Vec<String>,
    pub kept: Vec<String>,
    pub failed: Vec<UninstallFailure>,
    pub den_files_removed: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UninstallFailure {
    pub id: String,
    pub reason: String,
}

/// Claude Code's prompt, opened for editing (Ctrl+G) in Den's box.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EditRequest {
    pub token: String,
    pub terminal: TerminalId,
    pub text: String,
}

/// A picture in a session's transcript.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageInfo {
    /// Its place among the session's pictures, from 1, as Claude Code numbers them.
    pub index: u32,
    pub media_type: String,
    /// The file it came from, when the transcript names one.
    pub source: Option<String>,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SessionState {
    /// Nothing heard yet (also every program that is not Claude Code).
    Starting,
    Idle,
    Working,
    NeedsYou,
    Done,
    Error,
    Ended,
    /// Stopped by the sleep rule; the page resumes it with `--resume`.
    Asleep,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    pub id: TerminalId,
    pub pid: u32,
    pub running: bool,
    pub exit_code: Option<u32>,
    pub cols: u16,
    pub rows: u16,
    pub claude_session_id: Option<String>,
    pub state: SessionState,
    pub detail: Option<String>,
}

/// One Claude Code session, running or stored. Rows are keyed by `claude_session_id`.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub claude_session_id: String,
    /// The terminal that runs it now; `None` when it is not running.
    pub terminal: Option<TerminalId>,
    pub name: Option<String>,
    pub cwd: String,
    /// A workspace id from `den.json`; "general" when no workspace folder holds `cwd`.
    pub workspace: String,
    pub state: SessionState,
    pub detail: Option<String>,
    /// What the session waits for while `state` is `NeedsYou`, when Den knows it.
    pub request: Option<NeedsRequest>,
    /// Unix milliseconds.
    pub created: u64,
    pub last_active: u64,
    pub seen: bool,
    pub status: Option<StatusLine>,
    /// Counts up with every change Den sends; a row older than the one the page has is dropped.
    pub rev: u64,
    /// Set when this session is a part of a chain (Continue fresh).
    pub chain: Option<ChainRef>,
    /// The session uses Claude in Chrome (a Chrome tool ran).
    pub chrome: bool,
    pub transcript_bytes: Option<u64>,
    /// Context tokens at the end of the session's last turn, for a stored row.
    pub last_context_tokens: Option<u64>,
    /// A hand-off the session wrote, read from its last Stop.
    pub handoff: Option<Handoff>,
    /// The label of a typed action that waits for the session to be idle.
    pub pending: Option<String>,
    pub remote_control: Option<bool>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum NeedsRequest {
    Permission {
        tool: String,
        command: Option<String>,
        reason: Option<String>,
    },
    Question {
        question: String,
        options: Vec<String>,
        multi: bool,
    },
    /// Claude asks whether to hand off and continue in a fresh session.
    Handoff {
        recommended: bool,
        /// Unix milliseconds.
        asked: u64,
    },
}

/// What Claude Code's status line input says about a session.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StatusLine {
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission_mode: Option<String>,
    pub branch: Option<String>,
    pub context_tokens: Option<u64>,
    pub context_limit: Option<u64>,
    pub cost_usd: Option<f64>,
    pub fast: Option<bool>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub id: String,
    pub name: String,
    /// The tag, like "NWD".
    pub short: String,
    pub color: Option<String>,
    pub folders: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub path: String,
    pub name: String,
    pub branch: Option<String>,
    pub has_claude_md: bool,
}

/// Everything the page needs to draw at start. Events with a `rev` at or below `rev` are already
/// in it.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub sessions: Vec<SessionInfo>,
    pub workspaces: Vec<WorkspaceInfo>,
    /// The page's own saved look (`den.json` `ui`), opaque to the core.
    pub ui: serde_json::Value,
    /// The folder Den was started in.
    pub cwd: String,
    pub rev: u64,
    pub settings: Settings,
    pub accounts: Vec<AccountInfo>,
    /// The `claude.exe` Den starts; `None` when Claude Code is not found.
    pub claude: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSession {
    pub cwd: String,
    /// Typed as the first message once Claude Code is ready.
    pub prompt: Option<String>,
    pub cols: u16,
    pub rows: u16,
    /// A worktree name for `--worktree`.
    #[serde(default)]
    pub worktree: Option<String>,
    /// `fresh` or `head` (`worktree.baseRef`).
    #[serde(default)]
    pub base_ref: Option<String>,
    /// The session this one continues (Continue fresh): the new one joins its chain.
    #[serde(default)]
    pub continues: Option<String>,
    /// `AccountInfo.id` to start under; `None` is the default account.
    #[serde(default)]
    pub account: Option<String>,
}

/// A newer Den, found by the update check.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub notes: Option<String>,
    /// As the update server gives it (RFC 3339).
    pub date: Option<String>,
}

/// The answer to a `NeedsRequest`. The core types the bytes; the page never builds them.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Answer {
    Allow,
    /// Indexes into `NeedsRequest::Question::options`; one for a single answer.
    Options {
        picked: Vec<u32>,
    },
    /// The hand-off question: yes hands off, no keeps going.
    Handoff {
        yes: bool,
    },
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChainRef {
    /// The first part's Claude Code session id.
    pub id: String,
    /// 1 for the first part.
    pub part: u32,
    pub parts: u32,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Handoff {
    pub folder: String,
    /// The first prompt of the next part.
    pub start_line: String,
}

/// Something Den types into a session for a button (typing rule: only when the session is idle;
/// a half-typed prompt is kept with Ctrl+S, spike 24).
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TypedAction {
    Mode {
        mode: String,
    },
    Compact {
        focus: Option<String>,
    },
    Clear,
    Goal {
        condition: Option<String>,
    },
    Loop {
        every: Option<String>,
        prompt: String,
    },
    Schedule {
        text: Option<String>,
    },
    Fast {
        on: bool,
    },
    Model {
        name: String,
    },
    Effort {
        level: String,
    },
    RemoteControl {
        on: bool,
    },
    Interrupt,
    Btw {
        question: String,
    },
    Init,
    HandoffWrite,
    Draft {
        text: String,
    },
    Find {
        text: String,
    },
    /// Files for the prompt: `@path` for a file, the bare path for a picture (Claude Code shows
    /// `[Image #N]`), each as a bracketed paste of its own.
    Mention {
        paths: Vec<String>,
    },
    /// Claude Code's detailed transcript (Ctrl+O); the same action again leaves it.
    Transcript,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ActResult {
    Typed,
    /// The session is busy; it is typed once the session is idle (`SessionInfo::pending`).
    Queued,
    /// Typing is off: the page copies this text instead.
    Copied {
        text: String,
    },
}

/// One session's inspector.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Inspector {
    pub claude_session_id: String,
    pub rev: u64,
    pub plan: Option<Plan>,
    pub goal: Option<String>,
    pub loop_every: Option<String>,
    pub activity: Vec<ActivityRow>,
    pub files: Vec<FileRow>,
    pub artifacts: Vec<Artifact>,
    pub agents: Vec<AgentRow>,
    pub jobs: Vec<JobInfo>,
    pub btw: Vec<BtwRow>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub name: Option<String>,
    pub steps: Vec<PlanStep>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub id: String,
    pub text: String,
    /// `pending`, `in_progress` or `completed`, as Claude Code's task tools say.
    pub status: String,
    pub started: Option<u64>,
    pub ended: Option<u64>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ActivityRow {
    pub id: u64,
    /// Unix milliseconds.
    pub at: u64,
    /// `tool`, `edit`, `allowed`, `prompt`, `turn` or `error`.
    pub kind: String,
    pub title: String,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileRow {
    pub path: String,
    pub added: u32,
    pub removed: u32,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub title: String,
    pub url: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentRow {
    pub id: String,
    /// `subagent`, `teammate` or `shell`.
    pub kind: String,
    pub name: String,
    pub model: Option<String>,
    /// `running`, `done` or `error`.
    pub state: String,
    /// What it does now, when known.
    pub now: Option<String>,
    pub started: u64,
    pub ended: Option<u64>,
    pub tokens: Option<u64>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BtwRow {
    pub id: u32,
    pub question: String,
    pub answer: Option<String>,
    pub at: u64,
}

/// A background command Den runs for a session, in its own hidden console.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JobInfo {
    pub id: u32,
    pub claude_session_id: String,
    pub command: String,
    pub cwd: String,
    pub running: bool,
    pub exit_code: Option<u32>,
    pub started: u64,
    pub ended: Option<u64>,
    /// Output bytes seen so far (the last 256 KiB are kept).
    pub bytes: u64,
}

/// Den's own options (`den.json` `options`). The page sends a partial object of the same shape to
/// `settings_set`. Options only the page uses (theme, fonts, app keys) live in the page's `ui` look.
pub type Settings = crate::store::DenOptions;

/// One Claude login Den knows. The default account uses `~/.claude` and the home folder's
/// `.claude.json`; another one uses its own `CLAUDE_CONFIG_DIR`.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    /// `default` for the default account, else the config folder as written in `den.json`.
    pub id: String,
    pub name: String,
    /// `None` for the default account.
    pub config_dir: Option<String>,
    /// From `claude auth status --json`; `None` until it has been read.
    pub signed_in: Option<bool>,
    pub email: Option<String>,
    pub plan: Option<String>,
}

/// What Claude Code's own files say, for one account and (optionally) one project folder.
/// Read-only; values are never secrets (`.credentials.json` is never opened).
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeConfig {
    pub account: String,
    /// Every settings, memory and keybindings file looked at, found or not.
    pub files: Vec<CcFile>,
    /// The allow-listed keys Den shows, with the scope that wins.
    pub values: Vec<CcValue>,
    pub hooks: Vec<CcHook>,
    pub mcp: Vec<CcMcp>,
    pub plugins: Vec<CcPlugin>,
    pub folders: Vec<CcFolder>,
    pub permissions: Vec<CcRule>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CcFile {
    /// `user`, `project`, `local`, `managed`, `state` (`.claude.json`), `memory` (a CLAUDE.md or
    /// AGENTS.md) or `keybindings`.
    pub scope: String,
    pub path: String,
    pub exists: bool,
    /// Why the file could not be read or parsed.
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CcValue {
    /// Dotted for nested keys: `env.CLAUDE_CODE_SUBAGENT_MODEL`.
    pub key: String,
    pub value: serde_json::Value,
    /// The scope this value comes from.
    pub scope: String,
    /// A higher scope that sets the same key and wins over this one.
    pub overridden_by: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CcHook {
    pub event: String,
    pub matcher: Option<String>,
    pub command: String,
    pub scope: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CcMcp {
    pub name: String,
    pub scope: String,
    /// `stdio`, `http` or `sse`, when the entry says.
    pub kind: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CcPlugin {
    /// `name@marketplace`, as in `enabledPlugins`.
    pub name: String,
    pub enabled: bool,
    pub scope: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CcFolder {
    /// `skills`, `commands`, `agents` or `outputStyles`.
    pub kind: String,
    pub scope: String,
    pub path: String,
    pub names: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CcRule {
    pub scope: String,
    /// `allow`, `ask` or `deny`.
    pub kind: String,
    pub rule: String,
}

/// One allow-listed key written to one Claude Code settings file, on a click.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CcWrite {
    /// `user`, `project` or `local`; never `managed`.
    pub scope: String,
    /// Dotted for nested keys.
    pub key: String,
    /// `null` removes the key.
    pub value: serde_json::Value,
}
