//! The store: JSON files under `%APPDATA%\Den` (or the folder `DEN_HOME` names), written so that a
//! kill in the middle of a save cannot leave a broken file.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

fn default_version() -> u64 {
    1
}

fn default_sleep_minutes() -> u64 {
    75
}

fn default_ui() -> Value {
    Value::Object(Map::new())
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    path.with_file_name(name)
}

/// Writes `value` to `path`: the bytes go to `<file>.tmp`, the old `path` is copied to `<file>.bak`,
/// and then the `.tmp` replaces `path` in one step. `path` is never seen half written.
fn save<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    let bytes = serde_json::to_vec_pretty(value).map_err(io::Error::other)?;
    let temp = sibling(path, ".tmp");
    let mut file = std::fs::File::create(&temp)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);
    if path.exists() {
        std::fs::copy(path, sibling(path, ".bak"))?;
    }
    std::fs::rename(&temp, path)
}

/// Reads `path`. Missing gives `T::default()`. A file that does not parse is kept as
/// `<file>.broken-<unix ms>` and `<file>.bak` is tried; when that fails too, `T::default()`.
/// A file that exists but cannot be read (another program holds it) is tried again for a moment,
/// then `<file>.bak` is used, so a short lock never turns the user's data into the defaults.
fn load<T: DeserializeOwned + Default>(path: &Path) -> T {
    let mut tries = 0;
    let bytes = loop {
        match std::fs::read(path) {
            Ok(bytes) => break bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return T::default(),
            Err(_) if tries < 10 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Err(_) => return load_backup(path),
        }
    };
    if let Ok(value) = serde_json::from_slice(&bytes) {
        return value;
    }
    let broken = sibling(path, &format!(".broken-{}", unix_ms()));
    let _ = std::fs::rename(path, &broken);
    load_backup(path)
}

fn load_backup<T: DeserializeOwned + Default>(path: &Path) -> T {
    std::fs::read(sibling(path, ".bak"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// One session of the app, as `sessions.json` keeps it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub cwd: PathBuf,
    #[serde(default)]
    pub workspace: Option<String>,
    #[serde(default)]
    pub account: Option<String>,
    #[serde(default)]
    pub created: u64,
    #[serde(default)]
    pub last_active: u64,
    #[serde(default)]
    pub last_state: Option<String>,
    #[serde(default)]
    pub seen: bool,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// `sessions.json`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SessionsFile {
    #[serde(default = "default_version")]
    pub version: u64,
    #[serde(default)]
    pub sessions: Vec<SessionRecord>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for SessionsFile {
    fn default() -> Self {
        SessionsFile {
            version: default_version(),
            sessions: Vec::new(),
            extra: Map::new(),
        }
    }
}

/// The app options of `den.json`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DenOptions {
    #[serde(default = "default_sleep_minutes")]
    pub sleep_minutes: u64,
    /// Den's own update check, the only network call Den makes by itself.
    #[serde(default = "default_update_check")]
    pub update_check: bool,
    #[serde(default)]
    pub notify: crate::notify::NotifyOptions,
    /// Den starts when Windows starts (the `Run` key of the current user).
    #[serde(default)]
    pub start_with_windows: bool,
    /// The window's close button hides Den to the tray; off, it quits.
    #[serde(default = "yes")]
    pub close_to_tray: bool,
    /// Buttons may type into a session; off, they copy the command instead.
    #[serde(default = "yes")]
    pub typing: bool,
    #[serde(default)]
    pub new_sessions: NewSessionOptions,
    #[serde(default)]
    pub terminal: TerminalOptions,
    /// The `claude.exe` the user chose on the first start screen; tried before `PATH`.
    #[serde(default)]
    pub claude_path: Option<String>,
    #[serde(default)]
    pub seen: SeenOptions,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

fn yes() -> bool {
    true
}

/// One-time screens the user has closed.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SeenOptions {
    pub welcome: bool,
    pub hooks_notice: bool,
}

/// What a new session starts with. `None` leaves Claude Code's own setting.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NewSessionOptions {
    pub worktree_options: bool,
    /// `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in Den's sessions: behaviour, so off until the user turns it on.
    pub task_tools: bool,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission_mode: Option<String>,
}

/// How Claude Code draws inside Den, given at each session start.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TerminalOptions {
    /// `tui: "fullscreen"`; off, Claude Code's own `tui` setting.
    pub fullscreen: bool,
    /// Claude Code's `theme` for new sessions (`dark`, `light`, ...), set by the page while
    /// "follow the app theme" is on; `None` leaves Claude Code's own.
    pub claude_theme: Option<String>,
    /// Ctrl+G opens Claude Code's prompt in Den's box (`VISUAL` is den-helper); off, Claude
    /// Code's own editor. Read at session start.
    pub ctrl_g_box: bool,
}

impl Default for TerminalOptions {
    fn default() -> Self {
        TerminalOptions {
            fullscreen: true,
            claude_theme: None,
            ctrl_g_box: true,
        }
    }
}

fn default_update_check() -> bool {
    true
}

impl Default for DenOptions {
    fn default() -> Self {
        DenOptions {
            sleep_minutes: default_sleep_minutes(),
            update_check: default_update_check(),
            notify: crate::notify::NotifyOptions::default(),
            start_with_windows: false,
            close_to_tray: true,
            typing: true,
            new_sessions: NewSessionOptions::default(),
            terminal: TerminalOptions::default(),
            claude_path: None,
            seen: SeenOptions::default(),
            extra: Map::new(),
        }
    }
}

/// One Claude Code account; `config_dir` is the folder holding its `.claude.json`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub config_dir: PathBuf,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// One workspace of the sidebar.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub short: String,
    #[serde(default)]
    pub folders: Vec<PathBuf>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// `den.json`. `ui` is opaque to the core; the page owns it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DenFile {
    #[serde(default = "default_version")]
    pub version: u64,
    #[serde(default, deserialize_with = "crate::settings::lenient_options")]
    pub options: DenOptions,
    #[serde(default)]
    pub accounts: Vec<Account>,
    #[serde(default)]
    pub workspaces: Vec<Workspace>,
    #[serde(default = "default_ui")]
    pub ui: Value,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for DenFile {
    fn default() -> Self {
        DenFile {
            version: default_version(),
            options: DenOptions::default(),
            accounts: Vec::new(),
            workspaces: Vec::new(),
            ui: default_ui(),
            extra: Map::new(),
        }
    }
}

/// The folder the JSON files of one machine live in.
pub struct Store {
    dir: PathBuf,
}

impl Store {
    /// The folder the store's files live in.
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The store of this machine: `DEN_HOME`, or `%APPDATA%\Den`.
    pub fn open() -> io::Result<Store> {
        let from_env = |name: &str| std::env::var_os(name).filter(|value| !value.is_empty());
        let dir = match from_env("DEN_HOME") {
            Some(home) => PathBuf::from(home),
            None => {
                let appdata = from_env("APPDATA")
                    .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "APPDATA is not set"))?;
                PathBuf::from(appdata).join("Den")
            }
        };
        Store::at(dir)
    }

    /// The store in `dir`, created when missing.
    pub fn at(dir: PathBuf) -> io::Result<Store> {
        std::fs::create_dir_all(&dir)?;
        Ok(Store { dir })
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    pub fn load_sessions(&self) -> SessionsFile {
        load(&self.path("sessions.json"))
    }

    pub fn save_sessions(&self, file: &SessionsFile) -> io::Result<()> {
        save(&self.path("sessions.json"), file)
    }

    pub fn load_den(&self) -> DenFile {
        load(&self.path("den.json"))
    }

    pub fn save_den(&self, file: &DenFile) -> io::Result<()> {
        save(&self.path("den.json"), file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static NEXT_DIR: AtomicU32 = AtomicU32::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> TempDir {
            let dir = std::env::temp_dir().join(format!(
                "den-core-store-{}-{}",
                std::process::id(),
                NEXT_DIR.fetch_add(1, Ordering::SeqCst)
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        fn store(&self) -> Store {
            Store::at(self.0.clone()).unwrap()
        }

        fn path(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }

        fn names(&self) -> Vec<String> {
            std::fs::read_dir(&self.0)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn record(id: &str) -> SessionRecord {
        SessionRecord {
            id: id.to_string(),
            name: Some(format!("name of {id}")),
            cwd: PathBuf::from(r"C:\Users\alex\project"),
            workspace: Some("w1".to_string()),
            account: Some("work".to_string()),
            created: 1_700_000_000_000,
            last_active: 1_700_000_001_000,
            last_state: Some("working".to_string()),
            seen: true,
            extra: Map::new(),
        }
    }

    fn ids(file: &SessionsFile) -> Vec<String> {
        file.sessions
            .iter()
            .map(|record| record.id.clone())
            .collect()
    }

    fn read_json(path: PathBuf) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn each_file_round_trips() {
        let tmp = TempDir::new();
        let store = tmp.store();

        let sessions = SessionsFile {
            sessions: vec![record("s0"), record("s1")],
            ..SessionsFile::default()
        };
        store.save_sessions(&sessions).unwrap();
        assert_eq!(store.load_sessions(), sessions);

        let den = DenFile {
            options: DenOptions {
                sleep_minutes: 90,
                ..DenOptions::default()
            },
            accounts: vec![Account {
                name: "work".to_string(),
                config_dir: PathBuf::from(r"C:\accounts\work"),
                ..Account::default()
            }],
            workspaces: vec![Workspace {
                id: "w1".to_string(),
                name: "Den".to_string(),
                short: "den".to_string(),
                folders: vec![PathBuf::from(r"C:\p")],
                ..Workspace::default()
            }],
            ui: serde_json::json!({ "sidebar": "wide", "keys": ["ctrl+k"] }),
            ..DenFile::default()
        };
        store.save_den(&den).unwrap();
        assert_eq!(store.load_den(), den);
    }

    #[test]
    fn unknown_fields_survive_a_load_and_save() {
        let tmp = TempDir::new();
        let store = tmp.store();

        std::fs::write(
            tmp.path("sessions.json"),
            r#"{"version": 7, "futureTop": {"a": 1}, "sessions": [{"id": "s0", "cwd": "C:\\p", "created": 5, "lastActive": 6, "futureRecord": [1, 2]}]}"#,
        )
        .unwrap();
        let sessions = store.load_sessions();
        assert_eq!(sessions.version, 7);
        store.save_sessions(&sessions).unwrap();
        let saved = read_json(tmp.path("sessions.json"));
        assert_eq!(saved["futureTop"], serde_json::json!({ "a": 1 }));
        assert_eq!(
            saved["sessions"][0]["futureRecord"],
            serde_json::json!([1, 2])
        );

        std::fs::write(
            tmp.path("den.json"),
            r#"{"version": 1, "futureTop": true, "options": {"sleepMinutes": 30, "futureOption": "x"}, "accounts": [{"name": "work", "configDir": "C:\\w", "futureAccount": 2}], "ui": {"sidebar": "wide"}}"#,
        )
        .unwrap();
        let den = store.load_den();
        assert_eq!(den.options.sleep_minutes, 30);
        assert_eq!(den.ui, serde_json::json!({ "sidebar": "wide" }));
        store.save_den(&den).unwrap();
        let saved = read_json(tmp.path("den.json"));
        assert_eq!(saved["futureTop"], serde_json::json!(true));
        assert_eq!(saved["options"]["futureOption"], serde_json::json!("x"));
        assert_eq!(saved["accounts"][0]["futureAccount"], serde_json::json!(2));
        assert_eq!(saved["ui"], serde_json::json!({ "sidebar": "wide" }));
    }

    #[test]
    fn missing_files_give_the_defaults_and_the_folder_is_created() {
        let tmp = TempDir::new();
        let dir = tmp.0.join("fresh");
        let store = Store::at(dir.clone()).unwrap();
        assert!(dir.is_dir());
        assert_eq!(store.load_sessions(), SessionsFile::default());
        assert_eq!(store.load_sessions().version, 1);
        assert_eq!(store.load_den(), DenFile::default());
    }

    #[test]
    fn a_broken_file_is_renamed_and_the_backup_is_used() {
        let tmp = TempDir::new();
        let store = tmp.store();
        let first = SessionsFile {
            sessions: vec![record("keep")],
            ..SessionsFile::default()
        };
        store.save_sessions(&first).unwrap();
        let second = SessionsFile {
            sessions: vec![record("second")],
            ..SessionsFile::default()
        };
        store.save_sessions(&second).unwrap();

        std::fs::write(tmp.path("sessions.json"), b"{ not json").unwrap();
        let loaded = store.load_sessions();
        assert_eq!(ids(&loaded), ["keep"]);
        assert!(!tmp.path("sessions.json").exists());
        let broken: Vec<String> = tmp
            .names()
            .into_iter()
            .filter(|name| name.contains(".broken-"))
            .collect();
        assert_eq!(broken.len(), 1);
    }

    #[test]
    fn a_broken_file_and_backup_give_the_defaults() {
        let tmp = TempDir::new();
        let store = tmp.store();
        std::fs::write(tmp.path("sessions.json"), b"{ broken").unwrap();
        std::fs::write(tmp.path("sessions.json.bak"), b"also broken").unwrap();
        assert_eq!(store.load_sessions(), SessionsFile::default());
        let broken = tmp
            .names()
            .into_iter()
            .filter(|name| name.contains(".broken-"))
            .count();
        assert_eq!(broken, 1);
    }

    #[test]
    fn den_defaults_have_sleep_minutes_75() {
        let tmp = TempDir::new();
        let store = tmp.store();
        assert_eq!(DenFile::default().options.sleep_minutes, 75);
        assert_eq!(store.load_den().options.sleep_minutes, 75);
        assert_eq!(store.load_den().ui, Value::Object(Map::new()));
    }
}
