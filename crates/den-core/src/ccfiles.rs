//! Reads Claude Code's own files for the Settings panes: settings scopes, `.claude.json`, memory
//! files, keybindings, and the skills, commands, agents and output styles folders. Read-only; never
//! opens `.credentials.json`.

use std::io;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::api::{CcFile, CcFolder, CcHook, CcMcp, CcPlugin, CcRule, CcValue, ClaudeConfig};
use crate::ccwrite::ALLOWED;

/// The machine-wide settings file, outside any account.
const MANAGED: &str = r"C:\Program Files\ClaudeCode\managed-settings.json";
/// The settings scopes in the order the panes show them.
const OUT_SCOPES: [&str; 4] = ["user", "project", "local", "managed"];
/// The settings scopes from highest precedence to lowest.
const PRECEDENCE: [&str; 4] = ["managed", "local", "project", "user"];

/// Where one account's files live.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Roots {
    /// `~/.claude`, or the account's `CLAUDE_CONFIG_DIR`.
    pub config_dir: PathBuf,
    /// `.claude.json`: in the home folder for the default account, else inside `config_dir`.
    pub state_file: PathBuf,
    /// The project folder, when the pane is for one.
    pub project: Option<PathBuf>,
}

impl Roots {
    /// The default account (`config_dir` `None`) or another one.
    pub fn new(home: &Path, config_dir: Option<&Path>, project: Option<&Path>) -> Roots {
        let (config_dir, state_file) = match config_dir {
            Some(dir) => (dir.to_path_buf(), dir.join(".claude.json")),
            None => (home.join(".claude"), home.join(".claude.json")),
        };
        Roots {
            config_dir,
            state_file,
            project: project.map(Path::to_path_buf),
        }
    }
}

/// The settings file of a writable scope (`user`, `project`, `local`); `None` for any other
/// scope, or `project`/`local` without a project.
pub fn settings_path(roots: &Roots, scope: &str) -> Option<PathBuf> {
    match scope {
        "user" => Some(roots.config_dir.join("settings.json")),
        "project" => roots
            .project
            .as_ref()
            .map(|p| p.join(".claude").join("settings.json")),
        "local" => roots
            .project
            .as_ref()
            .map(|p| p.join(".claude").join("settings.local.json")),
        _ => None,
    }
}

/// Everything the Settings panes show for `account` (its `AccountInfo.id`).
pub fn read(roots: &Roots, account: &str) -> ClaudeConfig {
    let scopes = scope_files(roots);
    let state = load(&roots.state_file);
    let keybindings = load(&roots.config_dir.join("keybindings.json"));
    ClaudeConfig {
        account: account.to_string(),
        files: files(roots, &scopes, &state, &keybindings),
        values: values(&scopes),
        hooks: hooks(&scopes),
        mcp: mcp(roots, &state),
        plugins: plugins(&scopes),
        folders: folders(roots),
        permissions: permissions(&scopes),
    }
}

/// One settings file, its scope name and what reading it found.
struct ScopeFile {
    name: &'static str,
    path: PathBuf,
    loaded: Loaded,
}

/// A JSON file's `exists`, its object and the reason it could not be read or parsed.
struct Loaded {
    exists: bool,
    object: Option<Map<String, Value>>,
    error: Option<String>,
}

/// Reads one JSON object file; a missing file is not an error.
fn load(path: &Path) -> Loaded {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Loaded {
                exists: false,
                object: None,
                error: None,
            };
        }
        Err(error) => {
            return Loaded {
                exists: true,
                object: None,
                error: Some(error.to_string()),
            };
        }
    };
    match serde_json::from_str(&text) {
        Ok(Value::Object(object)) => Loaded {
            exists: true,
            object: Some(object),
            error: None,
        },
        Ok(_) => Loaded {
            exists: true,
            object: None,
            error: Some("not a JSON object".to_string()),
        },
        Err(error) => Loaded {
            exists: true,
            object: None,
            error: Some(error.to_string()),
        },
    }
}

/// The settings files of this account: managed, user, and the project and local ones when there is
/// a project.
fn scope_files(roots: &Roots) -> Vec<ScopeFile> {
    let mut files = vec![
        ("managed", PathBuf::from(MANAGED)),
        ("user", roots.config_dir.join("settings.json")),
    ];
    if let Some(project) = &roots.project {
        files.push(("project", project.join(".claude").join("settings.json")));
        files.push(("local", project.join(".claude").join("settings.local.json")));
    }
    files
        .into_iter()
        .map(|(name, path)| {
            let loaded = load(&path);
            ScopeFile { name, path, loaded }
        })
        .collect()
}

fn scope_object<'a>(scopes: &'a [ScopeFile], name: &str) -> Option<&'a Map<String, Value>> {
    scopes
        .iter()
        .find(|scope| scope.name == name)?
        .loaded
        .object
        .as_ref()
}

/// The value at a dotted key: `env.X` is `X` inside `env`.
fn value_at<'a>(object: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    match key.split_once('.') {
        Some((head, tail)) => object.get(head)?.as_object()?.get(tail),
        None => object.get(key),
    }
}

fn sets(scopes: &[ScopeFile], name: &str, key: &str) -> bool {
    scope_object(scopes, name)
        .and_then(|object| value_at(object, key))
        .is_some()
}

/// One `CcValue` per allow-listed key and scope that sets it, ordered by key then by scope from
/// `user` to `managed`.
fn values(scopes: &[ScopeFile]) -> Vec<CcValue> {
    let mut values = Vec::new();
    for key in ALLOWED.iter().copied().chain(["model", "theme", "tui"]) {
        for scope in OUT_SCOPES {
            let Some(value) = scope_object(scopes, scope).and_then(|object| value_at(object, key))
            else {
                continue;
            };
            values.push(CcValue {
                key: key.to_string(),
                value: value.clone(),
                scope: scope.to_string(),
                overridden_by: winner(scopes, scope, key).map(str::to_string),
            });
        }
    }
    values
}

/// The highest scope that sets `key` and wins over `scope`.
fn winner(scopes: &[ScopeFile], scope: &str, key: &str) -> Option<&'static str> {
    let position = PRECEDENCE.iter().position(|name| *name == scope)?;
    PRECEDENCE[..position]
        .iter()
        .copied()
        .find(|name| sets(scopes, name, key))
}

/// Every inner hook of every `hooks` object, in scope order.
fn hooks(scopes: &[ScopeFile]) -> Vec<CcHook> {
    let mut hooks = Vec::new();
    for scope in OUT_SCOPES {
        let Some(events) = scope_object(scopes, scope)
            .and_then(|object| object.get("hooks"))
            .and_then(Value::as_object)
        else {
            continue;
        };
        for (event, groups) in events {
            let Some(groups) = groups.as_array() else {
                continue;
            };
            for group in groups {
                let matcher = group
                    .get("matcher")
                    .and_then(Value::as_str)
                    .filter(|matcher| !matcher.is_empty())
                    .map(str::to_string);
                let Some(inner) = group.get("hooks").and_then(Value::as_array) else {
                    continue;
                };
                for hook in inner {
                    let command = match hook.get("type").and_then(Value::as_str) {
                        Some("command") => hook.get("command").and_then(Value::as_str),
                        Some("http") => hook.get("url").and_then(Value::as_str),
                        _ => None,
                    };
                    if let Some(command) = command {
                        hooks.push(CcHook {
                            event: event.clone(),
                            matcher: matcher.clone(),
                            command: command.to_string(),
                            scope: scope.to_string(),
                        });
                    }
                }
            }
        }
    }
    hooks
}

/// The MCP server names of the account file (user), the project's entry in it (local) and the
/// project's `.mcp.json` (project).
fn mcp(roots: &Roots, state: &Loaded) -> Vec<CcMcp> {
    let mut servers = Vec::new();
    if let Some(object) = &state.object {
        push_mcp(&mut servers, object.get("mcpServers"), "user");
        if let Some(project) = &roots.project {
            let wanted = normalize(&project.display().to_string());
            if let Some(projects) = object.get("projects").and_then(Value::as_object) {
                for (path, entry) in projects {
                    if normalize(path) == wanted {
                        push_mcp(&mut servers, entry.get("mcpServers"), "local");
                    }
                }
            }
        }
    }
    if let Some(project) = &roots.project {
        let file = load(&project.join(".mcp.json"));
        push_mcp(
            &mut servers,
            file.object
                .as_ref()
                .and_then(|object| object.get("mcpServers")),
            "project",
        );
    }
    servers
}

fn push_mcp(servers: &mut Vec<CcMcp>, entries: Option<&Value>, scope: &str) {
    let Some(entries) = entries.and_then(Value::as_object) else {
        return;
    };
    for (name, entry) in entries {
        servers.push(CcMcp {
            name: name.clone(),
            scope: scope.to_string(),
            kind: kind_of(entry),
        });
    }
}

/// The entry's `type`, else `stdio` when it starts a `command`.
fn kind_of(entry: &Value) -> Option<String> {
    if let Some(kind) = entry.get("type").and_then(Value::as_str) {
        return Some(kind.to_string());
    }
    entry
        .get("command")
        .is_some()
        .then_some("stdio".to_string())
}

/// A project path with `/` and `\` and case treated the same, for comparing.
fn normalize(path: &str) -> String {
    path.replace('/', "\\").to_lowercase()
}

/// The `enabledPlugins` entries of every settings scope.
fn plugins(scopes: &[ScopeFile]) -> Vec<CcPlugin> {
    let mut plugins = Vec::new();
    for scope in OUT_SCOPES {
        let Some(entries) = scope_object(scopes, scope)
            .and_then(|object| object.get("enabledPlugins"))
            .and_then(Value::as_object)
        else {
            continue;
        };
        for (name, enabled) in entries {
            let Some(enabled) = enabled.as_bool() else {
                continue;
            };
            plugins.push(CcPlugin {
                name: name.clone(),
                enabled,
                scope: scope.to_string(),
            });
        }
    }
    plugins
}

/// The skills, commands, agents and output styles folders that exist, user side then project side.
fn folders(roots: &Roots) -> Vec<CcFolder> {
    let mut folders = Vec::new();
    let user = roots.config_dir.as_path();
    let project = roots.project.as_deref().map(|path| path.join(".claude"));
    for (kind, name, skills) in [
        ("skills", "skills", true),
        ("commands", "commands", false),
        ("agents", "agents", false),
        ("outputStyles", "output-styles", false),
    ] {
        add_folder(&mut folders, kind, "user", &user.join(name), skills);
        if let Some(project) = &project {
            add_folder(&mut folders, kind, "project", &project.join(name), skills);
        }
    }
    folders
}

/// Adds `path` when it is a folder: its sub-folders that hold `SKILL.md`, or its `*.md` stems.
fn add_folder(folders: &mut Vec<CcFolder>, kind: &str, scope: &str, path: &Path, skills: bool) {
    if !path.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(path) else {
        return;
    };
    let mut names = Vec::new();
    for entry in entries.flatten() {
        let entry_path = entry.path();
        let name = if skills {
            entry_path
                .join("SKILL.md")
                .is_file()
                .then_some(file_name(&entry_path))
                .flatten()
        } else if is_md(&entry_path) {
            file_stem(&entry_path)
        } else {
            None
        };
        if let Some(name) = name {
            names.push(name);
        }
    }
    names.sort();
    folders.push(CcFolder {
        kind: kind.to_string(),
        scope: scope.to_string(),
        path: path.display().to_string(),
        names,
    });
}

fn file_name(path: &Path) -> Option<String> {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
}

fn file_stem(path: &Path) -> Option<String> {
    path.file_stem()
        .map(|name| name.to_string_lossy().into_owned())
}

fn is_md(path: &Path) -> bool {
    path.is_file()
        && path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
}

/// The `permissions` rules of every scope, `allow` then `ask` then `deny`.
fn permissions(scopes: &[ScopeFile]) -> Vec<CcRule> {
    let mut rules = Vec::new();
    for scope in OUT_SCOPES {
        let Some(permissions) =
            scope_object(scopes, scope).and_then(|object| object.get("permissions"))
        else {
            continue;
        };
        for kind in ["allow", "ask", "deny"] {
            let Some(entries) = permissions.get(kind).and_then(Value::as_array) else {
                continue;
            };
            for rule in entries {
                if let Some(rule) = rule.as_str() {
                    rules.push(CcRule {
                        scope: scope.to_string(),
                        kind: kind.to_string(),
                        rule: rule.to_string(),
                    });
                }
            }
        }
    }
    rules
}

/// Every settings, memory and keybindings file looked at, found or not, in the pane's order.
fn files(roots: &Roots, scopes: &[ScopeFile], state: &Loaded, keybindings: &Loaded) -> Vec<CcFile> {
    let mut files: Vec<CcFile> = scopes
        .iter()
        .map(|scope| CcFile {
            scope: scope.name.to_string(),
            path: scope.path.display().to_string(),
            exists: scope.loaded.exists,
            error: scope.loaded.error.clone(),
        })
        .collect();
    files.push(CcFile {
        scope: "state".to_string(),
        path: roots.state_file.display().to_string(),
        exists: state.exists,
        error: state.error.clone(),
    });
    let keybindings_path = roots.config_dir.join("keybindings.json");
    files.push(CcFile {
        scope: "keybindings".to_string(),
        path: keybindings_path.display().to_string(),
        exists: keybindings.exists,
        error: keybindings.error.clone(),
    });
    files.push(memory(&roots.config_dir.join("CLAUDE.md")));
    if let Some(project) = &roots.project {
        for name in ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md"] {
            files.push(memory(&project.join(name)));
        }
    }
    files
}

/// A memory file: only whether it is there is ever looked at.
fn memory(path: &Path) -> CcFile {
    CcFile {
        scope: "memory".to_string(),
        path: path.display().to_string(),
        exists: path.exists(),
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicU32, Ordering};

    static NEXT_DIR: AtomicU32 = AtomicU32::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> TempDir {
            let dir = std::env::temp_dir().join(format!(
                "den-core-ccfiles-{}-{}",
                std::process::id(),
                NEXT_DIR.fetch_add(1, Ordering::SeqCst)
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn fixtures() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("cc")
    }

    fn home() -> PathBuf {
        fixtures().join("home")
    }

    fn project() -> PathBuf {
        fixtures().join("project")
    }

    /// The home `.claude.json`, copied under `temp` with its one `projects` entry named after the
    /// real fixture project folder.
    fn state_file(temp: &TempDir) -> PathBuf {
        let text = std::fs::read_to_string(home().join(".claude.json")).unwrap();
        let mut state: Value = serde_json::from_str(&text).unwrap();
        let entry = state["projects"]
            .as_object()
            .and_then(|projects| projects.values().next())
            .cloned()
            .unwrap();
        let mut projects = Map::new();
        projects.insert(project().display().to_string(), entry);
        state["projects"] = Value::Object(projects);
        let path = temp.0.join(".claude.json");
        std::fs::write(&path, state.to_string()).unwrap();
        path
    }

    fn roots(state: PathBuf) -> Roots {
        Roots {
            config_dir: home().join(".claude"),
            state_file: state,
            project: Some(project()),
        }
    }

    #[test]
    fn files_are_listed_in_order_with_their_exists() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        let scopes: Vec<&str> = config
            .files
            .iter()
            .map(|file| file.scope.as_str())
            .collect();
        assert_eq!(
            scopes,
            vec![
                "managed",
                "user",
                "project",
                "local",
                "state",
                "keybindings",
                "memory",
                "memory",
                "memory",
                "memory"
            ]
        );
        let by_scope = |scope: &str| {
            config
                .files
                .iter()
                .find(|file| file.scope == scope)
                .unwrap()
        };
        assert!(by_scope("user").exists);
        assert!(by_scope("project").exists);
        assert!(!by_scope("local").exists);
        assert!(by_scope("state").exists);
        assert_eq!(
            by_scope("user").path,
            home()
                .join(".claude")
                .join("settings.json")
                .display()
                .to_string()
        );
        let memory_exists: Vec<bool> = config
            .files
            .iter()
            .filter(|file| file.scope == "memory")
            .map(|file| file.exists)
            .collect();
        assert_eq!(memory_exists, vec![true, true, false, false]);
    }

    #[test]
    fn auto_compact_window_from_user_is_overridden_by_project() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        let window: Vec<&CcValue> = config
            .values
            .iter()
            .filter(|value| value.key == "autoCompactWindow")
            .collect();
        assert_eq!(window.len(), 2);
        assert_eq!(window[0].scope, "user");
        assert_eq!(window[0].value, json!(500000));
        assert_eq!(window[0].overridden_by.as_deref(), Some("project"));
        assert_eq!(window[1].scope, "project");
        assert_eq!(window[1].value, json!(400000));
        assert_eq!(window[1].overridden_by, None);
    }

    #[test]
    fn the_env_subagent_model_is_read() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        let value = config
            .values
            .iter()
            .find(|value| value.key == "env.CLAUDE_CODE_SUBAGENT_MODEL")
            .unwrap();
        assert_eq!(value.value, json!("haiku"));
        assert_eq!(value.scope, "user");
        assert_eq!(value.overridden_by, None);
    }

    #[test]
    fn hooks_are_listed_with_their_matchers() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        assert_eq!(config.hooks.len(), 2);
        assert_eq!(config.hooks[0].event, "Stop");
        assert_eq!(config.hooks[0].matcher, None);
        assert!(config.hooks[0].command.ends_with("notify.js"));
        assert_eq!(config.hooks[1].event, "PreToolUse");
        assert_eq!(config.hooks[1].matcher.as_deref(), Some("Bash"));
        assert!(config.hooks[1].command.ends_with("guard.js"));
        assert_eq!(config.hooks[1].scope, "user");
    }

    #[test]
    fn mcp_names_come_from_every_scope() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        let names: Vec<&str> = config.mcp.iter().map(|mcp| mcp.name.as_str()).collect();
        assert_eq!(names, vec!["github", "notes", "local-db", "northwind-db"]);
        let kinds: Vec<Option<&str>> = config.mcp.iter().map(|mcp| mcp.kind.as_deref()).collect();
        assert_eq!(
            kinds,
            vec![Some("http"), Some("stdio"), Some("stdio"), Some("stdio")]
        );
        let scopes: Vec<&str> = config.mcp.iter().map(|mcp| mcp.scope.as_str()).collect();
        assert_eq!(scopes, vec!["user", "user", "local", "project"]);
    }

    #[test]
    fn plugins_keep_their_enabled_flag() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        assert_eq!(config.plugins.len(), 2);
        assert_eq!(config.plugins[0].name, "commit-helper@northwind-tools");
        assert!(config.plugins[0].enabled);
        assert_eq!(config.plugins[1].name, "csv-tools@northwind-tools");
        assert!(!config.plugins[1].enabled);
        assert_eq!(config.plugins[1].scope, "user");
    }

    #[test]
    fn folders_hold_skills_and_agents_but_no_commands() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        let skills = config
            .folders
            .iter()
            .find(|folder| folder.kind == "skills")
            .unwrap();
        assert_eq!(skills.names, vec!["csv-check"]);
        assert_eq!(skills.scope, "user");
        let agents = config
            .folders
            .iter()
            .find(|folder| folder.kind == "agents")
            .unwrap();
        assert_eq!(agents.names, vec!["code-review"]);
        assert!(
            !config
                .folders
                .iter()
                .any(|folder| folder.kind == "commands"),
            "the user commands folder is part of the fixture"
        );
    }

    #[test]
    fn permissions_keep_their_kind_and_scope() {
        let temp = TempDir::new();
        let config = read(&roots(state_file(&temp)), "default");
        let allow: Vec<&CcRule> = config
            .permissions
            .iter()
            .filter(|rule| rule.kind == "allow")
            .collect();
        assert_eq!(allow.len(), 2);
        assert_eq!(allow[0].rule, "Bash(dotnet build:*)");
        assert_eq!(allow[1].rule, "Read");
        assert_eq!(allow[0].scope, "user");
        let deny: Vec<&CcRule> = config
            .permissions
            .iter()
            .filter(|rule| rule.kind == "deny")
            .collect();
        assert_eq!(deny.len(), 1);
        assert_eq!(deny[0].rule, "Read(./secrets/**)");
        assert_eq!(deny[0].scope, "project");
    }

    #[test]
    fn a_broken_settings_file_reports_an_error_and_no_values() {
        let roots = Roots {
            config_dir: fixtures().join("broken").join(".claude"),
            state_file: fixtures().join("broken").join(".claude.json"),
            project: None,
        };
        let config = read(&roots, "work");
        let user = config
            .files
            .iter()
            .find(|file| file.scope == "user")
            .unwrap();
        assert!(user.exists);
        assert!(user.error.is_some());
        assert!(config.values.is_empty());
        assert!(config.hooks.is_empty());
        assert!(config.mcp.is_empty());
        assert!(config.plugins.is_empty());
        assert!(config.permissions.is_empty());
    }

    #[test]
    fn without_a_project_only_the_user_files_are_listed() {
        let config = read(&Roots::new(&home(), None, None), "default");
        let scopes: Vec<&str> = config
            .files
            .iter()
            .map(|file| file.scope.as_str())
            .collect();
        assert_eq!(
            scopes,
            vec!["managed", "user", "state", "keybindings", "memory"]
        );
        let user = &config.files[1];
        assert!(user.exists);
        assert!(config.files[2].exists);
        assert!(config.files[4].exists);
    }
}
