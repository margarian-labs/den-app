//! A session exported as Markdown, built from its transcript.

use super::SessionManager;

impl SessionManager {
    /// Writes the Markdown file and returns its full path.
    pub fn export(&self, _claude_session_id: &str, _file: &str) -> Result<String, String> {
        Err("not built yet".into())
    }
}
