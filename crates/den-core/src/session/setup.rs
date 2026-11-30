//! First start: which Claude Code Den starts, and the user's own choice of `claude.exe`.

use std::io;
use std::path::PathBuf;
use std::sync::Mutex;

use crate::api::{Event, SessionState, TerminalId};
use crate::output::lock;

use super::{Events, SessionManager, Status, find_claude, invalid, not_found};

/// The `claude.exe` path of Den's options, when its file is still there.
fn chosen_path(options: &crate::store::DenOptions) -> Option<PathBuf> {
    options
        .claude_path
        .as_ref()
        .map(PathBuf::from)
        .filter(|path| path.is_file())
}

impl SessionManager {
    /// The `claude.exe` the next session starts, as text; `None` when Claude Code is not found.
    pub fn claude_find(&self) -> Option<String> {
        self.chosen_claude().map(|path| path.display().to_string())
    }

    /// The user's chosen `claude.exe` when its file is still there; else `find_claude` in the base
    /// environment. `start` and `account_sign` take the same choice with this.
    pub(super) fn chosen_claude(&self) -> Option<PathBuf> {
        let chosen = lock(&self.inner.store)
            .as_ref()
            .and_then(|store| chosen_path(&store.load_den().options));
        chosen.or_else(|| find_claude(&(self.inner.base_env)()))
    }

    /// Keeps the user's chosen `claude.exe` for later sessions and tells the page.
    pub fn claude_choose(&self, path: &str) -> io::Result<String> {
        let path = PathBuf::from(path);
        if !path.exists() {
            return Err(not_found(format!(
                "Claude Code was not found at {}",
                path.display()
            )));
        }
        if !path.is_file() {
            return Err(invalid("the chosen Claude Code is not a file"));
        }
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if name != "claude.exe" {
            return Err(invalid("the chosen file must be named claude.exe"));
        }
        let text = path.display().to_string();
        self.settings_set(&serde_json::json!({ "claudePath": text }))?;
        (self.inner.events)(Event::Claude {
            path: Some(text.clone()),
        });
        Ok(text)
    }
}

/// One status report moved a terminal's state. A whole turn ended (`Working` then `Idle` or `Done`) in a
/// session Den started with hooks, and when no HTTP hook ever arrived the page hears
/// `HooksBlocked { blocked: true }` once; the terminal's own bits keep it at once.
pub(super) fn report_state(
    status: &Mutex<Status>,
    events: &Events,
    id: TerminalId,
    was: SessionState,
    now: SessionState,
) {
    if was != SessionState::Working || !matches!(now, SessionState::Idle | SessionState::Done) {
        return;
    }
    let mut status = lock(status);
    if !status.hooks || status.hooks_blocked {
        return;
    }
    status.turns_without_hooks = status.turns_without_hooks.saturating_add(1);
    if status.turns_without_hooks < 2 {
        return;
    }
    status.hooks_blocked = true;
    drop(status);
    events(Event::HooksBlocked {
        terminal: id,
        blocked: true,
    });
}

/// One HTTP hook message arrived for a terminal. A session with working hooks needs no notice; a
/// notice already sent is taken back with `HooksBlocked { blocked: false }` once. The
/// `SessionStart` command hook does not count and never reaches here.
pub(super) fn hook_arrived(status: &Mutex<Status>, events: &Events, id: TerminalId) {
    let mut status = lock(status);
    if !status.hooks {
        return;
    }
    status.hooks = false;
    if !status.hooks_blocked {
        return;
    }
    status.hooks_blocked = false;
    drop(status);
    events(Event::HooksBlocked {
        terminal: id,
        blocked: false,
    });
}

#[cfg(test)]
mod tests {
    use super::super::tests::{Harness, TempDir, harness, path_of, request, vars};
    use super::*;
    use crate::api::Event;
    use crate::hooks::HookMessage;
    use crate::store::Store;

    fn blocked_events(h: &Harness) -> Vec<(TerminalId, bool)> {
        lock(&h.events)
            .iter()
            .filter_map(|event| match event {
                Event::HooksBlocked { terminal, blocked } => Some((*terminal, *blocked)),
                _ => None,
            })
            .collect()
    }

    fn report(h: &Harness, state: &str) {
        h.fake.output(
            0,
            format!("\x1b]7501;state={state}:app=claude-code\x07").as_bytes(),
        );
    }

    #[test]
    fn a_chosen_claude_beats_path() {
        let tmp = TempDir::new();
        let chosen = tmp.file("chosen\\claude.exe");
        let on_path = tmp.file("on-path\\claude.exe");
        let store = Store::at(tmp.dir("store")).unwrap();
        let mut den = store.load_den();
        den.options.claude_path = Some(chosen.display().to_string());
        store.save_den(&den).unwrap();
        let path_dir = tmp.dir("on-path");
        let h = harness(vars(&[("PATH", path_of(&[&path_dir]).to_str().unwrap())]));
        h.manager.use_store(store);

        assert_eq!(
            h.manager.claude_find().as_deref(),
            Some(chosen.to_str().unwrap())
        );
        assert_eq!(h.manager.start(request(None)).unwrap().id, 1);
        assert_eq!(h.fake.options(0).program, chosen);
        assert_ne!(h.fake.options(0).program, on_path);
    }

    #[test]
    fn a_chosen_claude_that_is_gone_falls_back_to_find_claude() {
        let tmp = TempDir::new();
        let gone = tmp.dir("gone").join("claude.exe");
        let found = tmp.file("on-path\\claude.exe");
        let path_dir = tmp.dir("on-path");
        let store = Store::at(tmp.dir("store")).unwrap();
        let mut den = store.load_den();
        den.options.claude_path = Some(gone.display().to_string());
        store.save_den(&den).unwrap();
        let h = harness(vars(&[("PATH", path_of(&[&path_dir]).to_str().unwrap())]));
        h.manager.use_store(store);
        assert_eq!(
            h.manager.claude_find().as_deref(),
            Some(found.to_str().unwrap())
        );
        assert_eq!(h.manager.start(request(None)).unwrap().id, 1);
        assert_eq!(h.fake.options(0).program, found);
    }

    #[test]
    fn claude_choose_keeps_a_claude_exe_and_refuses_anything_else() {
        let tmp = TempDir::new();
        let h = harness(Vec::new());
        h.manager.use_store(Store::at(tmp.dir("store")).unwrap());
        let folder = tmp.dir("folder");
        assert_eq!(
            h.manager
                .claude_choose(&folder.display().to_string())
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidInput
        );
        let other = tmp.file("bin\\other.exe");
        assert_eq!(
            h.manager
                .claude_choose(&other.display().to_string())
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidInput
        );
        let missing = tmp.dir("gone").join("claude.exe");
        assert_eq!(
            h.manager
                .claude_choose(&missing.display().to_string())
                .unwrap_err()
                .kind(),
            io::ErrorKind::NotFound
        );

        let exe = tmp.file("bin\\claude.exe");
        let text = h.manager.claude_choose(&exe.display().to_string()).unwrap();
        assert_eq!(text, exe.display().to_string());
        let reading = Store::at(tmp.dir("store")).unwrap();
        assert_eq!(
            reading.load_den().options.claude_path.as_deref(),
            Some(text.as_str())
        );
        let events = lock(&h.events);
        assert!(events.iter().any(|event| matches!(
            event,
            Event::Settings { settings } if settings.claude_path.as_deref() == Some(text.as_str())
        )));
        assert!(events.iter().any(|event| matches!(
            event,
            Event::Claude { path: Some(path) } if path == &text
        )));
    }

    #[test]
    fn a_turn_without_any_http_hook_reports_hooks_blocked_once() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.start_hooks().unwrap();
        h.manager.start(request(None)).unwrap();
        h.manager.inner.on_hook(HookMessage {
            terminal: 1,
            event: "SessionStart".into(),
            body: serde_json::json!({ "session_id": "s-1" }),
        });
        report(&h, "working");
        report(&h, "idle");
        assert!(blocked_events(&h).is_empty());
        report(&h, "working");
        report(&h, "idle");
        assert_eq!(blocked_events(&h), [(1, true)]);

        report(&h, "working");
        report(&h, "idle");
        assert_eq!(blocked_events(&h), [(1, true)]);
    }

    #[test]
    fn a_late_http_hook_takes_the_blocked_notice_back_once() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.start_hooks().unwrap();
        h.manager.start(request(None)).unwrap();
        report(&h, "working");
        report(&h, "idle");
        assert!(blocked_events(&h).is_empty());
        report(&h, "working");
        report(&h, "idle");
        assert_eq!(blocked_events(&h), [(1, true)]);

        for event in ["PreToolUse", "Stop"] {
            h.manager.inner.on_hook(HookMessage {
                terminal: 1,
                event: event.into(),
                body: serde_json::json!({ "tool_name": "Read" }),
            });
        }
        assert_eq!(blocked_events(&h), [(1, true), (1, false)]);
    }

    #[test]
    fn a_session_start_message_alone_does_not_clear_the_block() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.start_hooks().unwrap();
        h.manager.start(request(None)).unwrap();
        let start = || HookMessage {
            terminal: 1,
            event: "SessionStart".into(),
            body: serde_json::json!({ "session_id": "s-1" }),
        };
        h.manager.inner.on_hook(start());
        report(&h, "working");
        report(&h, "idle");
        assert!(blocked_events(&h).is_empty());
        report(&h, "working");
        report(&h, "idle");
        assert_eq!(blocked_events(&h), [(1, true)]);

        h.manager.inner.on_hook(start());
        assert_eq!(blocked_events(&h), [(1, true)]);
    }

    #[test]
    fn a_turn_with_hooks_emits_nothing() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.start_hooks().unwrap();
        h.manager.start(request(None)).unwrap();
        h.manager.inner.on_hook(HookMessage {
            terminal: 1,
            event: "UserPromptSubmit".into(),
            body: serde_json::json!({ "prompt": "hi" }),
        });
        report(&h, "working");
        report(&h, "idle");
        assert!(blocked_events(&h).is_empty());
    }

    #[test]
    fn a_turn_without_hooks_emits_nothing() {
        let tmp = TempDir::new();
        let exe = tmp.file("claude.exe");
        let h = harness(vars(&[("DEN_CLAUDE", exe.to_str().unwrap())]));
        h.manager.start(request(None)).unwrap();
        report(&h, "working");
        report(&h, "idle");
        assert!(blocked_events(&h).is_empty());
    }
}
