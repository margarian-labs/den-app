//! Typed actions on a running session.

use super::{Inner, SessionManager, Terminal};
use crate::api::{ActResult, SessionState, TerminalId, TypedAction};
use crate::output::lock;
use crate::typed;

const FIND_PAUSE_MS: u64 = 500;

impl SessionManager {
    /// Types the action now when the session is idle or done, queues it when busy; an unknown
    /// terminal or a session that is not running is an error. With typing off (Settings >
    /// General), a slash command or a file mention comes back for the page to copy instead.
    pub fn act(&self, id: TerminalId, action: TypedAction) -> Result<ActResult, String> {
        let terminal = self.terminal(id).map_err(|error| error.to_string())?;
        let (running, state) = {
            let status = lock(&terminal.status);
            (
                status.exit_code.is_none() && status.state.0 != SessionState::Asleep,
                status.state.0,
            )
        };
        if !running {
            return Err(format!("terminal {id} is not running"));
        }
        if !self.settings().typing && !matches!(action, TypedAction::Interrupt) {
            if let TypedAction::Mention { paths } = &action {
                let text = typed::mention_plain(paths).map_err(|why| why.0.to_string())?;
                return Ok(ActResult::Copied { text });
            }
            let mode = permission_mode(&terminal);
            let bytes = typed::bytes_for(&action, mode.as_deref(), false)
                .map_err(|why| why.0.to_string())?;
            if bytes.first() == Some(&b'/') {
                let text = String::from_utf8_lossy(&bytes)
                    .trim_end_matches('\r')
                    .to_string();
                return Ok(ActResult::Copied { text });
            }
            return Err("Typing into sessions is off (Settings > General)".to_string());
        }
        if typed::needs_idle(&action) && !matches!(state, SessionState::Idle | SessionState::Done) {
            *lock(&terminal.pending) = Some(action);
            self.inner.send_terminal_row(&terminal);
            return Ok(ActResult::Queued);
        }
        type_action(&terminal, &action)?;
        Ok(ActResult::Typed)
    }

    /// Drops a queued action.
    pub fn act_cancel(&self, id: TerminalId) -> Result<(), String> {
        let terminal = self.terminal(id).map_err(|error| error.to_string())?;
        *lock(&terminal.pending) = None;
        self.inner.send_terminal_row(&terminal);
        Ok(())
    }
}

impl Inner {
    /// Types the queued action of `terminal` when the new state lets it in.
    pub(super) fn flush_pending(&self, terminal: &Terminal) {
        if !matches!(
            lock(&terminal.status).state.0,
            SessionState::Idle | SessionState::Done
        ) {
            return;
        }
        let Some(action) = lock(&terminal.pending).take() else {
            return;
        };
        if let Err(error) = type_action(terminal, &action) {
            eprintln!("Den: a queued action was not typed: {error}");
        }
        self.send_terminal_row(terminal);
    }
}

/// Types `action` into the terminal now. The unsent mark stays as the user left it, except after
/// Stop: Claude Code puts the interrupted prompt back in the input, so the next slash command must
/// stash it first.
fn type_action(terminal: &Terminal, action: &TypedAction) -> Result<(), String> {
    let mode = permission_mode(terminal);
    let has_draft = lock(&terminal.awake).unsent;
    let bytes =
        typed::bytes_for(action, mode.as_deref(), has_draft).map_err(|why| why.0.to_string())?;
    let write = |part: &[u8]| {
        lock(&terminal.running)
            .write(part)
            .map_err(|error| error.to_string())
    };
    if matches!(action, TypedAction::Find { .. }) && bytes.len() > 1 {
        // Claude Code draws its transcript view a moment after Ctrl+O; a `/` sent before that
        // lands in the prompt instead of opening the search.
        write(&bytes[..1])?;
        std::thread::sleep(std::time::Duration::from_millis(FIND_PAUSE_MS));
        write(&bytes[1..])?;
    } else {
        write(&bytes)?;
    }
    if matches!(action, TypedAction::Interrupt) {
        lock(&terminal.awake).unsent = true;
    }
    Ok(())
}

/// The permission mode Claude Code last reported for `terminal`.
fn permission_mode(terminal: &Terminal) -> Option<String> {
    lock(&terminal.status_line)
        .as_ref()
        .and_then(|line| line.permission_mode.clone())
}

/// A short label for a row while its action waits for the session to be idle.
pub(super) fn pending_label(action: &TypedAction) -> String {
    let word = match action {
        TypedAction::Mode { .. } => "mode",
        TypedAction::Compact { .. } => "compact",
        TypedAction::Clear => "clear",
        TypedAction::Goal { .. } => "goal",
        TypedAction::Loop { .. } => "loop",
        TypedAction::Schedule { .. } => "schedule",
        TypedAction::Fast { .. } => "fast",
        TypedAction::Model { .. } => "model",
        TypedAction::Effort { .. } => "effort",
        TypedAction::RemoteControl { .. } => "remote",
        TypedAction::Interrupt => "stop",
        TypedAction::Btw { .. } => "btw",
        TypedAction::Init => "init",
        TypedAction::HandoffWrite => "handoff",
        TypedAction::Draft { .. } => "draft",
        TypedAction::Find { .. } => "find",
        TypedAction::Mention { .. } => "files",
        TypedAction::Transcript => "transcript",
    };
    word.to_string()
}
