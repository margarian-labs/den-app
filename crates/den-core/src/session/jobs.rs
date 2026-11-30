//! Background commands of a session.

use std::path::PathBuf;

use super::SessionManager;
use crate::api::JobInfo;
use crate::output::lock;

impl SessionManager {
    pub fn job_start(&self, claude_session_id: &str, command: &str) -> Result<JobInfo, String> {
        let cwd = self.job_cwd(claude_session_id)?;
        self.inner
            .jobs
            .start(claude_session_id, command, &cwd)
            .map_err(|error| error.to_string())
    }

    pub fn job_stop(&self, job: u32) -> Result<(), String> {
        self.inner.jobs.stop(job).map_err(|error| error.to_string())
    }

    /// The kept output (last 256 KiB), as text.
    pub fn job_output(&self, job: u32) -> Result<String, String> {
        self.inner
            .jobs
            .output(job)
            .ok_or_else(|| "no such job".to_string())
    }

    /// The folder a job of the session runs in: its live terminal's, else its stored record's.
    fn job_cwd(&self, claude_session_id: &str) -> Result<PathBuf, String> {
        if let Some((_, terminal)) = self.inner.find_terminal(claude_session_id) {
            return Ok(terminal.cwd.clone());
        }
        let record = lock(&self.inner.store).as_ref().and_then(|store| {
            store
                .load_sessions()
                .sessions
                .into_iter()
                .find(|record| record.id == claude_session_id)
        });
        record
            .map(|record| record.cwd)
            .ok_or_else(|| "the session is not known".to_string())
    }
}
