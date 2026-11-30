//! Prompt edits (Ctrl+G) and the pictures of a transcript.

use std::io;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::thread;

use crate::api::{EditRequest, Event, ImageInfo, TerminalId};
use crate::hooks::HookMessage;
use crate::output::lock;

use super::{Inner, SessionManager, env_value, not_found};

/// The largest prompt file Den reads; a larger one is handed back untouched at once.
const MAX_PROMPT: u64 = 1024 * 1024;

impl Inner {
    /// One `Edit` hook from den-helper: the prompt file Claude Code opened for Ctrl+G. Only a
    /// `claude-prompt-*.md` file is answered with Den's box; the box waits for `edit_done`.
    pub(super) fn on_edit(&self, message: &HookMessage) {
        let Some(file) = message
            .body
            .get("file_path")
            .and_then(|value| value.as_str())
            .map(PathBuf::from)
        else {
            return;
        };
        let name = file
            .file_name()
            .map(|name| name.to_string_lossy().to_lowercase());
        let is_prompt =
            name.is_some_and(|name| name.starts_with("claude-prompt-") && name.ends_with(".md"));
        if !is_prompt {
            return;
        }
        let Ok(metadata) = std::fs::metadata(&file) else {
            return;
        };
        if metadata.len() > MAX_PROMPT {
            let _ = std::fs::write(done_path(&file), b"");
            return;
        }
        let Ok(bytes) = std::fs::read(&file) else {
            return;
        };
        let token = uuid::Uuid::new_v4().simple().to_string();
        lock(&self.edits).insert(token.clone(), (message.terminal, file));
        (self.events)(Event::Edit {
            request: EditRequest {
                token,
                terminal: message.terminal,
                text: String::from_utf8_lossy(&bytes).into_owned(),
            },
        });
    }

    /// Ends every open edit of a terminal that exited: each helper gets its sentinel and returns.
    pub(super) fn close_edits(&self, id: TerminalId) {
        let edits: Vec<(String, PathBuf)> = lock(&self.edits)
            .iter()
            .filter(|(_, (terminal, _))| *terminal == id)
            .map(|(token, (_, file))| (token.clone(), file.clone()))
            .collect();
        for (token, file) in edits {
            self.finish_edit(&token, &file);
        }
    }

    /// Writes the sentinel of an edit, drops its token and tells the page it closed.
    pub(super) fn finish_edit(&self, token: &str, file: &Path) {
        let _ = std::fs::write(done_path(file), b"");
        if lock(&self.edits).remove(token).is_some() {
            (self.events)(Event::EditClosed {
                token: token.to_string(),
            });
        }
    }
}

impl SessionManager {
    /// Answers an edit: `Some(text)` replaces the prompt file, `None` leaves it as it was; then
    /// den-helper hands the file back to Claude Code.
    pub fn edit_done(&self, token: &str, text: Option<String>) -> io::Result<()> {
        let file = lock(&self.inner.edits)
            .get(token)
            .map(|(_, file)| file.clone())
            .ok_or_else(|| not_found(format!("edit {token} not found")))?;
        if let Some(text) = text {
            std::fs::write(&file, text)?;
        }
        self.inner.finish_edit(token, &file);
        Ok(())
    }

    /// Opens the edit's file in the user's own editor instead; the edit ends when it closes.
    pub fn edit_external(&self, token: &str) -> io::Result<()> {
        let file = lock(&self.inner.edits)
            .get(token)
            .map(|(_, file)| file.clone())
            .ok_or_else(|| not_found(format!("edit {token} not found")))?;
        let base = (self.inner.base_env)();
        let user = env_value(&base, "VISUAL")
            .or_else(|| env_value(&base, "EDITOR"))
            .filter(|value| !value.is_empty())
            .map(|value| value.to_string_lossy().into_owned());
        let weak = Arc::downgrade(&self.inner);
        let token = token.to_string();
        thread::Builder::new()
            .name("den-edit".into())
            .spawn(move || {
                run_editor(user.as_deref(), &file);
                if let Some(inner) = weak.upgrade() {
                    inner.finish_edit(&token, &file);
                }
            })
            .map_err(io::Error::other)?;
        Ok(())
    }

    /// The pictures of a session's transcript, in Claude Code's order.
    pub fn session_images(&self, claude_session_id: &str) -> io::Result<Vec<ImageInfo>> {
        let path = self.transcript_path(claude_session_id)?;
        if !path.is_file() {
            return Err(not_found("this session has no transcript yet"));
        }
        crate::images::list(&path)
    }

    /// One picture of a session's transcript as a `data:` URL.
    pub fn session_image(&self, claude_session_id: &str, index: u32) -> io::Result<String> {
        let path = self.transcript_path(claude_session_id)?;
        if !path.is_file() {
            return Err(not_found("this session has no transcript yet"));
        }
        crate::images::data_url(&path, index)
    }

    /// The transcript of a Claude Code session: the path its hooks reported, else the file Claude
    /// Code keeps for the session's folder under the account's config folder.
    fn transcript_path(&self, claude_session_id: &str) -> io::Result<PathBuf> {
        if let Some((_, terminal)) = self.inner.find_terminal(claude_session_id)
            && lock(&terminal.status).exit_code.is_none()
            && let Some(path) = lock(&terminal.transcript).clone()
        {
            return Ok(path);
        }
        let record = lock(&self.inner.store).as_ref().and_then(|store| {
            store
                .load_sessions()
                .sessions
                .into_iter()
                .find(|record| record.id == claude_session_id)
        });
        let Some(record) = record else {
            return Err(not_found("this session has no transcript yet"));
        };
        let account = self.account(record.account.as_deref())?;
        let roots = self.claude_roots(&account, None);
        Ok(roots
            .config_dir
            .join("projects")
            .join(project_folder(&record.cwd.display().to_string()))
            .join(format!("{claude_session_id}.jsonl")))
    }
}

/// Runs the user's own editor on `file`, waiting for it to close; without one, notepad. The cmd
/// line is `/d /c <value> "<file>"`, so a value with spaces and ampersands reaches cmd whole.
fn run_editor(user: Option<&str>, file: &Path) {
    let mut command = match user {
        Some(value) => {
            let mut command = Command::new("cmd.exe");
            command.raw_arg(format!("/d /c {value} \"{}\"", file.display()));
            command
        }
        None => {
            let mut command = Command::new("notepad.exe");
            command.arg(file);
            command
        }
    };
    if let Ok(mut child) = command.spawn() {
        let _ = child.wait();
    }
}

/// Claude Code's folder name for a project folder: every character outside `[A-Za-z0-9]` is `-`.
pub(super) fn project_folder(cwd: &str) -> String {
    cwd.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

/// The file den-helper waits for: `<file>.den-done`.
pub(super) fn done_path(file: &Path) -> PathBuf {
    let mut name = file.as_os_str().to_os_string();
    name.push(".den-done");
    PathBuf::from(name)
}
